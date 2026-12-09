import { request } from "node:http";
import { z } from "zod";
import { SemanticError } from "./model-file.ts";
import { normalizeVector } from "./vector-normalize.ts";

const localModel = /^[\w.-]+(?:\/[\w.-]+)?(?::[\w.-]+)?$/u;
const tags = z.object({
  models: z
    .array(
      z.object({
        name: z.string().min(1).max(120).regex(localModel),
        digest: z.string().regex(/^(sha256:)?[a-f0-9]{64}$/),
      }),
    )
    .max(1000),
});
const show = z.object({
  capabilities: z.array(z.string()),
  remote_host: z.string().optional(),
  remote_model: z.string().optional(),
});
const vectors = z.object({
  embeddings: z.array(z.array(z.number().finite()).min(1).max(4096)).max(32),
});

function json(
  path: "/api/tags" | "/api/show" | "/api/embed",
  signal: AbortSignal,
  payload?: object,
) {
  const body = payload && JSON.stringify(payload);
  return new Promise<unknown>((resolve, reject) => {
    const req = request(
      {
        host: "127.0.0.1",
        port: 11434,
        path,
        signal,
        method: body ? "POST" : "GET",
        agent: false,
        ...(body
          ? {
              headers: {
                "Content-Type": "application/json",
                "Content-Length": Buffer.byteLength(body),
              },
            }
          : {}),
      },
      async (response) => {
        try {
          if (response.statusCode !== 200) throw new SemanticError("ollama_unavailable");
          const chunks: Buffer[] = [];
          let bytes = 0;
          for await (const chunk of response) {
            bytes += (chunk as Buffer).length;
            if (bytes > 3 * 1024 * 1024) throw new SemanticError("ollama_unavailable");
            chunks.push(chunk as Buffer);
          }
          resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
        } catch (error) {
          response.destroy();
          reject(error);
        }
      },
    );
    req.once("error", reject);
    req.end(body);
  });
}

export interface OllamaEmbedding {
  name: string;
  key: string;
}

async function localEmbedding(signal: AbortSignal, preferred?: string) {
  const installed = tags.parse(await json("/api/tags", signal));
  const candidates = installed.models.filter(
    ({ name }) => !/cloud|remote/i.test(name) && (!preferred || name === preferred),
  );
  for (const { name, digest } of candidates.slice(0, 40)) {
    const details = show.safeParse(await json("/api/show", signal, { model: name }));
    if (
      details.success &&
      details.data.capabilities.includes("embedding") &&
      !details.data.remote_host &&
      !details.data.remote_model
    )
      return { name, key: `ollama:${digest}` };
  }
  return undefined;
}

export async function detectEmbedding(signal: AbortSignal, preferred?: string) {
  try {
    return await localEmbedding(AbortSignal.any([signal, AbortSignal.timeout(1200)]), preferred);
  } catch {
    // Missing loopback server, incompatible versions and cloud mode all fail closed.
    signal.throwIfAborted();
    return undefined;
  }
}

export async function ollamaEmbed(
  model: string,
  key: string,
  texts: string[],
  signal: AbortSignal,
) {
  try {
    const local = await localEmbedding(signal, model);
    if (!local || local.key !== key) throw new SemanticError("ollama_unavailable");
    const result = vectors.parse(
      await json("/api/embed", signal, {
        model,
        input: texts.map((text) => text.slice(0, 8_000)),
        truncate: true,
      }),
    );
    if (result.embeddings.length !== texts.length) throw new SemanticError("ollama_unavailable");
    return result.embeddings.map(normalizeVector);
  } catch {
    // Loopback failures keep the existing keyword recall path usable.
    signal.throwIfAborted();
    throw new SemanticError("ollama_unavailable");
  }
}
