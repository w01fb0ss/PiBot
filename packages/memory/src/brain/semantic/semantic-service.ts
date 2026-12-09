import { rm } from "node:fs/promises";
import { join } from "node:path";
import type { CapabilityContext } from "@pibot/brain/kit";
import {
  type KernelMethodParams,
  type MemoryOwner,
  type MemorySemanticStatus,
  RpcError,
} from "@pibot/protocol-base";
import { AuditRepo, BotsRepo } from "@pibot/storage";
import {
  builtinModelKey,
  ensureModel,
  installedModel,
  SemanticError,
  type SemanticFailure,
  semanticFailure,
} from "./model-file.ts";
import { detectEmbedding, type OllamaEmbedding } from "./ollama-embedding.ts";
import { VectorStore } from "./vector-store.ts";
import { MemoryWorker } from "./worker-client.ts";

type Configure = KernelMethodParams["memory.semantic.configure"];
const same = (a: { key?: string }, b: { key?: string }) => a.key === b.key;

export class SemanticMemory {
  readonly vectors: VectorStore;
  private readonly database: string | null;
  private readonly worker = new MemoryWorker();
  private readonly archive: string;
  private readonly lifetime = new AbortController();
  private readonly audit: AuditRepo;
  private timer?: ReturnType<typeof setTimeout>;
  private current?: Promise<unknown>;
  private dispatch?: Promise<MemorySemanticStatus>;
  private configureAbort?: AbortController;
  private loaded = false;
  private downloading = false;
  private problem?: SemanticFailure;
  private candidate?: OllamaEmbedding;
  private probeAt = 0;
  private lastWarn?: SemanticFailure;
  private configuration = 0;

  constructor(
    private readonly ctx: CapabilityContext,
    private readonly localFile?: string,
  ) {
    this.database = ctx.db.location("main");
    this.archive = join(ctx.dataDir, "memory-models", `${builtinModelKey}.zip`);
    this.vectors = new VectorStore(ctx.db);
    this.audit = new AuditRepo(ctx.db, ctx.redactor);
  }

  register() {
    this.ctx.rpc.handle(
      "memory.semantic.status",
      async (params: KernelMethodParams["memory.semantic.status"], { signal, origin }) => {
        this.assertOwner(origin?.origin);
        this.vectors.offer(false);
        if (params.detect && Date.now() - this.probeAt > 15_000) {
          this.probeAt = Date.now();
          this.candidate = await detectEmbedding(signal);
        }
        return this.status();
      },
    );
    this.ctx.rpc.handle("memory.semantic.configure", async (params: Configure, { origin }) => {
      this.assertOwner(origin?.origin);
      return this.configure(params);
    });
  }

  private assertOwner(origin?: string) {
    if (origin !== "desktop") throw new RpcError(-32602, "memory_unavailable");
  }

  canIndex() {
    const preferences = this.vectors.read();
    return !this.problem && preferences.enabled && !!preferences.key;
  }

  offerAfterMiss() {
    try {
      this.vectors.offer(true);
    } catch (error) {
      // An optional invitation may not fail a successful read or keyword fallback.
      this.fail(error);
    }
  }

  private status(): MemorySemanticStatus {
    const settings = this.vectors.read();
    const counts = this.vectors.counts();
    return {
      enabled: settings.enabled,
      source: settings.source,
      offered: !settings.enabled && settings.prompt === "offered",
      phase: this.downloading
        ? "download"
        : !settings.enabled
          ? "off"
          : this.problem
            ? "error"
            : counts.pending ||
                (settings.source === "builtin" && !(this.loaded && this.worker.running))
              ? "indexing"
              : "ready",
      ...(this.problem && settings.enabled && { problem: this.problem }),
      ...(this.candidate && { ollama: this.candidate.name }),
      ...counts,
    };
  }

  private configure(params: Configure): MemorySemanticStatus {
    if (params.action === "disable" || params.action === "dismiss") {
      this.vectors.decide(params.action === "disable" ? false : undefined);
      if (params.action === "disable") {
        this.configuration++;
        this.configureAbort?.abort();
        this.loaded = false;
        void this.worker.stop().catch(() => this.fail(new SemanticError("index")));
      }
      return this.status();
    }
    if (this.dispatch) return this.status();
    if ((params.action === "retry" || params.action === "rebuild") && !this.vectors.read().enabled)
      throw new RpcError(-32602, "memory_model_consent_required");
    this.configuration++;
    const controller = new AbortController();
    this.configureAbort = controller;
    const signal = AbortSignal.any([
      this.lifetime.signal,
      controller.signal,
      AbortSignal.timeout(180_000),
    ]);
    const source = params.action === "enable" ? params.source : this.vectors.read().source;
    if (source === "builtin" && (params.action === "enable" || params.action === "retry"))
      this.downloading = true;
    this.dispatch = this.apply(params, source, signal)
      .catch((error) => {
        if (!controller.signal.aborted && !this.lifetime.signal.aborted) this.fail(error);
        return this.status();
      })
      .finally(() => {
        this.dispatch = undefined;
        this.configureAbort = undefined;
        this.downloading = false;
        this.schedule(0);
      });
    return this.status();
  }

