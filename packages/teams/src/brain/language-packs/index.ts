import { createHash } from "node:crypto";
import {
  type CapabilityContext,
  mainDirectRun,
  type ToolExecutor,
  type ToolRunContext,
} from "@pibot/brain/kit";
import { createTranslator, policyReasonKey } from "@pibot/i18n";
import { type LanguagePackState, piLanguagePackTools } from "@pibot/protocol";
import { SettingsRepo } from "@pibot/storage";
import { SettingsRefusal } from "../settings/plan.ts";
import {
  languagePackCreateCard,
  languagePackImportCard,
  languagePackRemoveCard,
  type PreparedPackRemove,
} from "./cards.ts";
import {
  type CreatePackPlan,
  confirmImportPackCard,
  executeLanguagePackCreate,
  prepareLanguagePackCreate,
} from "./create-pack.ts";
import {
  type LoadedPackFile,
  type PreparedPackImport,
  preparePackImport,
  readPackAtPath,
} from "./read-pack.ts";

function interactive(ctx: CapabilityContext, context: ToolRunContext) {
  return (
    mainDirectRun(ctx.local, context) && !context.executionDevice?.target?.startsWith("runner:")
  );
}

function refusal(code: string, context: ToolRunContext) {
  const t = createTranslator(context.language);
  return {
    text: t(policyReasonKey(code) ?? "policy.reason.language_pack_unavailable"),
    isError: true,
  };
}

function reason(error: unknown) {
  if (error instanceof SettingsRefusal) return error.code;
  return "language_pack_unavailable";
}

