import { type IncomingMessage, request } from "node:http";
import { z } from "zod";

const tags = z.object({ models: z.array(z.object({ name: z.string().max(256) })).max(1000) });
const model = z.object({
  capabilities: z.array(z.string()),
  remote_host: z.string().nullable().optional(),
  remote_model: z.string().nullable().optional(),
});
const progressSchema = z.object({
  status: z.string(),
  digest: z.string().optional(),
  total: z.number().int().nonnegative().optional(),
  completed: z.number().int().nonnegative().optional(),
  error: z.string().optional(),
});
const localTag = /^[\w.-]+(?:\/[\w.-]+)?(?::[\w.-]+)?$/u;

export type OllamaInventory = { state: "offline" } | { state: "online"; models: string[] };

type Path = "/api/tags" | "/api/show" | "/api/pull";
type Post = { model: string; stream?: boolean };

export function createMemoryOllamaHttp(port = 11434) {
  function send(path: Path, signal: AbortSignal, post?: Post): Promise<IncomingMessage> {
    return new Promise((resolve, reject) => {
      const body = post && JSON.stringify(post);
      const req = request(
        {
          hostname: "127.0.0.1",
          port,
          path,
          signal,
          agent: false,
          method: body ? "POST" : "GET",
          headers: body
            ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) }
            : {},
        },
        (response) => {
          if (response.statusCode !== 200) {
            response.destroy();
            reject(new Error("memory_ollama_request_failed"));
          } else resolve(response);
        },
      );
      req.once("error", reject);
      req.end(body);
    });
  }
  async function json(path: Path, signal: AbortSignal, post?: Post): Promise<unknown> {
    const response = await send(path, signal, post);
    const chunks: Buffer[] = [];
    let bytes = 0;
    try {
      for await (const chunk of response) {
        bytes += chunk.length;
        if (bytes > 512 * 1024) throw new Error("memory_ollama_response_too_large");
        chunks.push(chunk);
      }
      return JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } finally {
      response.destroy();
    }
  }
  async function inventory(signal: AbortSignal, preferences: string[]): Promise<OllamaInventory> {
    const probe = AbortSignal.any([signal, AbortSignal.timeout(2200)]);
    const available = await json("/api/tags", probe).catch(() => undefined);
    signal.throwIfAborted();
    const parsed = tags.safeParse(available);
    if (!parsed.success) return { state: "offline" };
    const names = parsed.data.models
      .map(({ name }) => name)
      .filter((name) => localTag.test(name) && !/cloud|remote/i.test(name));
    const priority = [
      ...new Set([...preferences.filter((name) => names.includes(name)), ...names]),
    ].slice(0, 24);
    const models: string[] = [];
    for (let i = 0; i < priority.length; i += 4) {
      if (probe.aborted) break;
      const suitable = await Promise.all(
        priority.slice(i, i + 4).map(async (name) => {
          const value = model.safeParse(
            await json("/api/show", probe, { model: name }).catch(() => undefined),
          );
          return value.success &&
            value.data.capabilities.includes("completion") &&
            !value.data.remote_host &&
            !value.data.remote_model
            ? name
            : undefined;
        }),
      );
      models.push(...suitable.filter((name) => name !== undefined));
    }
    signal.throwIfAborted();
    return { state: "online", models };
  }
  async function pull(
    name: string,
    size: number,
    signal: AbortSignal,
    update: (ratio: number) => void,
  ) {
    const response = await send("/api/pull", signal, { model: name, stream: true });
    const volumes = new Map<string, { completed: number; total: number }>();
    let pending = "";
    let complete = false;
    const decoder = new TextDecoder();
    try {
      for await (const chunk of response) {
        pending += decoder.decode(chunk, { stream: true });
        const lines = pending.split("\n");
        pending = lines.pop() ?? "";
        if (pending.length > 65536) throw new Error("memory_ollama_pull_line_too_large");
        for (const line of lines) {
          if (!line.trim()) continue;
          if (line.length > 65536) throw new Error("memory_ollama_pull_line_too_large");
          const value = progressSchema.parse(JSON.parse(line));
          if (value.error) throw new Error("memory_ollama_pull_error");
          if (value.status === "success") complete = true;
          if (value.digest && value.total && value.completed !== undefined) {
            if (!volumes.has(value.digest) && volumes.size >= 64)
              throw new Error("memory_ollama_pull_error");
            volumes.set(value.digest, {
              completed: Math.min(value.completed, value.total),
              total: value.total,
            });
            let downloaded = 0;
            let total = 0;
            for (const part of volumes.values()) {
              downloaded += part.completed;
              total += part.total;
            }
            update(Math.min(99, Math.floor((downloaded * 100) / Math.max(size, total))));
          }
        }
      }
      if (!complete) throw new Error("memory_ollama_pull_incomplete");
      update(100);
    } finally {
      response.destroy();
    }
  }
  return { inventory, pull };
}