  private async apply(params: Configure, source: "builtin" | "ollama", signal: AbortSignal) {
    this.problem = undefined;
    const previous = this.vectors.read();
    if (params.action === "rebuild") this.vectors.reset();
    if (source === "ollama") {
      if (params.action === "enable") this.vectors.decide(true, source);
      this.candidate = await detectEmbedding(signal);
      if (!this.candidate) throw new SemanticError("ollama_unavailable");
      this.vectors.decide(true, source, this.candidate.name, this.candidate.key);
      return this.status();
    }
    this.vectors.decide(true, "builtin", undefined, builtinModelKey);
    if (params.action !== "rebuild") {
      this.audit.append({
        botId: new BotsRepo(this.ctx.db).getMain()?.id ?? "",
        kind: "memory.changed",
        summary: "Local semantic memory model authorized",
        detail: { actor: "user", reasonCode: "memory_model_download" },
      });
      if (params.action === "retry" && previous.source === "builtin" && !this.loaded)
        await rm(this.archive, { force: true });
      await ensureModel(this.archive, this.ctx.fetch, this.localFile, signal);
    }
    this.downloading = false;
    await this.load(signal);
    if (params.action !== "rebuild")
      this.audit.append({
        botId: new BotsRepo(this.ctx.db).getMain()?.id ?? "",
        kind: "memory.changed",
        summary: "Local semantic memory model verified",
        detail: { actor: "user", reasonCode: "memory_model_verified" },
      });
    return this.status();
  }

  async rank(owners: readonly MemoryOwner[], query: string, signal: AbortSignal) {
    const settings = this.vectors.read();
    if (!settings.enabled || this.problem || !settings.key || !query.trim() || !owners.length)
      return [];
    if (!this.database || (settings.source === "builtin" && !(this.loaded && this.worker.running)))
      return [];
    const version = this.configuration;
    const deadline = AbortSignal.any([signal, this.lifetime.signal, AbortSignal.timeout(240)]);
    try {
      const results = await this.worker.work(
        "rank",
        { database: this.database, owners, query },
        deadline,
      );
      const current = this.vectors.read();
      return version === this.configuration && current.enabled && same(current, settings)
        ? results
        : [];
    } catch (error) {
      // Prompt deadlines always retain keyword recall. Background indexing reports provider errors.
      signal.throwIfAborted();
      if (!deadline.aborted && version === this.configuration) this.fail(error);
      return [];
    }
  }

  private async load(signal: AbortSignal) {
    if (this.loaded && this.worker.running) return;
    const version = this.configuration;
    if (!(await installedModel(this.archive))) throw new SemanticError("download");
    const loaded = await this.worker.work("load", { archive: this.archive }, signal);
    if (version === this.configuration) this.loaded = loaded;
  }

  private async index() {
    if (this.dispatch || this.problem) return false;
    const settings = this.vectors.read();
    if (!settings.enabled || !settings.key) return false;
    if (!this.database) throw new SemanticError("unsupported");
    const signal = AbortSignal.any([this.lifetime.signal, AbortSignal.timeout(25_000)]);
    if (settings.source === "builtin") await this.load(signal);
    return this.worker.work("index", { database: this.database }, signal);
  }

  private fail(error: unknown) {
    this.problem = semanticFailure(error);
    if (this.problem === "index" || this.problem === "checksum") this.loaded = false;
    if (this.lastWarn !== this.problem) {
      this.lastWarn = this.problem;
      this.ctx.logger.warn(JSON.stringify({ module: "memory", reasonCode: this.problem }));
    }
  }

  private schedule(delay: number) {
    if (this.lifetime.signal.aborted || this.timer || this.current) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      let more = false;
      const version = this.configuration;
      this.current = this.index()
        .then((result) => {
          more = result;
        })
        .catch((error) => {
          if (!this.lifetime.signal.aborted && version === this.configuration) this.fail(error);
        })
        .finally(() => {
          this.current = undefined;
          this.schedule(more ? 10 : 2_000);
        });
    }, delay);
    this.timer.unref();
  }

  start() {
    this.schedule(50);
  }

  async stop() {
    this.lifetime.abort();
    clearTimeout(this.timer);
    await Promise.allSettled([this.current, this.dispatch]);
    await this.worker.stop();
  }
}
