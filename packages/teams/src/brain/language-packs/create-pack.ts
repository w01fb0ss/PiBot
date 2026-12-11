import { createHash } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { LocalToolCall, ModelInfo } from "@pibot/agent";
import {
  type CapabilityContext,
  explainPolicyResult,
  LANGUAGE_PACK_CONFIRM,
  type ToolRunContext,
} from "@pibot/brain/kit";
import {
  createTranslator,
  hasMatchingPlaceholders,
  hasUnsafeControlChars,
  isLockedMobileSecurityKey,
  isLockedSecurityKey,
  languagePackTemplate,
} from "@pibot/i18n";
import type { LanguagePack, piLanguagePackTools } from "@pibot/protocol";
import { BotsRepo, SettingsRepo } from "@pibot/storage";
import { z } from "zod";
import { SettingsRefusal } from "../settings/plan.ts";
import { describeImportPackCard } from "./cards.ts";
import { inspectPackJson, type LoadedPackFile } from "./read-pack.ts";

const BATCH_SIZE = 150;
// Measured 2026-12-09 on a hosted model: a 150-line batch takes about 90 s to answer, so batches
// run a few at a time; more would mostly hit provider rate limits.
const SECONDS_PER_BATCH = 90;
const PARALLEL_BATCHES = 4;
const MAX_VALUE_CHARS = 4000;
const DEV_MAX_BATCHES_ENV = "PIBOT_DEV_LANGUAGE_PACK_MAX_BATCHES";

type CreateInput = ReturnType<typeof piLanguagePackTools.language_pack_create.schema.parse>;

type TableName = "strings" | "mobileStrings";

interface SourceLine {
  readonly table: TableName;
  readonly key: string;
  readonly id: string;
  readonly english: string;
}

const DraftSchema = z.strictObject({
  format: z.literal(1),
  locale: z.string().min(1).max(32),
  name: z.string().min(1).max(80),
  englishName: z.string().min(1).max(80),
  direction: z.enum(["ltr", "rtl"]),
  strings: z.record(z.string(), z.string()),
  mobileStrings: z.record(z.string(), z.string()),
});
type Draft = z.infer<typeof DraftSchema>;
/**
 * The pack file a finished run left in the Bot's folder (extra fields such as `version` are
 * ignored). Read only to reuse its lines when the same language is created again.
 */
const PreviousPackSchema = z.object({
  format: z.literal(1),
  locale: z.string().min(1).max(32),
  name: z.string().min(1).max(80),
  englishName: z.string().min(1).max(80),
  direction: z.enum(["ltr", "rtl"]).default("ltr"),
  strings: z.record(z.string(), z.string()),
  mobileStrings: z.record(z.string(), z.string()).default({}),
});

export interface CreatePackPlan {
  readonly locale: string;
  readonly name: string;
  readonly englishName: string;
  readonly direction: "ltr" | "rtl";
  readonly use: boolean;
  readonly model: ModelInfo;
  readonly totalLines: number;
  readonly resumedCount: number;
  readonly remainingLines: number;
  readonly batchCount: number;
  readonly estimatedTokens: number;
  readonly estimatedSeconds: number;
  readonly estimatedCostUsd?: number;
  readonly devMaxBatches?: number;
}

export interface CreatePackOutcome {
  readonly filename: string;
  readonly filePath: string;
  readonly loaded: LoadedPackFile;
  readonly imported: boolean;
  readonly switched: boolean;
  readonly droppedLines: number;
}

