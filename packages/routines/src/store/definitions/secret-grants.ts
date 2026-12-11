import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { IdSchema, type RoutineSecretGrant, RoutineSecretGrantSchema } from "@pibot/protocol";
import { transaction } from "@pibot/storage";

const columns =
  "id,routine_id AS routineId,name,revision,created_at AS createdAt,revoked_at AS revokedAt";
// Token names are unique per routine, so this only bounds a damaged or hostile database.
const MAX_ACTIVE = 200;

/** Access tokens a routine may keep using, by name and value revision (never the value). */
export class RoutineSecretGrantsRepo {
  constructor(private readonly db: DatabaseSync) {}
  get(id: string): RoutineSecretGrant | undefined {
    const row = this.db
      .prepare(`SELECT ${columns} FROM routine_secret_grants WHERE id=?`)
      .get(IdSchema.parse(id));
    return row ? RoutineSecretGrantSchema.parse(row) : undefined;
  }
  /** Active grants of one routine, newest first. */
  active(routineId: string): RoutineSecretGrant[] {
    return this.db
      .prepare(
        `SELECT ${columns} FROM routine_secret_grants WHERE routine_id=? AND revoked_at IS NULL ORDER BY created_at DESC,id DESC LIMIT ?`,
      )
      .all(IdSchema.parse(routineId), MAX_ACTIVE)
      .map((row) => RoutineSecretGrantSchema.parse(row));
  }
  /**
   * Saves one token for this routine. An earlier grant of the same name (another revision of the
   * value) is revoked in the same transaction; the same name and revision returns the existing one.
   */
  save(
    routineId: string,
    use: { name: string; revision: number },
  ): { grant: RoutineSecretGrant; created: boolean; replaced?: RoutineSecretGrant } {
    const parsed = RoutineSecretGrantSchema.pick({ routineId: true, name: true, revision: true })
      .extend({ revision: RoutineSecretGrantSchema.shape.revision.positive() })
      .parse({ routineId, name: use.name, revision: use.revision });
    return transaction(this.db, () => {
      if (
        !this.db
          .prepare("SELECT 1 FROM routines WHERE id=? AND deleted_at IS NULL")
          .get(parsed.routineId)
      )
        throw new TypeError("Unknown routine");
      const existing = this.db
        .prepare(
          `SELECT ${columns} FROM routine_secret_grants WHERE routine_id=? AND name=? AND revoked_at IS NULL`,
        )
        .get(parsed.routineId, parsed.name);
      const previous = existing ? RoutineSecretGrantSchema.parse(existing) : undefined;
      if (previous?.revision === parsed.revision) return { grant: previous, created: false };
      if (previous) this.revoke(previous.id);
      const count = this.db
        .prepare(
          "SELECT COUNT(*) AS n FROM routine_secret_grants WHERE routine_id=? AND revoked_at IS NULL",
        )
        .get(parsed.routineId);
      if (Number(count?.n ?? 0) >= MAX_ACTIVE) throw new TypeError("Too many access token grants");
      const id = randomUUID();
      this.db
        .prepare(
          "INSERT INTO routine_secret_grants(id,routine_id,name,revision,created_at) VALUES (?,?,?,?,?)",
        )
        .run(id, parsed.routineId, parsed.name, parsed.revision, new Date().toISOString());
      const grant = this.get(id);
      if (!grant) throw new TypeError("Missing persisted record");
      return previous ? { grant, created: true, replaced: previous } : { grant, created: true };
    });
  }
  revoke(id: string): boolean {
    return (
      this.db
        .prepare("UPDATE routine_secret_grants SET revoked_at=? WHERE id=? AND revoked_at IS NULL")
        .run(new Date().toISOString(), IdSchema.parse(id)).changes > 0
    );
  }
}
