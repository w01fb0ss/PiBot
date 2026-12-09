// Fixed operations of the official CLI. The model never supplies a program, flag or raw argument:
// write switches (`--yes`), credential dumps (`--debug-unsafe`) and self update are unreachable.
// Future semi-auto publish commands will stay disabled by default (`disabledTools`), preview via
// `--dry-run`, require `send_out` (`user_send_confirmation`) approval, execute once with `--yes`,
// and never auto-retry on timeout or `WRITE_OUTCOME_UNKNOWN`.
import { type InstalledPinnedBinary, pinnedConfigDir, runPinnedBinary } from "@pibot/plugin-sdk";

export type DouyinOperation =
  | { kind: "auth_status" }
  | { kind: "login_begin"; force?: boolean }
  | { kind: "login_complete" }
  | { kind: "logout" }
  | { kind: "video_list"; count?: number; maxTime?: number }
  | { kind: "video_text"; videoId: string }
  | { kind: "favorites"; count?: number; maxTime?: number };

export type DouyinResult =
  | { ok: true; data: unknown }
  | { ok: false; code: string; retryable: boolean };

function range(operation: { count?: number; maxTime?: number }) {
  return [
    ...(operation.count !== undefined ? ["--count", String(operation.count)] : []),
    ...(operation.maxTime !== undefined ? ["--max-time", String(operation.maxTime)] : []),
  ];
}

export function douyinArgs(operation: DouyinOperation): string[] {
  switch (operation.kind) {
    case "auth_status":
      return ["auth", "status"];
    case "login_begin":
      return ["auth", "login", "--begin", ...(operation.force ? ["--force"] : [])];
    case "login_complete":
      return ["auth", "login", "--complete"];
    case "logout":
      return ["auth", "logout"];
    case "video_list":
      return ["video", "list", ...range(operation)];
    case "video_text":
      // The CLI's own flag is an integer; passed as text so no id loses precision.
      return ["video", "text", "--data", JSON.stringify({ item_id: operation.videoId })];
    case "favorites":
      return ["user", "favorites", ...range(operation)];
  }
}

const CODE = /^[A-Z][A-Z0-9_]{1,63}$/;

/**
 * One JSON envelope on stdout. Free-form messages and `error.details` are dropped: they carry
 * request URLs with device parameters.
 */
export function parseOutput(stdout: string): DouyinResult {
  let json: unknown;
  try {
    json = JSON.parse(stdout.trim());
  } catch {
    return { ok: false, code: "INVALID_RESPONSE", retryable: false };
  }
  if (!json || typeof json !== "object")
    return { ok: false, code: "INVALID_RESPONSE", retryable: false };
  const envelope = json as {
    ok?: unknown;
    data?: unknown;
    error?: { code?: unknown; retryable?: unknown };
  };
  if (envelope.ok === true) return { ok: true, data: envelope.data ?? {} };
  const code =
    typeof envelope.error?.code === "string" && CODE.test(envelope.error.code)
      ? envelope.error.code
      : "unknown";
  return { ok: false, code, retryable: envelope.error?.retryable === true };
}

/** Runs one fixed operation of the verified binary, without a shell, in Pi Bot's state folder. */
export async function runDouyin(
  installed: InstalledPinnedBinary,
  operation: DouyinOperation,
  platform: NodeJS.Platform,
  signal: AbortSignal,
  sourceEnv: NodeJS.ProcessEnv = process.env,
): Promise<DouyinResult> {
  const ran = await runPinnedBinary({
    installed,
    args: douyinArgs(operation),
    platform,
    signal,
    includeUnixSbin: true,
    extraEnv: {
      DOUYIN_OPEN_CLI_CONFIG_DIR: pinnedConfigDir(installed.stateDir),
      DOUYIN_OPEN_CLI_TELEMETRY: "0",
      METRICS_LOG_LEVEL: "none",
      LANG: "zh_CN.UTF-8",
    },
    sourceEnv,
  });
  if (ran.timedOut) return { ok: false, code: "REQUEST_TIMEOUT", retryable: true };
  if (ran.overflow) return { ok: false, code: "OUTPUT_TOO_LARGE", retryable: false };
  const result = parseOutput(ran.stdout);
  // A success envelope with a failing exit status is not trusted as success.
  return result.ok && ran.exitCode !== 0
    ? { ok: false, code: "unknown", retryable: false }
    : result;
}
