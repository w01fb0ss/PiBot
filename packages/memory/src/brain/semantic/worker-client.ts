import { existsSync } from "node:fs";
import { Worker } from "node:worker_threads";
import { SemanticError } from "./model-file.ts";
import type { Work, WorkResponse } from "./worker-protocol.ts";

interface Pending {
  settle(response: WorkResponse): void;
  fail(error: unknown): void;
}

export class MemoryWorker {
  private serial = 0;
  private worker?: Worker;
  private pending = new Map<number, Pending>();
  private closing?: Promise<void>;

  get running() {
    return !!this.worker && !this.closing;
  }

  work<K extends keyof Work>(
    kind: K,
    input: Work[K]["input"],
    signal: AbortSignal,
  ): Promise<Work[K]["output"]> {
    signal.throwIfAborted();
    if (this.closing) return this.closing.then(() => this.work(kind, input, signal));
    if (this.pending.size >= 12) return Promise.reject(new SemanticError("index"));
    return this.request(this.worker ?? this.start(), kind, input, signal);
  }

  private request<K extends keyof Work>(
    worker: Worker,
    kind: K,
    input: Work[K]["input"],
    signal: AbortSignal,
  ): Promise<Work[K]["output"]> {
    const serial = ++this.serial;
    return new Promise((resolve, reject) => {
      const cleanup = () => {
        signal.removeEventListener("abort", cancel);
        this.pending.delete(serial);
      };
      const cancel = () => {
        cleanup();
        reject(signal.reason);
      };
      this.pending.set(serial, {
        settle: (message) => {
          cleanup();
          if ("error" in message) reject(new SemanticError(message.error));
          else resolve(message.result as Work[K]["output"]);
        },
        fail: (error) => {
          cleanup();
          reject(error);
        },
      });
      signal.addEventListener("abort", cancel, { once: true });
      try {
        worker.postMessage({ serial, kind, input });
      } catch (error) {
        this.pending.get(serial)?.fail(error);
      }
      if (signal.aborted) cancel();
    });
  }

  private start() {
    const bundled = new URL("./memory-semantic-worker.js", import.meta.url);
    const source = new URL("./memory-semantic-worker.ts", import.meta.url);
    const worker = new Worker(existsSync(bundled) ? bundled : source, {
      stdout: true,
      stderr: true,
      resourceLimits: { maxOldGenerationSizeMb: 256, maxYoungGenerationSizeMb: 32 },
    });
    worker.stdout?.resume();
    worker.stderr?.resume();
    worker.on("message", (message: WorkResponse) => {
      this.pending.get(message.serial)?.settle(message);
    });
    const died = () => {
      if (this.worker !== worker) return;
      this.worker = undefined;
      for (const waiter of this.pending.values()) waiter.fail(new SemanticError("index"));
    };
    worker.once("error", died);
    worker.once("exit", died);
    this.worker = worker;
    return worker;
  }

  stop() {
    this.closing ??= this.shutdown().finally(() => {
      this.closing = undefined;
    });
    return this.closing;
  }

  private async shutdown() {
    const old = this.worker;
    if (old) {
      try {
        await this.request(old, "close", {}, AbortSignal.timeout(500));
      } catch {
        // A crashed or overloaded Worker still releases its connection when terminated.
      }
    }
    this.worker = undefined;
    for (const waiter of this.pending.values()) waiter.fail(new SemanticError("index"));
    if (old) await old.terminate();
  }
}
