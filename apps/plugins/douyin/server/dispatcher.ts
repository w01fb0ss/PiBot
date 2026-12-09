// Tool dispatch table for the Douyin built-in plugin.
// Sign-in happens in Connection Details; any tool called without a signed-in account throws
// ConnectorAuthenticationError so chat displays a plain-language notice and a "Sign in in Connections" button.
import { ConnectorAuthenticationError } from "@pibot/plugin-sdk";
import type { DouyinResult } from "./cli.ts";
import { extractAccountDisplayName } from "./login.ts";
import { Blocked, type DouyinService, failure } from "./service.ts";

const AUTH_CODES = new Set([
  "AUTH_REQUIRED",
  "AUTH_EXPIRED",
  "AUTH_NO_PENDING",
  "AUTH_DEVICE_CHANGED",
]);

function reply(result: DouyinResult) {
  if (result.ok) return { ok: true, data: result.data, untrusted: true };
  if (AUTH_CODES.has(result.code)) throw new ConnectorAuthenticationError();
  return failure(result.code);
}

function rangeArgs(args: Record<string, unknown>) {
  return {
    ...(typeof args.count === "number" ? { count: args.count } : {}),
    ...(typeof args.before === "number" ? { maxTime: args.before } : {}),
  };
}

export function createDouyinDispatcher(service: DouyinService) {
  return async function call(tool: string, args: Record<string, unknown>, signal: AbortSignal) {
    try {
      switch (tool) {
        case "douyin_status": {
          const installed = await service.installedStatus(signal);
          if (!installed) throw new ConnectorAuthenticationError();
          const result = await service.run({ kind: "auth_status" }, signal);
          if (!result.ok) {
            if (AUTH_CODES.has(result.code)) throw new ConnectorAuthenticationError();
            return failure(result.code);
          }
          const status = result.data as {
            logged_in?: unknown;
            reauthorization_required?: unknown;
          };
          const signedIn = status.logged_in === true && status.reauthorization_required !== true;
          if (!signedIn) throw new ConnectorAuthenticationError();
          const accountDisplayName = extractAccountDisplayName(status);
          return {
            ok: true,
            ready: true,
            signedIn: true,
            ...(accountDisplayName ? { accountDisplayName } : {}),
          };
        }
        case "douyin_login": {
          const installed = await service.installedStatus(signal);
          if (!installed || args.force === true) throw new ConnectorAuthenticationError();
          const result = await service.run({ kind: "auth_status" }, signal);
          if (!result.ok) {
            if (AUTH_CODES.has(result.code)) throw new ConnectorAuthenticationError();
            return failure(result.code);
          }
          const status = result.data as {
            logged_in?: unknown;
            reauthorization_required?: unknown;
          };
          if (status.logged_in !== true || status.reauthorization_required === true)
            throw new ConnectorAuthenticationError();
          const accountDisplayName = extractAccountDisplayName(status);
          return {
            ok: true,
            status: "signed_in",
            ...(accountDisplayName ? { accountDisplayName } : {}),
            hint: "Already signed in to Douyin. To switch accounts, open Connections → Douyin.",
          };
        }
        case "douyin_videos":
          return reply(await service.run({ kind: "video_list", ...rangeArgs(args) }, signal));
        case "douyin_video_text": {
          const videoId = typeof args.videoId === "string" ? args.videoId : "";
          if (!/^[1-9][0-9]{0,24}$/.test(videoId)) return failure("INVALID_ARGUMENT");
          return reply(await service.run({ kind: "video_text", videoId }, signal));
        }
        case "douyin_favorites":
          return reply(await service.run({ kind: "favorites", ...rangeArgs(args) }, signal));
        case "douyin_disconnect":
          return await service.disconnect(signal);
      }
      throw new Error("douyin_tool_unavailable");
    } catch (error) {
      if (error instanceof Blocked) return failure(error.message);
      throw error;
    }
  };
}
