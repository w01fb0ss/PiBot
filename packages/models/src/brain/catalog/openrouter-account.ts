// Tells a free OpenRouter account from a paid one, so a free account starts on a free model.
import { AgentError, type AgentRuntime } from "@pibot/agent";
import type { ModelInfo } from "@pibot/models-contract/full";
import { z } from "zod";

export const OPENROUTER_ID = "openrouter";
const KEY_URL = "https://openrouter.ai/api/v1/key";
const PROBE_TIMEOUT_MS = 8_000;
const CATALOG_TIMEOUT_MS = 10_000;

export type OpenRouterTier = "free" | "paid" | "unknown";

// The docs describe `is_free_tier` both as "a free tier key" and as "never paid for credits";
// either way only an explicit boolean decides, and everything else keeps today's paid default.
const KeyInfoSchema = z.object({
  data: z.object({ is_free_tier: z.boolean().optional() }),
});

/** Reads the key's own account info; the key goes only to OpenRouter, never to a log. */
export async function probeOpenRouterTier(
  apiKey: string,
  fetchImpl: typeof fetch,
  signal: AbortSignal,
): Promise<{ tier: OpenRouterTier; reason?: string }> {
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(PROBE_TIMEOUT_MS)]);
  let response: Response;
  try {
    response = await fetchImpl(KEY_URL, {
      headers: { Authorization: `Bearer ${apiKey}` },
      redirect: "error",
      signal: deadline,
    });
  } catch {
    return { tier: "unknown", reason: deadline.aborted ? "timeout" : "network" };
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => {
      // Draining a rejected response is best effort; the status already decided the answer.
    });
    return { tier: "unknown", reason: `http_${response.status}` };
  }
  let raw: unknown;
  try {
    raw = await response.json();
  } catch {
    return { tier: "unknown", reason: deadline.aborted ? "timeout" : "invalid_json" };
  }
  const parsed = KeyInfoSchema.safeParse(raw);
  const free = parsed.success ? parsed.data.data.is_free_tier : undefined;
  if (free === undefined) return { tier: "unknown", reason: "no_tier" };
  return { tier: free ? "free" : "paid" };
}

// Families that handle Pi Bot's tool calls well, best first. A preference order, not a list of
// ids: OpenRouter's free models come and go, so whatever the live catalog offers is ranked.
const FAMILIES = ["deepseek", "qwen", "moonshotai", "z-ai", "openai", "google", "meta-llama"];

function familyRank(id: string) {
  const family = id.replace(/^~/, "").split("/")[0] ?? "";
  const rank = FAMILIES.indexOf(family);
  return rank === -1 ? FAMILIES.length : rank;
}

/** The free OpenRouter model to start a free account on, if the catalog has one with tools. */
export function pickFreeModel(
  models: readonly ModelInfo[],
  toolCalling: ReadonlySet<string>,
): ModelInfo | undefined {
  return models
    .filter(
      (model) =>
        model.provider === OPENROUTER_ID && model.id.endsWith(":free") && toolCalling.has(model.id),
    )
    .sort(
      (a, b) =>
        familyRank(a.id) - familyRank(b.id) ||
        b.contextWindow - a.contextWindow ||
        a.id.localeCompare(b.id),
    )[0];
}

/**
 * The connected OpenRouter account's tier, held in memory only: it is learned when a key is
 * saved and decides the model a setup screen preselects, never a choice the user already made.
 */
export class OpenRouterAccount {
  private tier: OpenRouterTier = "unknown";
  private generation = 0;

  constructor(
    private readonly deps: {
      fetch: typeof fetch;
      agent: Pick<AgentRuntime, "listModels" | "toolCallingModels" | "refreshModels">;
      warn(event: string, detail: Record<string, string>): void;
    },
  ) {}

  get free() {
    return this.tier === "free";
  }

  clear() {
    this.generation++;
    this.tier = "unknown";
  }

  /**
   * Learns the tier of a key that was just saved and returns the free model to try, if any. It
   * never throws: the tier only picks a starting model, so a failure keeps the paid default.
   */
  async learn(apiKey: string, signal: AbortSignal): Promise<ModelInfo | undefined> {
    try {
      return await this.check(apiKey, signal);
    } catch (error) {
      this.deps.warn("openrouter_tier_failed", {
        code: error instanceof AgentError ? error.code : "internal",
      });
      return undefined;
    }
  }

  private async check(apiKey: string, signal: AbortSignal): Promise<ModelInfo | undefined> {
    const generation = ++this.generation;
    this.tier = "unknown";
    const result = await probeOpenRouterTier(apiKey, this.deps.fetch, signal);
    if (generation !== this.generation) return undefined;
    if (result.reason) this.deps.warn("openrouter_tier_unknown", { reason: result.reason });
    this.tier = result.tier;
    if (result.tier !== "free") return undefined;
    const found = await this.freeModel();
    if (found || generation !== this.generation) return found;
    // A catalog cached before tool support was recorded has no candidates; one fresh read fixes it.
    try {
      await this.deps.agent.refreshModels?.(
        OPENROUTER_ID,
        AbortSignal.any([signal, AbortSignal.timeout(CATALOG_TIMEOUT_MS)]),
      );
    } catch (error) {
      this.deps.warn("openrouter_catalog_refresh_failed", {
        code: error instanceof AgentError ? error.code : "internal",
      });
      return undefined;
    }
    return generation === this.generation ? this.freeModel() : undefined;
  }

  /** Undefined unless the account is free and the catalog has a free model that takes tools. */
  async freeModel(listed?: readonly ModelInfo[]): Promise<ModelInfo | undefined> {
    if (this.tier !== "free" || !this.deps.agent.toolCallingModels) return undefined;
    const [models, toolCalling] = await Promise.all([
      listed ?? this.deps.agent.listModels(),
      this.deps.agent.toolCallingModels(OPENROUTER_ID),
    ]);
    return pickFreeModel(models, toolCalling);
  }
}
