import { randomUUID } from "node:crypto";
import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import {
  type ActivityCountQuery,
  type AuditDetail,
  type AuditEntry,
  AuditEntrySchema,
  type AuditQuery,
  AuditQuerySchema,
  IdSchema,
  PageSchema,
  type RunOriginRecord,
  RunOriginSchema,
} from "@pibot/protocol-base";
import type { Redactor } from "@pibot/secrets";
import { auditCounts, auditGroupSql, auditKindSql } from "./audit-counts.ts";

export interface AuditWarningLogger {
  warn(message: string): void;
}

const MAX_LIST_BATCHES = 20;
const MAX_WARNED_ROWS = 1000;
const retentionMs = 90 * 24 * 60 * 60 * 1000;
const columns = `id, at, bot_id AS botId, ${auditKindSql} AS kind, summary, detail, run_id AS runId, CASE WHEN origin_channel IS NOT NULL THEN 'channel' ELSE origin END AS origin, origin_channel AS originChannel, origin_device_id AS originDeviceId, origin_label AS originLabel, origin_bot_id AS originBotId, origin_routine_id AS originRoutineId`;

/** Per-database ambient RPC origin callback; isolated per DatabaseSync and GC-collected with it. */
const originResolvers = new WeakMap<DatabaseSync, () => RunOriginRecord | undefined>();

export function configureAuditOrigin(
  db: DatabaseSync,
  resolver: () => RunOriginRecord | undefined,
): void {
  originResolvers.set(db, resolver);
}

export function currentAuditOrigin(db: DatabaseSync): RunOriginRecord | undefined {
  return originResolvers.get(db)?.();
}

function cleanOriginLabel(
  value: string | null | undefined,
  redactor: Pick<Redactor, "redact">,
): string | undefined {
  if (typeof value !== "string") return undefined;
  const safe = redactor
    .redact(value)
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
  if (!safe) return undefined;
  return safe.length <= 200 ? safe : `${safe.slice(0, 199).replace(/[\uD800-\uDBFF]$/u, "")}…`;
}

function deviceNameById(db: DatabaseSync, id: string): string | undefined {
  const row = db.prepare("SELECT name FROM remote_devices WHERE id=?").get(id);
  return typeof row?.name === "string" && row.name.trim() ? row.name : undefined;
}

function deviceNamesByIds(db: DatabaseSync, ids: readonly string[]): Map<string, string> {
  const unique = [...new Set(ids)].filter((id) => IdSchema.safeParse(id).success).slice(0, 200);
  if (!unique.length) return new Map();
  return new Map(
    db
      .prepare(
        `SELECT id, name FROM remote_devices WHERE id IN (${unique.map(() => "?").join(",")})`,
      )
      .all(...unique)
      .flatMap((row) =>
        typeof row.id === "string" && typeof row.name === "string" && row.name.trim()
          ? [[row.id, row.name] as const]
          : [],
      ),
  );
}

function runOriginById(db: DatabaseSync, runId: string): RunOriginRecord | undefined {
  const row = db
    .prepare(
      `SELECT CASE WHEN origin_channel IS NOT NULL THEN 'channel' ELSE origin END AS origin,
      origin_channel AS originChannel, origin_device_id AS originDeviceId, origin_label AS originLabel,
      origin_bot_id AS originBotId, origin_routine_id AS originRoutineId
      FROM runs WHERE id=?`,
    )
    .get(runId);
  const origin = RunOriginSchema.safeParse(row?.origin).data;
  if (!origin || !row) return undefined;
  return {
    origin,
    originChannel: typeof row.originChannel === "string" ? row.originChannel : null,
    originDeviceId: typeof row.originDeviceId === "string" ? row.originDeviceId : null,
    originLabel: typeof row.originLabel === "string" ? row.originLabel : null,
    originBotId: typeof row.originBotId === "string" ? row.originBotId : null,
    originRoutineId: typeof row.originRoutineId === "string" ? row.originRoutineId : null,
  };
}

