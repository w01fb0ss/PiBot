import { spawn } from "node:child_process";
import { stat } from "node:fs/promises";
import { join, posix } from "node:path";
import type { HostParams, HostResults } from "@pibot/protocol";

type Options = {
  platform: NodeJS.Platform;
  home(): string;
  localAppData?: string;
  programFiles?: string;
  openPath(path: string): Promise<string>;
};
type Result = HostResults["host.memoryOllama"];

export function memoryOllamaApplication(options: Options) {
  const { platform, home, localAppData, programFiles } = options;
  return async (
    action: HostParams["host.memoryOllama"]["action"],
    signal: AbortSignal,
  ): Promise<Result> => {
    signal.throwIfAborted();
    const candidates =
      platform === "darwin"
        ? [
            join(posix.sep, "Applications", "Ollama.app"),
            join(home(), "Applications", "Ollama.app"),
          ]
        : platform === "win32"
          ? [
              localAppData && join(localAppData, "Programs", "Ollama", "ollama app.exe"),
              programFiles && join(programFiles, "Ollama", "ollama app.exe"),
            ]
          : platform === "linux"
            ? [
                join(posix.sep, "usr", "local", "bin", "ollama"),
                join(posix.sep, "usr", "bin", "ollama"),
              ]
            : [];
    if (!candidates.length) return "unsupported";
    for (const file of candidates) {
      signal.throwIfAborted();
      if (!file) continue;
      try {
        const info = await stat(file);
        if (platform === "darwin" ? !info.isDirectory() : !info.isFile()) continue;
      } catch (error) {
        if (["ENOENT", "ENOTDIR", "EACCES"].includes((error as NodeJS.ErrnoException).code ?? ""))
          continue;
        return "failed";
      }
      if (action === "detect") return "installed";
      if (platform !== "linux") return (await options.openPath(file)) ? "failed" : "opened";
      return new Promise<Result>((resolve) => {
        // Start an existing system installation as the person requested, with no shell and no user arguments.
        const child = spawn(file, ["serve"], {
          detached: true,
          stdio: "ignore",
          env: { ...process.env, OLLAMA_HOST: "127.0.0.1:11434" },
        });
        child.once("error", () => resolve("failed"));
        child.once("spawn", () => {
          child.unref();
          resolve("opened");
        });
      });
    }
    return "missing";
  };
}
