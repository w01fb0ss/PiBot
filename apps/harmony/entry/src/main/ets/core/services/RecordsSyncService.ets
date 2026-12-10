import { hilog } from '@kit.PerformanceAnalysisKit';
import { RecordItemView } from '../model/ViewModels';
import {
  AuditListParams,
  RawAuditEntry,
  RawRoutineRun,
  RoutinesHistoryParams,
} from '../model/RpcTypes';
import { KEY_RECORDS_CACHE, KEY_RECORDS_SYNCED_AT } from '../model/StoreKeys';
import { StoreContext } from './StoreContext';

const RECORD_WINDOW_MS = 3 * 24 * 60 * 60 * 1000;
const MAX_CACHED_RECORDS = 200;

interface RawAuditWithScope extends RawAuditEntry {
  botId?: string;
  groupId?: string;
  botName?: string;
  runId?: string;
}

export class RecordsSyncService {
  private readonly ctx: StoreContext;
  private cacheLoaded: boolean = false;

  constructor(ctx: StoreContext) {
    this.ctx = ctx;
  }

  private classifyCategory(kind: string): 'chat' | 'routine' | 'command' | 'connector' {
    const low = kind.toLowerCase();
    if (low.includes('routine') || low.includes('schedule')) return 'routine';
    if (low.includes('connector') || low.includes('mcp') || low.includes('plugin')) return 'connector';
    if (low.includes('chat') || low.includes('message') || low.includes('turn')) return 'chat';
    return 'command';
  }

  private isFailedOutcome(outcome: string): boolean {
    const low = outcome.toLowerCase();
    return low === 'failed' || low === 'error' || low === 'denied' || low === 'stopped';
  }

  async loadCachedRecords(): Promise<void> {
    if (this.cacheLoaded) return;
    this.cacheLoaded = true;
    try {
      const raw = await this.ctx.sqlite.get(KEY_RECORDS_CACHE);
      const synced = await this.ctx.sqlite.get(KEY_RECORDS_SYNCED_AT);
      if (raw) {
        const parsed = JSON.parse(raw) as Array<RecordItemView>;
        if (Array.isArray(parsed)) {
          this.ctx.records = parsed;
        }
      }
      if (synced) {
        this.ctx.recordsSyncedAt = synced;
      }
      this.ctx.notify();
    } catch {
      // Ignore corrupt cache.
    }
  }

  async syncRecords(): Promise<boolean> {
    await this.loadCachedRecords();
    const session = this.ctx.session;
    if (!session) return false;
    const cutoffMs = Date.now() - RECORD_WINDOW_MS;
    const merged: Array<RecordItemView> = [];
    const seen: Set<string> = new Set();

    // 1. Audit log entries (audit.list)
    try {
      const auditParams: AuditListParams = { limit: 120 };
      const rawAudit = await session.callJson('audit.list', JSON.stringify(auditParams));
      const rows = JSON.parse(rawAudit) as Array<RawAuditWithScope>;
      if (Array.isArray(rows)) {
        for (const r of rows) {
          const at = r.at ?? r.createdAt ?? '';
          const ts = Date.parse(at);
          if (Number.isFinite(ts) && ts < cutoffMs) continue;
          const id = r.id ? `audit:${r.id}` : `audit:${this.ctx.crypto.randomUuid()}`;
          if (seen.has(id)) continue;
          seen.add(id);
          const kind = r.kind ?? r.event ?? 'audit';
          const summary = r.summary ?? r.toolName ?? kind;
          const outcome = r.outcome ?? '';
          const bot = r.botId
            ? this.ctx.conversations.find((c) => c.id === r.botId)
            : undefined;
          merged.push({
            id,
            source: 'audit',
            kind,
            category: this.classifyCategory(kind),
            summary,
            outcome,
            failed: this.isFailedOutcome(outcome),
            at,
            botId: r.botId,
            groupId: r.groupId,
            botName: r.botName ?? bot?.name,
            runId: r.runId,
            repeatKey: `audit|${kind}|${summary}|${outcome}|${r.botId ?? ''}|${r.groupId ?? ''}`,
          });
        }
      }
    } catch (err) {
      hilog.warn(0x0000, 'PiBotLink', 'records.audit.failed %{public}s', String(err));
    }

    // 2. Routine runs (routines.history)
    try {
      const routineParams: RoutinesHistoryParams = {
        from: new Date(cutoffMs).toISOString(),
        limit: 60,
      };
      const rawRoutines = await session.callJson('routines.history', JSON.stringify(routineParams));
      const runs = JSON.parse(rawRoutines) as Array<RawRoutineRun>;
      if (Array.isArray(runs)) {
        for (const run of runs) {
          const at = run.startedAt ?? run.createdAt ?? run.finishedAt ?? '';
          const ts = Date.parse(at);
          if (Number.isFinite(ts) && ts < cutoffMs) continue;
          const id = `routine:${run.id}`;
          if (seen.has(id)) continue;
          seen.add(id);
          const botName: string | undefined = run.bot?.name ?? run.botName;
          const matchedBot = botName
            ? this.ctx.conversations.find((c) => c.kind === 'bot' && c.name === botName)
            : undefined;
          const botId: string | undefined = matchedBot?.id;
          const summary = run.routineName ?? run.title ?? 'Routine';
          const outcome = run.status ?? '';
          merged.push({
            id,
            source: 'routine',
            kind: 'routine',
            category: 'routine',
            summary,
            outcome,
            failed: this.isFailedOutcome(outcome),
            at,
            botId,
            botName,
            runId: run.id,
            repeatKey: `routine|${summary}|${outcome}|${botId ?? ''}`,
          });
        }
      }
    } catch (err) {
      hilog.warn(0x0000, 'PiBotLink', 'records.routines.failed %{public}s', String(err));
    }

    merged.sort((a, b) => b.at.localeCompare(a.at));
    const capped = merged.slice(0, MAX_CACHED_RECORDS);
    const syncedAt = new Date().toISOString();
    this.ctx.records = capped;
    this.ctx.recordsSyncedAt = syncedAt;
    await this.ctx.sqlite.put(KEY_RECORDS_CACHE, JSON.stringify(capped));
    await this.ctx.sqlite.put(KEY_RECORDS_SYNCED_AT, syncedAt);
    this.ctx.notify();
    return true;
  }
}
