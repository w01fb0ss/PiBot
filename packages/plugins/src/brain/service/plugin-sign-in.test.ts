import type { ConnectorStream } from "@pibot/plugins-contract/full";
import { describe, expect, it, vi } from "vitest";
import { ConnectorPool, type ConnectorPoolTarget } from "../pool/pool.ts";
import { baseCommandEnv } from "./connector-runtime.ts";
import { pluginSecretStream } from "./plugin-secrets.ts";

describe("baseCommandEnv", () => {
  it("preserves Windows profile and system variables needed by stdio plugins and pinned binaries", () => {
    const result = baseCommandEnv(
      {
        Path: "C:\\Windows\\System32",
        systemroot: "C:\\Windows",
        WINDIR: "C:\\Windows",
        systemdrive: "C:",
        userprofile: "C:\\Users\\Alice",
        LocalAppData: "C:\\Users\\Alice\\AppData\\Local",
        appdata: "C:\\Users\\Alice\\AppData\\Roaming",
        pathext: ".COM;.EXE;.BAT",
        comspec: "C:\\Windows\\System32\\cmd.exe",
        OPENAI_API_KEY: "sk-secret",
        CUSTOM_TOKEN: "should-not-leak",
      },
      "win32",
    );
    expect(result).toEqual({
      PATH: "C:\\Windows\\System32",
      SystemRoot: "C:\\Windows",
      windir: "C:\\Windows",
      SystemDrive: "C:",
      USERPROFILE: "C:\\Users\\Alice",
      LOCALAPPDATA: "C:\\Users\\Alice\\AppData\\Local",
      APPDATA: "C:\\Users\\Alice\\AppData\\Roaming",
      PATHEXT: ".COM;.EXE;.BAT",
      COMSPEC: "C:\\Windows\\System32\\cmd.exe",
    });
  });

  it("falls back to home for USERPROFILE on Windows when USERPROFILE is absent", () => {
    const result = baseCommandEnv({ Path: "C:\\Windows\\System32" }, "win32", "C:\\Users\\Alice");
    expect(result.USERPROFILE).toBe("C:\\Users\\Alice");
  });

  it("keeps the minimal POSIX allowlist on macOS and Linux", () => {
    const result = baseCommandEnv(
      {
        PATH: "/usr/bin:/bin",
        HOME: "/home/alice",
        LANG: "en_US.UTF-8",
        TMPDIR: "/tmp",
        USERPROFILE: "/should-be-dropped",
        APPDATA: "/should-be-dropped",
        OPENAI_API_KEY: "sk-secret",
      },
      "darwin",
      "/home/alice",
    );
    expect(result).toEqual({
      PATH: "/usr/bin:/bin",
      HOME: "/home/alice",
      LANG: "en_US.UTF-8",
      TMPDIR: "/tmp",
    });
  });
});

describe("pluginSecretStream cancellation", () => {
  it("sends MCP notifications/cancelled when a host sign-in request aborts", async () => {
    const written: string[] = [];
    const stream: ConnectorStream = {
      write: vi.fn(async (frame: string) => {
        written.push(frame);
      }),
      onMessage: () => () => undefined,
      onClose: () => () => undefined,
      close: async () => undefined,
    };
    const lifetime = new AbortController();
    const bridge = pluginSecretStream(stream, async () => ({}), lifetime.signal);
    const requestAbort = new AbortController();
    const pending = bridge.request("pibot/sign-in", { action: "start" }, requestAbort.signal);

    requestAbort.abort();
    await expect(pending).rejects.toThrow("aborted");

    expect(written).toHaveLength(2);
    const req = JSON.parse(written[0] ?? "{}") as { id?: string; method?: string };
    const cancel = JSON.parse(written[1] ?? "{}") as {
      method?: string;
      params?: { requestId?: string; reason?: string };
    };
    expect(req.method).toBe("pibot/sign-in");
    expect(cancel).toEqual({
      jsonrpc: "2.0",
      method: "notifications/cancelled",
      params: { requestId: req.id, reason: "aborted" },
    });
  });
});

describe("ConnectorPool per-call timeout override", () => {
  it("allows long-running plugin sign-in calls to outlive the default pool call timeout", async () => {
    const pool = new ConnectorPool({ callTimeoutMs: 25 });
    const target: ConnectorPoolTarget = {
      connectorId: "douyin",
      generation: 1,
      open: async () => ({
        listTools: async () => ({ tools: [] }),
        callTool: async () => ({}),
        onToolsChanged: () => () => undefined,
        close: async () => undefined,
      }),
    };
    try {
      const value = await pool.run(
        target,
        async (_connection, signal) => {
          await new Promise<void>((resolve, reject) => {
            const timer = setTimeout(resolve, 60);
            signal.addEventListener("abort", () => {
              clearTimeout(timer);
              reject(signal.reason);
            });
          });
          return "ok";
        },
        new AbortController().signal,
        { callTimeoutMs: 500 },
      );
      expect(value).toBe("ok");
    } finally {
      await pool.dispose();
    }
  });
});