function digest(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

export function registerPiLanguagePacks(ctx: CapabilityContext) {
  const rpc = ctx.rpc.settings;
  if (!rpc) return { async stop() {} };
  let writing = Promise.resolve();

  const serialize = <T>(work: () => Promise<T>): Promise<T> => {
    const next = writing.then(work);
    writing = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  };

  const onlyPi =
    (run: ToolExecutor): ToolExecutor =>
    (context, call, signal, authorization) =>
      interactive(ctx, context)
        ? run(context, call, signal, authorization)
        : Promise.resolve(refusal("pi_manager_main_only", context));

  const auditChange = (
    context: ToolRunContext,
    toolCallId: string,
    approvalId: string | undefined,
    key: string,
    before: unknown,
    after: unknown,
    reasonCode: string,
  ) => {
    ctx.local.approvals.audit.append({
      botId: context.botId,
      runId: context.runId,
      kind: "pi.settings_changed",
      summary: "Pi changed a setting / Pi 修改了设置",
      detail: {
        actor: "user",
        reasonCode,
        ...(approvalId ? { approvalId } : {}),
        toolCallId,
        piSetting: { scope: "app", key, before, after },
      },
    });
  };

  const importAndMaybeSwitch = async (
    context: ToolRunContext,
    toolCallId: string,
    approvalId: string | undefined,
    loaded: LoadedPackFile,
    use: boolean,
    signal: AbortSignal,
  ) => {
    const existing = (await rpc("languagePacks.list", undefined, signal)) as LanguagePackState;
    const had = existing.entries.some((entry) => entry.locale === loaded.pack.locale);
    await rpc(
      "languagePacks.import",
      { json: loaded.json, coverage: loaded.inspection.coverage },
      signal,
    );
    auditChange(
      context,
      toolCallId,
      approvalId,
      "languagePack",
      had ? loaded.pack.locale : null,
      loaded.pack.locale,
      "language_pack_imported",
    );
    if (!use) return { switched: false };
    const beforeLang = new SettingsRepo(ctx.db).get().language;
    await rpc("settings.set", { language: loaded.pack.locale }, signal);
    auditChange(
      context,
      toolCallId,
      approvalId,
      "language",
      beforeLang,
      loaded.pack.locale,
      "settings_change_applied",
    );
    return { switched: true };
  };

  const releases = [
    ctx.local.provideToolPolicyFor(
      "language_pack_import",
      async (context, _call, _tool, input, signal) => {
        if (!interactive(ctx, context)) return { requests: [] };
        try {
          const parsed = piLanguagePackTools.language_pack_import.schema.parse(input);
          const prepared = await preparePackImport(
            ctx,
            context,
            parsed.path,
            parsed.use ?? false,
            signal,
          );
          // Settings first in both modes: the gate shows the first of equally strict results, and
          // only the settings result is a person-only `settings_change` card. An outside file's
          // read_file "ask" carries no category, so leading with it made the card category the
          // tool name, which the approval schema rejects; it still refuses a protected path.
          const requests = [
            { category: "settings_change" as const, operation: "language_pack" as const },
            { category: "read_file" as const, path: prepared.canonicalPath },
          ];
          return {
            primary: true,
            requests,
            prepared,
            binding: digest(
              prepared.mode === "ready"
                ? {
                    mode: "ready",
                    canonicalPath: prepared.canonicalPath,
                    hash: prepared.hash,
                    use: prepared.use,
                  }
                : {
                    mode: "deferred_read",
                    canonicalPath: prepared.canonicalPath,
                    use: prepared.use,
                  },
            ),
          };
        } catch (error) {
          signal.throwIfAborted();
          const code = reason(error);
          return {
            primary: true,
            requests: [],
            refusal: code,
            refusalText: refusal(code, context).text,
          };
        }
      },
    ),
    ctx.tools.executor(
      "language_pack_import",
      onlyPi(async (context, call, signal, authorization) => {
        const prepared = authorization?.data as PreparedPackImport | undefined;
        if (!prepared || !authorization) return refusal("language_pack_confirm", context);
        const t = createTranslator(context.language);
        try {
          let loaded: LoadedPackFile;
          if (prepared.mode === "ready") {
            if (!authorization.confirmedNow || !authorization.approvalId)
              return refusal("language_pack_confirm", context);
            loaded = await readPackAtPath(prepared.canonicalPath, signal, {
              fileId: prepared.fileId,
              hash: prepared.hash,
            });
          } else {
            loaded = await readPackAtPath(prepared.canonicalPath, signal);
            const allowed = await confirmImportPackCard(
              ctx,
              context,
              call,
              loaded,
              { file: prepared.canonicalPath, use: prepared.use },
              signal,
            );
            if (!allowed) return refusal("approval_user_denied", context);
          }
          return await serialize(async () => {
            signal.throwIfAborted();
            authorization.assertCurrent();
            const { switched } = await importAndMaybeSwitch(
              context,
              call.id,
              authorization.approvalId,
              loaded,
              prepared.use,
              signal,
            );
            const params = { name: loaded.pack.name, coverage: loaded.inspection.coverage };
            return {
              text: t(
                switched ? "piLanguagePacks.doneImportSwitched" : "piLanguagePacks.doneImport",
                params,
              ),
              summary: t(
                switched ? "piLanguagePacks.doneImportSwitched" : "piLanguagePacks.doneImport",
                params,
              ),
            };
          });
        } catch (error) {
          signal.throwIfAborted();
          return refusal(reason(error), context);
        }
      }),
    ),
    ctx.tools.card("language_pack_import", languagePackImportCard),

    ctx.local.provideToolPolicyFor(
      "language_pack_remove",
      async (context, _call, _tool, input, signal) => {
        if (!interactive(ctx, context)) return { requests: [] };
        try {
          const { locale } = piLanguagePackTools.language_pack_remove.schema.parse(input);
          const list = (await rpc("languagePacks.list", undefined, signal)) as LanguagePackState;
          const entry = list.entries.find((item) => item.locale === locale);
          if (!entry) throw new SettingsRefusal("language_pack_not_found");
          const inUse = new SettingsRepo(ctx.db).get().language === locale;
          const prepared: PreparedPackRemove = { entry, inUse };
          return {
            primary: true,
            requests: [{ category: "settings_change", operation: "language_pack" }],
            prepared,
            binding: digest({ locale, importedAt: entry.importedAt, inUse }),
          };
        } catch (error) {
          signal.throwIfAborted();
          const code = reason(error);
          return {
            primary: true,
            requests: [],
            refusal: code,
            refusalText: refusal(code, context).text,
          };
        }
      },
    ),
    ctx.tools.executor(
      "language_pack_remove",
      onlyPi(async (context, call, signal, authorization) => {
        const prepared = authorization?.data as PreparedPackRemove | undefined;
        if (!prepared || !authorization?.confirmedNow || !authorization.approvalId)
          return refusal("language_pack_confirm", context);
        const t = createTranslator(context.language);
        return serialize(async () => {
          signal.throwIfAborted();
          authorization.assertCurrent();
          try {
            const beforeLang = new SettingsRepo(ctx.db).get().language;
            await rpc("languagePacks.remove", { locale: prepared.entry.locale }, signal);
            auditChange(
              context,
              call.id,
              authorization.approvalId,
              "languagePack",
              prepared.entry.locale,
              null,
              "language_pack_removed",
            );
            if (beforeLang === prepared.entry.locale) {
              auditChange(
                context,
                call.id,
                authorization.approvalId,
                "language",
                beforeLang,
                "system",
                "settings_change_applied",
              );
            }
            const text = t("piLanguagePacks.doneRemove", { name: prepared.entry.name });
            return { text, summary: text };
          } catch (error) {
            signal.throwIfAborted();
            return refusal(reason(error), context);
          }
        });
      }),
    ),
    ctx.tools.card("language_pack_remove", languagePackRemoveCard),

    ctx.local.provideToolPolicyFor(
      "language_pack_create",
      async (context, _call, _tool, input, signal) => {
        if (!interactive(ctx, context)) return { requests: [] };
        try {
          const parsed = piLanguagePackTools.language_pack_create.schema.parse(input);
          const plan = await prepareLanguagePackCreate(ctx, context, parsed);
          return {
            primary: true,
            requests: [{ category: "settings_change", operation: "language_pack" }],
            prepared: plan,
            binding: digest({
              locale: plan.locale,
              name: plan.name,
              englishName: plan.englishName,
              direction: plan.direction,
              use: plan.use,
              model: `${plan.model.provider}/${plan.model.id}`,
              remainingLines: plan.remainingLines,
            }),
          };
        } catch (error) {
          signal.throwIfAborted();
          const code = reason(error);
          return {
            primary: true,
            requests: [],
            refusal: code,
            refusalText: refusal(code, context).text,
          };
        }
      },
    ),
    ctx.tools.executor(
      "language_pack_create",
      onlyPi(async (context, call, signal, authorization) => {
        const plan = authorization?.data as CreatePackPlan | undefined;
        if (!plan || !authorization?.confirmedNow || !authorization.approvalId)
          return refusal("language_pack_confirm", context);
        const t = createTranslator(context.language);
        try {
          const outcome = await executeLanguagePackCreate(
            ctx,
            context,
            call,
            plan,
            authorization.reportProgress,
            (loaded, use, currentSignal) =>
              serialize(async () => {
                currentSignal.throwIfAborted();
                authorization.assertCurrent();
                return importAndMaybeSwitch(
                  context,
                  call.id,
                  authorization.approvalId,
                  loaded,
                  use,
                  currentSignal,
                );
              }),
            signal,
          );
          const summary = !outcome.imported
            ? t("piLanguagePacks.doneCreateSavedOnly", {
                name: plan.name,
                filename: outcome.filename,
              })
            : t(
                outcome.switched
                  ? "piLanguagePacks.doneCreateSwitched"
                  : "piLanguagePacks.doneCreateImported",
                {
                  name: plan.name,
                  coverage: outcome.loaded.inspection.coverage,
                },
              );
          return {
            text: JSON.stringify({
              file: outcome.filename,
              path: outcome.filePath,
              locale: plan.locale,
              coverage: outcome.loaded.inspection.coverage,
              imported: outcome.imported,
              switched: outcome.switched,
              droppedLines: outcome.droppedLines,
            }),
            summary,
          };
        } catch (error) {
          signal.throwIfAborted();
          return refusal(reason(error), context);
        }
      }),
    ),
    ctx.tools.card("language_pack_create", languagePackCreateCard),
  ];

  return {
    async stop() {
      for (const release of releases) release();
      await writing;
    },
  };
}