function inferOriginFromDetail(
  kind: AuditEntry["kind"],
  detail: AuditDetail,
): RunOriginRecord | undefined {
  if (detail.actor === "phone" || (kind === "remote.request" && detail.deviceId)) {
    return {
      origin: "phone",
      originDeviceId: detail.deviceId ?? null,
      originLabel: detail.deviceName ?? null,
    };
  }
  if (kind.startsWith("acp.") || detail.source === "acp" || detail.answeredVia === "acp") {
    const client = detail.acpClient;
    const label = client
      ? client.version && client.version !== "unknown"
        ? `${client.name} ${client.version}`
        : client.name
      : undefined;
    return { origin: "editor_acp", originLabel: label ?? null };
  }
  if (
    detail.routineId ||
    detail.routineRunId ||
    detail.source === "routine" ||
    detail.source === "trial"
  ) {
    return { origin: "routine", originRoutineId: detail.routineId ?? null };
  }
  if (detail.actor === "system" || detail.actor === "automatic") {
    return { origin: "system" };
  }
  return undefined;
}

function resolveOrigin(
  db: DatabaseSync,
  input: { kind: AuditEntry["kind"]; detail: AuditDetail; runId?: string | null },
  ambient: RunOriginRecord | undefined,
): RunOriginRecord | undefined {
  const { detail } = input;
  if (detail.origin) {
    const deviceId =
      detail.originDeviceId ??
      (detail.origin === "phone" || detail.origin === "runner" ? detail.deviceId : undefined);
    return {
      origin: detail.origin,
      originChannel: detail.originChannel ?? null,
      originDeviceId: deviceId ?? null,
      originLabel: detail.originLabel ?? detail.originDeviceName ?? null,
      originBotId: detail.originBotId ?? null,
      originRoutineId: detail.originRoutineId ?? null,
    };
  }
  if (ambient && detail.actor !== "system" && detail.actor !== "automatic") return ambient;
  if (input.runId) {
    const fromRun = runOriginById(db, input.runId);
    if (fromRun) return fromRun;
  }
  return inferOriginFromDetail(input.kind, detail);
}

type EntryParseResult =
  | { ok: true; entry: AuditEntry }
  | {
      ok: false;
      reason: "invalid_json" | "detail_not_object" | "schema_mismatch";
      issues?: { path: string; code: string }[];
    };

function tryParseEntry(
  row: Record<string, unknown>,
  devices: Map<string, string>,
  redactor: Pick<Redactor, "redact">,
): EntryParseResult {
  const {
    origin,
    originChannel,
    originDeviceId,
    originLabel,
    originBotId,
    originRoutineId,
    detail: rawDetail,
    ...base
  } = row;
  let parsedDetail: unknown;
  try {
    parsedDetail = typeof rawDetail === "string" ? JSON.parse(rawDetail) : null;
  } catch {
    return { ok: false, reason: "invalid_json" };
  }
  if (parsedDetail === null || typeof parsedDetail !== "object" || Array.isArray(parsedDetail)) {
    return { ok: false, reason: "detail_not_object" };
  }
  const detail = parsedDetail as Record<string, unknown>;
  const parsedOrigin = RunOriginSchema.safeParse(origin).data;
  const deviceId = typeof originDeviceId === "string" ? originDeviceId : undefined;
  const label = cleanOriginLabel(
    typeof originLabel === "string" ? originLabel : undefined,
    redactor,
  );
  const liveDeviceName = deviceId ? cleanOriginLabel(devices.get(deviceId), redactor) : undefined;
  const deviceName =
    liveDeviceName ?? (parsedOrigin === "phone" || parsedOrigin === "runner" ? label : undefined);
  const parsed = AuditEntrySchema.safeParse({
    ...base,
    detail: {
      ...detail,
      ...(parsedOrigin && detail.origin === undefined ? { origin: parsedOrigin } : {}),
      ...(parsedOrigin === "channel" && typeof originChannel === "string" ? { originChannel } : {}),
      ...(deviceId && detail.originDeviceId === undefined ? { originDeviceId: deviceId } : {}),
      ...(deviceName && detail.originDeviceName === undefined
        ? { originDeviceName: deviceName }
        : {}),
      ...(label && detail.originLabel === undefined ? { originLabel: label } : {}),
      ...(typeof originBotId === "string" && detail.originBotId === undefined
        ? { originBotId }
        : {}),
      ...(typeof originRoutineId === "string" && detail.originRoutineId === undefined
        ? { originRoutineId }
        : {}),
    },
  });
  if (!parsed.success) {
    return {
      ok: false,
      reason: "schema_mismatch",
      issues: parsed.error.issues.slice(0, 5).map((issue) => ({
        path: issue.path.map(String).join(".").slice(0, 120),
        code: issue.code,
      })),
    };
  }
  return { ok: true, entry: parsed.data };
}

export class AuditRepo {
  /** Rows already reported: the page reads them again on every refresh. */
  private readonly warnedRows = new Set<string>();