function parsePositiveInt(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const parsed = Number.parseInt(value.trim(), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

function draftPath(ctx: CapabilityContext, botId: string, locale: string) {
  return join(ctx.dataDir, "bots", botId, "language-pack-drafts", `${locale}.json`);
}

const packFileName = (locale: string) => `pibot-locale-${locale}.json`;

function isLocked(table: TableName, key: string) {
  return table === "mobileStrings" ? isLockedMobileSecurityKey(key) : isLockedSecurityKey(key);
}

function isValidLine(
  table: TableName,
  key: string,
  english: string,
  translated: unknown,
): translated is string {
  return (
    typeof translated === "string" &&
    translated.trim().length > 0 &&
    translated.length <= MAX_VALUE_CHARS &&
    !isLocked(table, key) &&
    !hasUnsafeControlChars(translated) &&
    hasMatchingPlaceholders(english, translated)
  );
}

function templateSource(): {
  readonly lines: SourceLine[];
  readonly extras: Record<string, unknown>;
} {
  const raw = JSON.parse(languagePackTemplate().json) as Record<string, unknown>;
  const lines: SourceLine[] = [];
  const known = new Set([
    "format",
    "locale",
    "name",
    "englishName",
    "version",
    "direction",
    "strings",
    "mobileStrings",
  ]);
  const extras: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (!known.has(k)) extras[k] = v;
  }
  for (const table of ["strings", "mobileStrings"] as const) {
    const record = raw[table];
    if (!record || typeof record !== "object") continue;
    for (const [key, value] of Object.entries(record as Record<string, unknown>)) {
      if (typeof value !== "string" || isLocked(table, key)) continue;
      lines.push({ table, key, id: `${table}:${key}`, english: value });
    }
  }
  return { lines, extras };
}

async function readDraft(
  path: string,
  lines: readonly SourceLine[],
  schema: z.ZodType<Draft> = DraftSchema,
): Promise<Draft | null> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch {
    // No draft (or an unreadable one) only means starting over; translated lines are cheap to redo.
    return null;
  }
  let parsed: ReturnType<typeof schema.safeParse>;
  try {
    parsed = schema.safeParse(JSON.parse(text));
  } catch {
    return null;
  }
  if (!parsed.success) return null;
  const byTable = {
    strings: new Map<string, string>(),
    mobileStrings: new Map<string, string>(),
  };
  for (const line of lines) byTable[line.table].set(line.key, line.english);
  const clean = (table: TableName, raw: Record<string, string>) => {
    const out: Record<string, string> = {};
    for (const [key, value] of Object.entries(raw)) {
      const english = byTable[table].get(key);
      if (english !== undefined && isValidLine(table, key, english, value)) out[key] = value;
    }
    return out;
  };
  return {
    ...parsed.data,
    strings: clean("strings", parsed.data.strings),
    mobileStrings: clean("mobileStrings", parsed.data.mobileStrings),
  };
}

/**
 * An unfinished draft, else the pack this Bot made for the same language before: after an app
 * update adds text, asking again translates only the new lines instead of the whole app.
 */
async function startingDraft(
  ctx: CapabilityContext,
  botId: string,
  locale: string,
  lines: readonly SourceLine[],
  signal?: AbortSignal,
): Promise<Draft | null> {
  const draft = await readDraft(draftPath(ctx, botId, locale), lines);
  if (draft) return draft;
  const botHome = await ctx.local.workplaces.botHome(botId, signal);
  const previous = await readDraft(join(botHome, packFileName(locale)), lines, PreviousPackSchema);
  return previous?.locale === locale ? previous : null;
}

