import type { Reply } from "../../tools/fake-llm/scenario.ts";

/**
 * Creating a user-built group asks the coordinator's model once for starter suggestions, in the
 * background. Acceptance fixtures give those requests their own fake-model lane so they never
 * consume a scenario's scripted replies, and leave them out of request counts.
 */
export const STARTER_ROUTE = "group-starters";
export const STARTER_REPLIES: Reply[] = [
  { text: '["Plan the next step","Review the latest result","Summarize progress"]' },
];
export function starterRoute(body: Record<string, unknown>): string | undefined {
  const text = JSON.stringify(body);
  return text.includes("开场请求建议") || text.includes("concrete example requests the user")
    ? STARTER_ROUTE
    : undefined;
}
