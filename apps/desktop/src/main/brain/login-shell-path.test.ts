import { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import {
  collectLoginShellPath,
  type LoginShellChild,
  readLoginShellPath,
} from "./login-shell-path.ts";

class FakeChild extends EventEmitter implements LoginShellChild {
  readonly pid = 4242;
  readonly stdout = new PassThrough();
}

describe("login-shell-path", () => {
  it("waits for buffered stdout chunks that arrive after exit", async () => {
    const child = new FakeChild();
    const pending = collectLoginShellPath(child, {
      timeoutMs: 500,
      checkDir: async (entry) => entry === "/opt/homebrew/bin" || entry === "/usr/local/bin",
    });

    // Simulate Node emitting "exit" before stdout finishes delivering the closing marker across chunks.
    child.stdout.write("__PIBOT_PATH_START__/opt/homebrew/bin:");
    child.emit("exit", 0);
    await new Promise((r) => setTimeout(r, 15));
    child.stdout.write("/usr/local/bin:/missing/dir__PIBOT_PATH_");
    child.stdout.end("END__");

    expect(await pending).toEqual(["/opt/homebrew/bin", "/usr/local/bin"]);
  });

  it("resolves immediately on exit once markers arrive even if a helper keeps stdout open", async () => {
    const child = new FakeChild();
    const started = performance.now();
    const pending = collectLoginShellPath(child, {
      timeoutMs: 3_000,
      checkDir: async () => true,
    });

    child.stdout.write("__PIBOT_PATH_START__/usr/bin:/usr/local/bin__PIBOT_PATH_END__");
    child.emit("exit", 0);
    // Intentionally leave stdout open without emitting "close" (e.g. detached zsh helper).

    expect(await pending).toEqual(["/usr/bin", "/usr/local/bin"]);
    expect(performance.now() - started).toBeLessThan(500);
    expect(child.stdout.destroyed).toBe(true);
    expect(child.listenerCount("close")).toBe(0);
  });

  it("returns undefined once stdout drains without markers after exit 0", async () => {
    const child = new FakeChild();
    const pending = collectLoginShellPath(child, {
      timeoutMs: 500,
      checkDir: async () => true,
    });

    child.emit("exit", 0);
    child.stdout.end("motd noise without markers");

    expect(await pending).toBeUndefined();
  });

  it("kills the process group and settles once when output exceeds maxOutput", async () => {
    const child = new FakeChild();
    let kills = 0;
    const pending = collectLoginShellPath(child, {
      timeoutMs: 500,
      maxOutput: 16,
      killGroup: () => {
        kills++;
      },
      checkDir: async () => true,
    });

    child.stdout.write("x".repeat(32));
    child.stdout.write("y".repeat(32));
    child.emit("exit", 0);

    expect(await pending).toBeUndefined();
    expect(kills).toBe(1);
  });

  it("closes stdout without killing the process group when a helper holds stdout open after exit 0 without markers", async () => {
    const child = new FakeChild();
    let kills = 0;
    const pending = collectLoginShellPath(child, {
      timeoutMs: 40,
      killGroup: () => {
        kills++;
      },
      checkDir: async () => true,
    });

    child.stdout.write("motd noise without markers");
    child.emit("exit", 0);
    // Intentionally leave stdout open (e.g. a same-group helper inherited stdout).

    expect(await pending).toBeUndefined();
    expect(kills).toBe(0);
    expect(child.stdout.destroyed).toBe(true);
    expect(child.listenerCount("close")).toBe(0);
    expect(child.stdout.listenerCount("data")).toBe(0);
  });

  it("kills the process group and closes stdout when the shell times out before exiting", async () => {
    const child = new FakeChild();
    let kills = 0;
    const pending = collectLoginShellPath(child, {
      timeoutMs: 40,
      killGroup: () => {
        kills++;
      },
      checkDir: async () => true,
    });

    expect(await pending).toBeUndefined();
    expect(kills).toBe(1);
    expect(child.stdout.destroyed).toBe(true);
  });

  it("does not kill the process group if helper output exceeds maxOutput after the shell exits", async () => {
    const child = new FakeChild();
    let kills = 0;
    const pending = collectLoginShellPath(child, {
      timeoutMs: 500,
      maxOutput: 16,
      killGroup: () => {
        kills++;
      },
      checkDir: async () => true,
    });

    child.emit("exit", 0);
    child.stdout.write("x".repeat(32));

    expect(await pending).toBeUndefined();
    expect(kills).toBe(0);
    expect(child.stdout.destroyed).toBe(true);
  });

  it.skipIf(process.platform === "win32")(
    "keeps a same-group helper alive on drain timeout after a real shell exits without markers",
    async () => {
      const child = spawn("/bin/sh", ["-c", 'sleep 30 & printf "%s\\n" "$!"'], {
        stdio: ["ignore", "pipe", "ignore"],
        detached: true,
      });
      let helperPid: number | undefined;
      const pidReady = new Promise<number>((resolve, reject) => {
        let buf = "";
        const cleanup = () => {
          child.stdout?.off("data", onData);
          child.stdout?.off("close", onClose);
          child.off("error", onError);
        };
        const onData = (chunk: string | Buffer) => {
          buf += String(chunk);
          const line = buf.split("\n")[0]?.trim();
          if (buf.includes("\n") && line && /^\d+$/.test(line)) {
            helperPid = Number(line);
            cleanup();
            resolve(helperPid);
          }
        };
        const onClose = () => {
          cleanup();
          reject(new Error("stdout closed before helper pid arrived"));
        };
        const onError = (err: Error) => {
          cleanup();
          reject(err);
        };
        child.stdout?.on("data", onData);
        child.stdout?.once("close", onClose);
        child.once("error", onError);
      });
      try {
        const [result, pid] = await Promise.all([
          collectLoginShellPath(child, { timeoutMs: 400 }),
          pidReady,
        ]);
        expect(result).toBeUndefined();
        expect(child.stdout?.destroyed).toBe(true);
        // Allow init/launchd to reap if SIGKILL had been sent erroneously.
        await new Promise((r) => setTimeout(r, 30));
        expect(() => process.kill(pid, 0)).not.toThrow();
      } finally {
        if (helperPid) {
          try {
            process.kill(helperPid, "SIGKILL");
          } catch {
            // Already exited.
          }
        }
        if (child.pid) {
          try {
            process.kill(-child.pid, "SIGKILL");
          } catch {
            // Already exited.
          }
        }
      }
    },
  );

  it("returns undefined on win32 without spawning a shell", async () => {
    expect(await readLoginShellPath("win32", {})).toBeUndefined();
  });
});
