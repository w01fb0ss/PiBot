import type { PushRequest } from "@pibot/link/room";
import { readJson } from "./body.ts";
import type { ExpoResult } from "./expo.ts";

const HARMONY_PREFIX = "HarmonyPushToken[";
const HARMONY_PUSH_BASE = "https://push-api.cloud.huawei.com/v3";

const bodies = {
  approval: "有 Bot 需要你审批 · Approval requested",
  run_done: "任务已完成 · Task completed",
  run_failed: "任务未完成 · Task failed",
} as const;

export function isHarmonyPushToken(token: string): boolean {
  return token.startsWith(HARMONY_PREFIX) && token.endsWith("]");
}

function unwrapHarmonyToken(token: string): string {
  return token.slice(HARMONY_PREFIX.length, -1);
}

/**
 * Forward privacy-preserving push notices or wake signals to Huawei Push Kit REST v3.
 * Never carries chat or approval plaintext; route stays end-to-end encrypted.
 */
export async function sendHarmonyPush(
  push: PushRequest,
  projectId: string,
  accessToken: string,
  signal: AbortSignal,
  transport: typeof fetch = fetch,
): Promise<ExpoResult> {
  const rawToken = unwrapHarmonyToken(push.expoToken);
  const url = `${HARMONY_PUSH_BASE}/${encodeURIComponent(projectId)}/messages:send`;
  const payload =
    push.kind === "wake"
      ? {
          payload: {
            extraData: JSON.stringify({ kind: "wake", id: push.route }),
          },
          target: { token: [rawToken] },
          pushOptions: { ttl: 30 },
        }
      : {
          payload: {
            notification: {
              category: "IM",
              title: "Pi Bot",
              body: bodies[push.kind],
              clickAction: {
                actionType: 0,
                data: { route: push.route, kind: push.kind },
              },
            },
          },
          target: { token: [rawToken] },
        };

  const response = await transport(url, {
    method: "POST",
    redirect: "manual",
    signal,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${accessToken}`,
      "push-type": push.kind === "wake" ? "6" : "0",
    },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    await response.body?.cancel();
    return "failed";
  }
  try {
    const body = (await readJson(response.body, signal)) as { code?: unknown };
    if (body.code === "80000000") return "ok";
    // 80300007 = invalid/expired push token; tell desktop to forget it.
    if (body.code === "80300007") return "unregistered";
    return "failed";
  } catch {
    return "failed";
  }
}
