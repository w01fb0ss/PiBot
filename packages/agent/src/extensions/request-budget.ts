import type { TranscriptContext } from "@earendil-works/pi-ai";
import { AgentError } from "../core/errors.ts";
import { contextBudget } from "../runtime/context-budget.ts";
import { historyTokens, messageTokens } from "../runtime/context-estimate.ts";
import { shortenToolText } from "./tool-result-trim.ts";

type Message = TranscriptContext["messages"][number];
/** Last-resort request projection; originals, tool arguments and signed reasoning remain intact. */
export function fitRequest(messages: Message[], window: number, scale = 1) {
  const limit = contextBudget(window).inputLimit;
  // The response calibration needs the exact raw count; admission rounds each trimming
  // deduction conservatively, so dividing the scaled total back by scale is not equivalent.
  let estimate = historyTokens(messages);
  let tokens = Math.ceil(estimate * scale);
  if (tokens <= limit) return { messages, tokens, estimate };
  const fitted = messages.slice();
  for (let i = 0; i < fitted.length && tokens > limit; i++) {
    const message = fitted[i];
    if (message?.role !== "toolResult" || message.toolName.startsWith("memory_")) continue;
    const next = {
      ...message,
      content: message.content.map((part) =>
        part.type === "text" ? { ...part, text: shortenToolText(part.text) } : part,
      ),
    };
    fitted[i] = next;
    const saved = messageTokens(message) - messageTokens(next);
    estimate -= saved;
    tokens -= Math.floor(saved * scale);
  }
  if (tokens > limit) throw new AgentError("context_too_large");
  return { messages: fitted, tokens, estimate };
}
