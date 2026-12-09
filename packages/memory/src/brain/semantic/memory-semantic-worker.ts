import { parentPort } from "node:worker_threads";
import { loadEmbeddingModel } from "./embedding-model.ts";
import { cosine } from "./graph-compute.ts";
import { SemanticError, semanticFailure } from "./model-file.ts";
import { ollamaEmbed } from "./ollama-embedding.ts";
import type { VectorStore } from "./vector-store.ts";
import { MemoryWorkerDatabase, transientDatabaseLock } from "./worker-database.ts";
import type { WorkRequest, WorkResponse } from "./worker-protocol.ts";

const port = parentPort;
if (!port) throw new Error("memory_worker_requires_port");
let embedBuiltin: ((text: string) => Float32Array) | undefined;
let database: MemoryWorkerDatabase | undefined;
let closed = false;

function notebook(path: string) {
  if (closed || (database && database.path !== path)) throw new SemanticError("index");
  database ??= new MemoryWorkerDatabase(path);
  return database;
}

function embed(settings: ReturnType<VectorStore["read"]>, texts: string[], signal: AbortSignal) {
  if (settings.source === "ollama" && settings.model && settings.key)
    return ollamaEmbed(settings.model, settings.key, texts, signal);
  if (settings.source === "builtin" && embedBuiltin) return texts.map(embedBuiltin);
  return [];
}

async function work({ serial, kind, input }: WorkRequest): Promise<WorkResponse> {
  try {
    if (kind === "close") {
      closed = true;
      database?.close();
      database = undefined;
      return { serial, result: true };
    }
    if (kind === "load") {
      embedBuiltin = await loadEmbeddingModel(input.archive, AbortSignal.timeout(20_000));
      return { serial, result: true };
    }
    const current = notebook(input.database);
    if (kind === "refreshGraph") return { serial, result: current.refreshGraph(input.semantic) };
    const { vectors } = current;
    const settings = vectors.read();
    if (!settings.enabled || !settings.key) return { serial, result: kind === "rank" ? [] : false };
    if (kind === "index") {
      const pending = vectors.pending(24);
      if (!pending.length) return { serial, result: false };
      const computed = await embed(
        settings,
        pending.map((note) => note.text),
        AbortSignal.timeout(20_000),
      );
      if (!closed && computed.length === pending.length)
        vectors.commit(settings.key, pending, computed);
      return { serial, result: !!computed.length };
    }
    const [needle] = await embed(settings, [input.query], AbortSignal.timeout(200));
    const after = closed ? undefined : vectors.read();
    return {
      serial,
      result:
        needle && after?.enabled && after.key === settings.key
          ? vectors
              .vectors(input.owners, settings.key)
              .map(({ vector, ...note }) => ({ ...note, score: cosine(needle, vector) }))
              .filter(({ score }) => score >= 0.22)
              .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
              .slice(0, 6)
          : [],
    };
  } catch (error) {
    if (transientDatabaseLock(error)) {
      if (kind === "index" || kind === "refreshGraph") return { serial, result: false };
      if (kind === "rank") return { serial, result: [] };
    }
    return { serial, error: semanticFailure(error) };
  }
}
port.on("message", (request: WorkRequest) => {
  void work(request).then((response) => port.postMessage(response));
});