async function writeAtomic(path: string, content: string) {
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.tmp`;
  await writeFile(tmp, content, "utf8");
  await rename(tmp, path);
}

async function resolveModel(ctx: CapabilityContext, botId: string): Promise<ModelInfo> {
  const models = await ctx.agent.listModels({ availableOnly: true });
  const [first] = models;
  if (!first) throw new SettingsRefusal("language_pack_model_unavailable");
  const bot = new BotsRepo(ctx.db).get(botId);
  const settings = new SettingsRepo(ctx.db).get();
  const preferred =
    bot?.modelProvider && bot.modelId
      ? { provider: bot.modelProvider, id: bot.modelId }
      : settings.defaultModel;
  if (preferred) {
    const match = models.find(
      (model) => model.provider === preferred.provider && model.id === preferred.id,
    );
    if (match) return match;
  }
  return first;
}

function estimateUsage(remaining: readonly SourceLine[], model: ModelInfo) {
  let sourceChars = 0;
  for (const line of remaining) sourceChars += line.id.length + line.english.length + 12;
  const batches = Math.ceil(remaining.length / BATCH_SIZE);
  // Rough estimate: ~4 chars/token for English JSON input + system overhead, ~1.4x output tokens.
  const inputTokens = Math.ceil(sourceChars / 3.5) + batches * 220;
  const outputTokens = Math.ceil(sourceChars / 2.5);
  const totalTokens = inputTokens + outputTokens;
  const estimatedSeconds = Math.ceil(batches / PARALLEL_BATCHES) * SECONDS_PER_BATCH;
  let estimatedCostUsd: number | undefined;
  const inputCost = model.cost?.input;
  const outputCost = model.cost?.output;
  if (
    typeof inputCost === "number" &&
    typeof outputCost === "number" &&
    Number.isFinite(inputCost) &&
    Number.isFinite(outputCost) &&
    (inputCost > 0 || outputCost > 0)
  ) {
    estimatedCostUsd = (inputTokens * inputCost + outputTokens * outputCost) / 1_000_000;
  }
  return { batches, totalTokens, estimatedSeconds, estimatedCostUsd };
}

export async function prepareLanguagePackCreate(
  ctx: CapabilityContext,
  context: ToolRunContext,
  input: CreateInput,
): Promise<CreatePackPlan> {
  if (!ctx.agent.translateStrings) throw new SettingsRefusal("language_pack_unavailable");
  const model = await resolveModel(ctx, context.botId);
  const { lines } = templateSource();
  const draft = await startingDraft(ctx, context.botId, input.locale, lines);
  const pending = lines.filter((line) => !draft || !Object.hasOwn(draft[line.table], line.key));
  const devMaxBatches = ctx.dev
    ? parsePositiveInt(ctx.local.deps.env[DEV_MAX_BATCHES_ENV])
    : undefined;
  const scheduled = devMaxBatches ? pending.slice(0, devMaxBatches * BATCH_SIZE) : pending;
  const resumedCount = lines.length - pending.length;
  const { batches, totalTokens, estimatedSeconds, estimatedCostUsd } = estimateUsage(
    scheduled,
    model,
  );
  return {
    locale: input.locale,
    name: input.name,
    englishName: input.englishName,
    direction: input.direction ?? "ltr",
    use: input.use ?? false,
    model,
    totalLines: lines.length,
    resumedCount,
    remainingLines: scheduled.length,
    batchCount: batches,
    estimatedTokens: totalTokens,
    estimatedSeconds,
    ...(estimatedCostUsd !== undefined ? { estimatedCostUsd } : {}),
    ...(devMaxBatches !== undefined ? { devMaxBatches } : {}),
  };
}

function splitBatches<T>(items: readonly T[], size: number): T[][] {
  const batches: T[][] = [];
  for (let i = 0; i < items.length; i += size) batches.push(items.slice(i, i + size));
  return batches;
}

async function translateBatch(
  ctx: CapabilityContext,
  context: ToolRunContext,
  plan: CreatePackPlan,
  batch: readonly SourceLine[],
  signal: AbortSignal,
): Promise<{ accepted: Map<string, string>; dropped: number }> {
  const translate = ctx.agent.translateStrings;
  if (!translate) throw new SettingsRefusal("language_pack_unavailable");
  const observer = context.executionClock ? ctx.local.budgets.observer(context) : undefined;
  const target = {
    locale: plan.locale,
    name: plan.name,
    englishName: plan.englishName,
    direction: plan.direction,
  };
  const accepted = new Map<string, string>();
  const runOnce = async (items: readonly SourceLine[]) => {
    const inputMap: Record<string, string> = {};
    for (const item of items) inputMap[item.id] = item.english;
    const response = await translate({
      model: plan.model,
      target,
      strings: inputMap,
      signal,
      ...(observer ? { observer } : {}),
    });
    const failed: SourceLine[] = [];
    for (const item of items) {
      const translated = Object.hasOwn(response.strings, item.id)
        ? response.strings[item.id]
        : undefined;
      if (isValidLine(item.table, item.key, item.english, translated)) {
        accepted.set(item.id, translated);
      } else {
        failed.push(item);
      }
    }
    return failed;
  };

  let remaining: readonly SourceLine[] = batch;
  for (let attempt = 0; attempt < 2 && remaining.length > 0; attempt++) {
    signal.throwIfAborted();
    try {
      remaining = await runOnce(remaining);
    } catch (error) {
      signal.throwIfAborted();
      if (attempt === 1) {
        ctx.logger.warn(
          JSON.stringify({
            module: "pi-language-packs",
            event: "batch_failed",
            locale: plan.locale,
            remaining: remaining.length,
            reason: error instanceof Error ? error.name : typeof error,
          }),
        );
        // A model that cannot answer (key, network, quota) would fail every later batch too and
        // leave a nearly empty pack. Stop here; the saved draft lets the next request resume.
        throw new SettingsRefusal("language_pack_translate_failed");
      }
    }
  }
  return { accepted, dropped: remaining.length };
}

function buildPackJson(
  plan: CreatePackPlan,
  draft: Draft,
  extras: Record<string, unknown>,
): string {
  const sorted = (table: Record<string, string>) =>
    Object.fromEntries(Object.entries(table).sort(([a], [b]) => a.localeCompare(b)));
  const pack: LanguagePack & Record<string, unknown> = {
    ...extras,
    format: 1,
    locale: plan.locale,
    name: plan.name,
    englishName: plan.englishName,
    version: 1,
    direction: plan.direction,
    strings: sorted(draft.strings),
    mobileStrings: sorted(draft.mobileStrings),
  };
  return `${JSON.stringify(pack, null, 2)}\n`;
}

export async function confirmImportPackCard(
  ctx: CapabilityContext,
  context: ToolRunContext,
  call: LocalToolCall,
  loaded: LoadedPackFile,
  options: { file: string; use: boolean },
  signal: AbortSignal,
): Promise<boolean> {
  const policyResult = explainPolicyResult(
    {
      decision: "ask",
      reason: LANGUAGE_PACK_CONFIRM,
      risk: "normal",
      category: "settings_change",
      facts: [],
      canRemember: false,
      explanation: [],
    },
    "boundary",
    LANGUAGE_PACK_CONFIRM,
  );
  const pauseBinding = createHash("sha256")
    .update(
      JSON.stringify({
        kind: "language_pack_import_confirm",
        locale: loaded.pack.locale,
        hash: loaded.hash,
        use: options.use,
      }),
    )
    .digest("hex");
  const displayCall: LocalToolCall = {
    id: call.id,
    tool: "language_pack_import",
    input: { path: options.file, ...(options.use ? { use: true } : {}) },
  };
  const status = await ctx.local.approvals.request(
    { ...context, pauseForApproval: undefined, signal },
    displayCall,
    policyResult,
    { available: true },
    async () => policyResult,
    undefined,
    undefined,
    undefined,
    {
      text: (language) => describeImportPackCard(loaded, options, language),
      pauseBinding,
    },
  );
  return status === "allowed";
}

export async function executeLanguagePackCreate(
  ctx: CapabilityContext,
  context: ToolRunContext,
  call: LocalToolCall,
  plan: CreatePackPlan,
  reportProgress: ((summary: string) => void) | undefined,
  importAndMaybeSwitch: (
    loaded: LoadedPackFile,
    use: boolean,
    signal: AbortSignal,
  ) => Promise<{ switched: boolean }>,
  signal: AbortSignal,
): Promise<CreatePackOutcome> {
  const t = createTranslator(context.language);
  const { lines, extras } = templateSource();
  const path = draftPath(ctx, context.botId, plan.locale);
  const existing = await startingDraft(ctx, context.botId, plan.locale, lines, signal);
  const draft: Draft = {
    format: 1,
    locale: plan.locale,
    name: plan.name,
    englishName: plan.englishName,
    direction: plan.direction,
    strings: { ...(existing?.strings ?? {}) },
    mobileStrings: { ...(existing?.mobileStrings ?? {}) },
  };
  const pending = lines.filter((line) => !Object.hasOwn(draft[line.table], line.key));
  const scheduled = plan.devMaxBatches
    ? pending.slice(0, plan.devMaxBatches * BATCH_SIZE)
    : pending;
  const batches = splitBatches(scheduled, BATCH_SIZE);
  const totalBatches = batches.length;
  let droppedLines = 0;

  // One failed batch stops the others: the model would most likely fail them too (see
  // translateBatch), and the draft keeps every finished batch for the next request.
  const stop = new AbortController();
  const batchSignal = AbortSignal.any([signal, stop.signal]);
  let next = 0;
  let finished = 0;
  // Draft writes are serialised so a slower write never replaces a newer draft.
  let saved: Promise<void> = Promise.resolve();
  reportProgress?.(t("piLanguagePacks.progress", { done: 0, total: totalBatches }));
  const worker = async () => {
    while (next < batches.length) {
      batchSignal.throwIfAborted();
      const batch = batches[next++];
      if (!batch) continue;
      const { accepted, dropped } = await translateBatch(ctx, context, plan, batch, batchSignal);
      droppedLines += dropped;
      for (const item of batch) {
        const value = accepted.get(item.id);
        if (value !== undefined) draft[item.table][item.key] = value;
      }
      const snapshot = JSON.stringify(draft);
      saved = saved.then(() => writeAtomic(path, snapshot));
      await saved;
      finished++;
      reportProgress?.(t("piLanguagePacks.progress", { done: finished, total: totalBatches }));
    }
  };
  const workers = Array.from({ length: Math.min(PARALLEL_BATCHES, batches.length) }, () =>
    worker().catch((error: unknown) => {
      stop.abort();
      throw error;
    }),
  );
  const outcomes = await Promise.allSettled(workers);
  // Every worker has stopped, so the draft on disk holds all finished batches.
  await saved.catch(() => undefined);
  signal.throwIfAborted();
  // The first real failure (a SettingsRefusal from translateBatch), not a sibling's abort.
  const failure = outcomes.find(
    (outcome): outcome is PromiseRejectedResult =>
      outcome.status === "rejected" &&
      !(outcome.reason instanceof Error && outcome.reason.name === "AbortError"),
  );
  if (failure) throw failure.reason;
  if (outcomes.some((outcome) => outcome.status === "rejected"))
    throw new SettingsRefusal("language_pack_translate_failed");

  signal.throwIfAborted();
  const json = buildPackJson(plan, draft, extras);
  const loaded = inspectPackJson(json);
  const filename = packFileName(plan.locale);
  const botHome = await ctx.local.workplaces.botHome(context.botId, signal);
  const filePath = join(botHome, filename);
  await writeAtomic(filePath, json);
  // Keep partial progress only while unfinished; clear the draft once the pack file is written.
  await rm(path, { force: true }).catch(() => {
    // Removing a temporary draft file is best-effort cleanup.
  });

  const allowed = await confirmImportPackCard(
    ctx,
    context,
    call,
    loaded,
    { file: filePath, use: plan.use },
    signal,
  );
  if (!allowed) {
    return { filename, filePath, loaded, imported: false, switched: false, droppedLines };
  }
  const { switched } = await importAndMaybeSwitch(loaded, plan.use, signal);
  return { filename, filePath, loaded, imported: true, switched, droppedLines };
}