  constructor(
    private readonly db: DatabaseSync,
    private readonly redactor: Pick<Redactor, "redact">,
    private readonly originResolver?: () => RunOriginRecord | undefined,
    private readonly logger?: AuditWarningLogger,
  ) {
    this.cleanup();
  }

  append(input: Omit<AuditEntry, "id" | "at" | "runId"> & { runId?: string | null }): AuditEntry {
    const resolved = resolveOrigin(
      this.db,
      input,
      this.originResolver?.() ?? originResolvers.get(this.db)?.(),
    );
    const deviceId = resolved?.originDeviceId ?? undefined;
    const lookedUpDevice = deviceId ? deviceNameById(this.db, deviceId) : undefined;
    const rawLabel = resolved?.originLabel ?? lookedUpDevice;
    const label = cleanOriginLabel(rawLabel, this.redactor);
    const deviceName = cleanOriginLabel(
      input.detail.originDeviceName ?? (deviceId ? (lookedUpDevice ?? rawLabel) : undefined),
      this.redactor,
    );
    const mergedDetail: AuditDetail = {
      ...input.detail,
      ...(resolved?.origin ? { origin: resolved.origin } : {}),
      ...(resolved?.origin === "channel" && resolved.originChannel
        ? { originChannel: resolved.originChannel }
        : {}),
      ...(deviceId ? { originDeviceId: deviceId } : {}),
      ...(deviceName ? { originDeviceName: deviceName } : {}),
      ...(label ? { originLabel: label } : {}),
      ...(resolved?.originBotId ? { originBotId: resolved.originBotId } : {}),
      ...(resolved?.originRoutineId ? { originRoutineId: resolved.originRoutineId } : {}),
    };
    const entry = AuditEntrySchema.parse({
      ...input,
      detail: mergedDetail,
      id: randomUUID(),
      at: new Date().toISOString(),
      runId: input.runId ?? null,
    });
    entry.summary = this.redactor.redact(entry.summary);
    // Redact JSON string leaves instead of serialized JSON, so escaping cannot break masking or JSON syntax.
    entry.detail = AuditEntrySchema.shape.detail.parse(redactJson(entry.detail, this.redactor));
    // Keep origin fields in dedicated nullable columns rather than the detail JSON blob, so an
    // older build opening the same database still validates audit_log.detail cleanly.
    const {
      origin: colOrigin,
      originChannel: colChannel,
      originDeviceId: colDeviceId,
      originDeviceName: colDeviceName,
      originLabel: colLabel,
      originBotId: colBotId,
      originRoutineId: colRoutineId,
      ...persistedDetail
    } = entry.detail;
    this.db
      .prepare(
        `INSERT INTO audit_log(id, at, bot_id, kind, summary, detail, run_id, origin, origin_device_id, origin_label, origin_bot_id, origin_routine_id, origin_channel) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        entry.id,
        entry.at,
        entry.botId,
        entry.kind,
        entry.summary,
        JSON.stringify(persistedDetail),
        entry.runId,
        colOrigin === "channel" ? "webhook" : (colOrigin ?? null),
        colOrigin === "channel" ? null : (colDeviceId ?? null),
        colLabel ?? colDeviceName ?? null,
        colOrigin === "channel" ? null : (colBotId ?? null),
        colOrigin === "channel" ? null : (colRoutineId ?? null),
        colOrigin === "channel" ? (colChannel ?? "unknown") : null,
      );
    return entry;
  }

  list(query: AuditQuery = {}): AuditEntry[] {
    const { botId, groupId, kind, ...page } = AuditQuerySchema.parse(query);
    const { before, limit = 50 } = PageSchema.parse(page);
    const filters: [string, string][] = [];
    if (botId !== undefined) filters.push(["bot_id", botId]);
    if (kind !== undefined) {
      // Preserve the kind index for ordinary records; only checkpoints need legacy projection.
      if (kind !== "file.checkpoint") filters.push(["kind", kind]);
      if (kind === "file.checkpoint" || kind === "exec.finished")
        filters.push([auditKindSql, kind]);
    }
    if (groupId !== undefined) filters.push([auditGroupSql, groupId]);
    const basePredicates = filters.map(([column]) => `${column} IS ?`);
    const baseValues: SQLInputValue[] = filters.map(([, value]) => value);
    let cursor: { at: string; id: string | null } | undefined;
    if (before !== undefined) {
      const anchor = this.db.prepare("SELECT at, id FROM audit_log WHERE id = ?").get(before);
      if (!anchor || typeof anchor.at !== "string" || typeof anchor.id !== "string") return [];
      const matching = this.db
        .prepare(
          `SELECT id FROM audit_log WHERE id = ?${
            basePredicates.length ? ` AND ${basePredicates.join(" AND ")}` : ""
          }`,
        )
        .get(before, ...baseValues);
      if (!matching) return [];
      cursor = { at: anchor.at, id: anchor.id };
    }
    const entries: AuditEntry[] = [];
    // Parse rows individually and top up across skipped invalid rows so one malformed row never
    // breaks the activity view or short-circuits caller pagination (which treats < limit as done).
    // Bounded, so a log full of unreadable rows cannot hold up the page.
    for (let batch = 0; batch < MAX_LIST_BATCHES && entries.length < limit; batch++) {
      const predicates = [...basePredicates];
      const values: SQLInputValue[] = [...baseValues];
      if (cursor !== undefined) {
        if (cursor.id === null) {
          predicates.push("at < ?");
          values.push(cursor.at);
        } else {
          predicates.push("(at < ? OR (at = ? AND id < ?))");
          values.push(cursor.at, cursor.at, cursor.id);
        }
      }
      const rows = this.db
        .prepare(
          `SELECT ${columns} FROM audit_log${
            predicates.length ? ` WHERE ${predicates.join(" AND ")}` : ""
          } ORDER BY at DESC, id DESC LIMIT ?`,
        )
        .all(...values, limit) as Record<string, unknown>[];
      if (!rows.length) break;
      const devices = deviceNamesByIds(
        this.db,
        rows.flatMap((row) => (typeof row.originDeviceId === "string" ? [row.originDeviceId] : [])),
      );
      for (const row of rows) {
        const parsed = tryParseEntry(row, devices, this.redactor);
        if (parsed.ok) {
          entries.push(parsed.entry);
          if (entries.length >= limit) return entries;
        } else {
          this.warnInvalidRow(row, parsed);
        }
      }
      if (rows.length < limit) break;
      const last = rows[rows.length - 1];
      if (!last || typeof last.at !== "string") break;
      const next: { at: string; id: string | null } = {
        at: last.at,
        id: typeof last.id === "string" ? last.id : null,
      };
      if (cursor && next.at === cursor.at && next.id === cursor.id) break;
      cursor = next;
    }
    return entries;
  }

  private warnInvalidRow(
    row: Record<string, unknown>,
    failure: Extract<EntryParseResult, { ok: false }>,
  ) {
    if (!this.logger) return;
    const id = typeof row.id === "string" ? row.id.slice(0, 64) : undefined;
    if (id !== undefined) {
      if (this.warnedRows.has(id) || this.warnedRows.size >= MAX_WARNED_ROWS) return;
      this.warnedRows.add(id);
    }
    const at = typeof row.at === "string" ? row.at.slice(0, 64) : undefined;
    this.logger.warn(
      this.redactor.redact(
        JSON.stringify({
          module: "audit",
          event: "audit_row_invalid",
          ...(id !== undefined ? { id } : {}),
          ...(at !== undefined ? { at } : {}),
          reason: failure.reason,
          ...(failure.issues?.length ? { issues: failure.issues } : {}),
        }),
      ),
    );
  }

  counts(query: ActivityCountQuery) {
    return auditCounts(
      this.db,
      query,
      this.logger ? (message) => this.logger?.warn(this.redactor.redact(message)) : undefined,
    );
  }

  hasRunReason(runId: string, kind: AuditEntry["kind"], reasonCode: string): boolean {
    return !!this.db
      .prepare(
        "SELECT 1 FROM audit_log WHERE run_id=? AND kind=? AND json_extract(detail,'$.reasonCode')=? LIMIT 1",
      )
      .get(runId, kind, reasonCode);
  }

  cleanup(now = new Date()): number {
    return Number(
      this.db
        .prepare("DELETE FROM audit_log WHERE at < ?")
        .run(new Date(now.getTime() - retentionMs).toISOString()).changes,
    );
  }
}

function redactJson(value: unknown, redactor: Pick<Redactor, "redact">): unknown {
  if (typeof value === "string") return redactor.redact(value);
  if (Array.isArray(value)) return value.map((item) => redactJson(item, redactor));
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, redactJson(item, redactor)]),
    );
  }
  return value;
}
