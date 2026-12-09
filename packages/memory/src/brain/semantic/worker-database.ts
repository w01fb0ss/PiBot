import { DatabaseSync } from "node:sqlite";
import { readTransaction } from "@pibot/storage/transactions";
import { computeGraph } from "./graph-compute.ts";
import { GraphStore } from "./graph-store.ts";
import { SemanticError } from "./model-file.ts";
import { VectorStore } from "./vector-store.ts";

export class MemoryWorkerDatabase {
  private readonly db: DatabaseSync;
  readonly vectors: VectorStore;
  private readonly graph: GraphStore;

  constructor(readonly path: string) {
    // The owner opened and migrated this file first. Opening sidecars manually in a Worker
    // would share the same PID and could release the owner's POSIX locks.
    this.db = new DatabaseSync(path, { allowExtension: false });
    try {
      const mode = this.db.prepare("PRAGMA journal_mode").get();
      if (mode?.journal_mode !== "wal") throw new SemanticError("index");
      this.db.exec("PRAGMA foreign_keys=ON; PRAGMA busy_timeout=25;");
    } catch (error) {
      this.db.close();
      throw error;
    }
    this.vectors = new VectorStore(this.db);
    this.graph = new GraphStore(this.db);
  }

  refreshGraph(semantic: boolean) {
    const snapshot = readTransaction(this.db, () => {
      const settings = this.vectors.read();
      const model = semantic && settings.enabled ? settings.key : undefined;
      const dirty = this.graph.next(!!model);
      return (
        dirty && {
          dirty,
          facts: this.graph.facts(dirty, model),
          together: this.graph.together(dirty),
        }
      );
    });
    if (!snapshot) return false;
    this.graph.replace(snapshot.dirty, computeGraph(snapshot.facts, snapshot.together));
    return true;
  }

  close() {
    this.db.close();
  }
}

export function transientDatabaseLock(error: unknown) {
  // Node wraps SQLite's extended errno. Keep only the primary code for busy/locked.
  const code = Number((error as { errcode?: unknown } | undefined)?.errcode) & 0xff;
  return code === 5 || code === 6;
}
