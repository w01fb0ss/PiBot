import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";

const eventSchema = z.object({
  seq: z.number(),
  groupId: z.string(),
  cycleId: z.string(),
  kind: z.enum(["completion", "request", "reply", "decision", "acceptance"]),
  factId: z.string(),
  runId: z.string().nullable(),
  launch: z.string().nullable(),
});

export type GroupEvent = z.infer<typeof eventSchema>;
const columns =
  "seq,group_id AS groupId,cycle_id AS cycleId,kind,fact_id AS factId,run_id AS runId,launch_json AS launch";

export class GroupEventsRepo {
  constructor(private readonly db: DatabaseSync) {}

  record(groupId: string, cycleId: string, kind: GroupEvent["kind"], factId: string) {
    this.db
      .prepare("INSERT OR IGNORE INTO group_events(group_id,cycle_id,kind,fact_id) VALUES(?,?,?,?)")
      .run(groupId, cycleId, kind, factId);
  }

  get(kind: GroupEvent["kind"], factId: string) {
    const row = this.db
      .prepare(`SELECT ${columns} FROM group_events WHERE kind=? AND fact_id=?`)
      .get(kind, factId);
    return row ? eventSchema.parse(row) : undefined;
  }

  forRun(runId: string) {
    const row = this.db.prepare(`SELECT ${columns} FROM group_events WHERE run_id=?`).get(runId);
    return row ? eventSchema.parse(row) : undefined;
  }

  page(after: number) {
    return this.db
      .prepare(
        `SELECT ${columns} FROM group_events WHERE seq>? AND attention IS NULL ORDER BY seq LIMIT 50`,
      )
      .all(after)
      .map((row) => eventSchema.parse(row));
  }

  interruptedBefore(event: GroupEvent) {
    return !!this.db
      .prepare(`SELECT 1 FROM group_events
      WHERE group_id=? AND cycle_id=? AND seq<? AND attention='interrupted' LIMIT 1`)
      .get(event.groupId, event.cycleId, event.seq);
  }

  link(seq: number, runId: string, launch: string) {
    return (
      this.db
        .prepare("UPDATE group_events SET run_id=?,launch_json=? WHERE seq=? AND run_id IS NULL")
        .run(runId, launch, seq).changes === 1
    );
  }

  remove(seq: number) {
    this.db.prepare("DELETE FROM group_events WHERE seq=?").run(seq);
  }
}
