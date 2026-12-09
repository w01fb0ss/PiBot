import type { DatabaseSync } from "node:sqlite";
import { CanonicalTimeSchema } from "@pibot/protocol-base";

/**
 * Brain standby facts the kernel owns: change revision, live runs or tool calls, the earliest
 * approval expiry. Metadata only: no instructions, messages, credentials or new persistent state.
 * Scheduled work of a capability (routines) is reported by that capability.
 */
export class BrainWakeRepo {
  constructor(private readonly db: DatabaseSync) {}
  revision() {
    return Number(this.db.prepare("SELECT total_changes() AS n").get()?.n);
  }
  hasWork() {
    return [
      "SELECT 1 FROM runs WHERE status IN ('queued','running','waiting') LIMIT 1",
      // The standby check runs every 30 s while the window is closed. `status='running'` alone
      // scanned every tool record when none was running: 230-290 ms warm and 2.8-3.7 s cold on a
      // 53k-record database. The IN term matches the partial index `tool_calls_open`,
      // which SQLite only uses when the query repeats its predicate; the read is then under 1 ms.
      "SELECT 1 FROM tool_calls WHERE status IN ('pending','running') AND status='running' LIMIT 1",
    ].some((sql) => !!this.db.prepare(sql).get());
  }
  firstApproval() {
    const row = this.db
      .prepare("SELECT MIN(expires_at) AS at FROM approvals WHERE status='pending'")
      .get();
    return row?.at == null ? null : CanonicalTimeSchema.parse(row.at);
  }
}
