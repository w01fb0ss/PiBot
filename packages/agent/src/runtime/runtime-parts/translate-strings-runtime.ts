import { getSupportedThinkingLevels } from "@earendil-works/pi-ai/models";
import { AgentError, mapAgentError } from "../../core/errors.ts";
import type { AgentRuntime } from "../../core/types.ts";
import { textTokens } from "../context-estimate.ts";
import { RequestAccounting } from "../request-observer.ts";
import type { RuntimeContext } from "../runtime.ts";
import { parseTranslatedStrings, translateStringsInstruction } from "../translate-strings.ts";

const TRANSLATE_TIMEOUT_MS = 120_000;
const TRANSLATE_MAX_TOKENS = 16_384;

export function createTranslateStringsOperation({
  auxiliaryModel,
  buildRuntime,
  deps,
}: RuntimeContext): NonNullable<AgentRuntime["translateStrings"]> {
  return async (request) => {
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(TRANSLATE_TIMEOUT_MS)]);
    const systemPrompt = translateStringsInstruction(request.target);
    const payload = JSON.stringify(request.strings);
    const inputEstimate = textTokens(systemPrompt) + textTokens(payload) + 256;
    try {
      signal.throwIfAborted();
      const { runtime } = await buildRuntime();
      signal.throwIfAborted();
      const fits = (candidate: { maxTokens: number; contextWindow: number }) =>
        inputEstimate + Math.min(4096, candidate.maxTokens) < candidate.contextWindow;
      const model = await auxiliaryModel(runtime, request.model, "translation", signal, fits);
      signal.throwIfAborted();
      const availableOutput = model.contextWindow - inputEstimate - 256;
      if (availableOutput < 512) throw new AgentError("context_too_large");
      const maxTokens = Math.min(TRANSLATE_MAX_TOKENS, model.maxTokens, availableOutput);
      const supported = getSupportedThinkingLevels(model);
      const reasoning = supported.includes("off")
        ? undefined
        : supported.find((level) => level !== "off");
      const accounting = new RequestAccounting(request.observer, deps.network?.observeRequest);
      const inputRate = Math.max(model.cost.input, model.cost.cacheWrite);
      const estimate =
        (inputRate * inputEstimate + model.cost.output * Math.min(maxTokens, inputEstimate * 2)) /
        1_000_000;
      const estimatedCostUsd =
        Number.isFinite(estimate) && estimate > 0 && model.cost.input >= 0 && model.cost.output >= 0
          ? estimate
          : undefined;
      const receipt = accounting.begin(model, "auxiliary", undefined, estimatedCostUsd);
      const pending = receipt.send(() =>
        runtime.completeSimple(
          model,
          {
            systemPrompt,
            messages: [{ role: "user", content: payload, timestamp: Date.now() }],
          },
          {
            signal,
            maxTokens,
            // Some reasoning models reject temperature when thinking stays enabled.
            ...(reasoning ? { reasoning } : { temperature: 0.2 }),
            maxRetries: 0,
            timeoutMs: TRANSLATE_TIMEOUT_MS,
          },
        ),
      );
      accounting.observe(receipt, pending);
      const result = await pending;
      await accounting.drain();
      signal.throwIfAborted();
      if (result.stopReason !== "stop")
        throw new AgentError(
          result.stopReason === "length"
            ? "output_limit"
            : result.stopReason === "aborted"
              ? "aborted"
              : mapAgentError(result.errorMessage),
        );
      const text = result.content
        .flatMap((part) => (part.type === "text" ? [part.text] : []))
        .join("");
      if (!text.trim()) throw new AgentError("provider_error");
      const strings = parseTranslatedStrings(text, request.strings);
      const usage = result.usage;
      return {
        strings,
        ...(usage
          ? {
              usage: {
                inputTokens: usage.input,
                outputTokens: usage.output,
                ...(Number.isFinite(usage.cost?.total) && usage.cost.total >= 0
                  ? { costUsd: usage.cost.total }
                  : {}),
              },
            }
          : {}),
      };
    } catch (error) {
      throw new AgentError(signal.aborted ? "aborted" : mapAgentError(error));
    }
  };
}
