import type { CapabilityContext } from "@pibot/brain/kit";
import { registerMemoryGraph } from "./graph-rpc.ts";
import type { SemanticMemory } from "./semantic-service.ts";
import { MemoryWorker } from "./worker-client.ts";

export class MemoryGraphIndex {
  private readonly database: string | null;
  private readonly worker = new MemoryWorker();
  private readonly lifetime = new AbortController();
  private timer?: ReturnType<typeof setTimeout>;
  private current?: Promise<void>;
  private warned = false;

  constructor(
    private readonly ctx: CapabilityContext,
    private readonly semantic: SemanticMemory,
  ) {
    this.database = ctx.db.location("main");
  }

  start() {
    registerMemoryGraph(this.ctx.rpc.handle, this.ctx.db, this.ctx.redactor, () => {
      const setting = this.semantic.vectors.read();
      return setting.enabled && this.semantic.vectors.counts().indexed > 0;
    });
    this.schedule(50);
  }

  private schedule(delay: number) {
    if (this.lifetime.signal.aborted) return;
    this.timer = setTimeout(() => {
      this.current = this.refresh();
    }, delay);
    this.timer.unref();
  }

  private async refresh() {
    let more = false;
    try {
      if (!this.database || !this.ctx.db.prepare("SELECT 1 FROM memory_graph_dirty LIMIT 1").get())
        return;
      const signal = AbortSignal.any([this.lifetime.signal, AbortSignal.timeout(15_000)]);
      more = await this.worker.work(
        "refreshGraph",
        {
          database: this.database,
          semantic: this.semantic.canIndex(),
        },
        signal,
      );
      this.warned = false;
    } catch {
      if (!this.warned && !this.lifetime.signal.aborted) {
        this.warned = true;
        this.ctx.logger.warn(
          JSON.stringify({ module: "memory", reasonCode: "memory_graph_index" }),
        );
      }
    } finally {
      this.current = undefined;
      this.schedule(more ? 10 : 1_000);
    }
  }

  async stop() {
    this.lifetime.abort();
    clearTimeout(this.timer);
    await this.current;
    await this.worker.stop();
  }
}
