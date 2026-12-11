import { hilog } from '@kit.PerformanceAnalysisKit';
import {
  AttachmentPreviewData,
  AuditEntryView,
  BackgroundCommandView,
  CheckpointView,
} from '../model/ViewModels';
import {
  AuditListParams,
  BackgroundCommandsListParams,
  ChangesDiffRpcParams,
  CheckpointGetParams,
  CheckpointRestoreParams,
  OfficePreviewParams,
  PreviewReadRpcParams,
  PreviewReadRpcResult,
  RawAuditEntry,
  RawBackgroundCommand,
  RawChangesDiffResult,
  RawCheckpointGetResult,
  RawOfficePreviewResult,
} from '../model/RpcTypes';
import { StoreContext } from './StoreContext';

export class ChatInspectionService {
  private readonly ctx: StoreContext;

  constructor(ctx: StoreContext) {
    this.ctx = ctx;
  }

  async readAttachmentPreview(
    messageId: string,
    attachmentId: string,
  ): Promise<AttachmentPreviewData | null> {
    if (!this.ctx.session || !attachmentId) return null;
    try {
      const firstParams: PreviewReadRpcParams = { attachmentId, messageId, offset: 0 };
      const firstRaw = await this.ctx.session.callJson('remote.preview.read', JSON.stringify(firstParams));
      const first = JSON.parse(firstRaw) as PreviewReadRpcResult;
      if (!first || typeof first.chunk !== 'string') return null;
      const chunks: Array<string> = [first.chunk];
      let offset = first.chunk.length;
      const total = typeof first.total === 'number' ? first.total : offset;
      const revision = first.revision;
      const MAX_PREVIEW_LEN = 4 * 1024 * 1024;
      while (offset < total && offset < MAX_PREVIEW_LEN) {
        const nextParams: PreviewReadRpcParams = { attachmentId, messageId, offset, revision };
        const nextRaw = await this.ctx.session.callJson('remote.preview.read', JSON.stringify(nextParams));
        const next = JSON.parse(nextRaw) as PreviewReadRpcResult;
        if (!next || typeof next.chunk !== 'string' || next.chunk.length === 0) break;
        chunks.push(next.chunk);
        offset += next.chunk.length;
      }
      return {
        kind: first.kind ?? 'file',
        encoding: first.encoding ?? 'utf8',
        data: chunks.join(''),
      };
    } catch (err) {
      hilog.warn(0x0000, 'PiBotLink', 'preview.read.failed %{public}s', String(err));
      return null;
    }
  }


  async readFileDiff(conversationId: string, filePath: string): Promise<Array<string>> {
    if (!this.ctx.session) return [];
    const conv = this.ctx.conversations.find((c) => c.id === conversationId);
    const controls = this.ctx.getChatControls(conversationId);
    if (!conv || !controls.changesRunId) return [];
    try {
      const params: ChangesDiffRpcParams = {
        conversationKey: conv.kind === 'bot' ? `dm:${conv.id}` : `group:${conv.id}`,
        topicId: conv.kind === 'bot' ? conv.topicId : undefined,
        path: filePath,
        scope: 'turn',
        runId: controls.changesRunId,
      };
      const raw = await this.ctx.session.callJson('changes.diff', JSON.stringify(params));
      const res = JSON.parse(raw) as RawChangesDiffResult;
      if (typeof res.diff === 'string' && res.diff.length > 0) {
        return res.diff.split('\n').slice(0, 120);
      }
      if (typeof res.patch === 'string' && res.patch.length > 0) {
        return res.patch.split('\n').slice(0, 120);
      }
      if (Array.isArray(res.hunks)) {
        const lines: Array<string> = [];
        for (const h of res.hunks) {
          if (h.header) lines.push(h.header);
          if (Array.isArray(h.lines)) {
            for (const l of h.lines) {
              const prefix = l.type === 'add' ? '+' : l.type === 'del' || l.type === 'remove' ? '-' : ' ';
              lines.push(`${prefix}${l.text ?? l.content ?? ''}`);
              if (lines.length >= 120) return lines;
            }
          }
        }
        return lines;
      }
      return [];
    } catch (err) {
      hilog.warn(0x0000, 'PiBotLink', 'changes.diff.failed %{public}s', String(err));
      return [];
    }
  }


  async listCheckpoints(conversationId: string): Promise<Array<CheckpointView>> {
    if (!this.ctx.session) return [];
    const conv = this.ctx.conversations.find((c) => c.id === conversationId);
    if (!conv) return [];
    try {
      const params: CheckpointGetParams = {
        conversationKey: conv.kind === 'bot' ? `dm:${conv.id}` : `group:${conv.id}`,
        topicId: conv.kind === 'bot' ? conv.topicId : undefined,
      };
      const raw = await this.ctx.session.callJson('changes.checkpoints.get', JSON.stringify(params));
      const res = JSON.parse(raw) as RawCheckpointGetResult;
      const list = Array.isArray(res?.checkpoints) ? res.checkpoints : [];
      return list
        .filter((c) => Boolean(c.id))
        .map((c): CheckpointView => ({
          id: c.id ?? '',
          label: c.label ?? c.title ?? (c.id ?? '').slice(0, 8),
          createdAt: c.createdAt ?? '',
          fileCount: typeof c.fileCount === 'number' ? c.fileCount : Array.isArray(c.files) ? c.files.length : 0,
        }));
    } catch (err) {
      hilog.warn(0x0000, 'PiBotLink', 'checkpoints.get.failed %{public}s', String(err));
      return [];
    }
  }


  async previewOfficeAttachment(attachmentId: string): Promise<string | null> {
    if (!this.ctx.session || !attachmentId) return null;
    try {
      const params: OfficePreviewParams = { attachmentId };
      const raw = await this.ctx.session.callJson('office.preview', JSON.stringify(params));
      const res = JSON.parse(raw) as RawOfficePreviewResult;
      const out = res.markdown ?? res.text ?? res.summary ?? '';
      return out.length > 0 ? out : null;
    } catch {
      return null;
    }
  }

  async listBackgroundCommands(botId: string): Promise<Array<BackgroundCommandView>> {
    if (!this.ctx.session || !botId) return [];
    try {
      const params: BackgroundCommandsListParams = { botId, limit: 30 };
      const raw = await this.ctx.session.callJson('backgroundCommands.list', JSON.stringify(params));
      const rows = JSON.parse(raw) as Array<RawBackgroundCommand>;
      if (!Array.isArray(rows)) return [];
      return rows.map((r): BackgroundCommandView => ({
        id: r.id ?? this.ctx.crypto.randomUuid(),
        command: r.command ?? '',
        status: r.status ?? 'unknown',
        startedAt: r.startedAt ?? '',
        exitCode: r.exitCode,
      }));
    } catch {
      return [];
    }
  }

  async listAuditEntries(botId?: string): Promise<Array<AuditEntryView>> {
    if (!this.ctx.session) return [];
    try {
      const params: AuditListParams = { botId, limit: 100 };
      const raw = await this.ctx.session.callJson('audit.list', JSON.stringify(params));
      const rows = JSON.parse(raw) as Array<RawAuditEntry>;
      if (!Array.isArray(rows)) return [];
      return rows.map((r): AuditEntryView => ({
        id: r.id ?? this.ctx.crypto.randomUuid(),
        kind: r.kind ?? r.event ?? 'audit',
        summary: r.summary ?? r.toolName ?? r.kind ?? '',
        outcome: r.outcome ?? '',
        at: r.at ?? r.createdAt ?? '',
      }));
    } catch {
      return [];
    }
  }

  async restoreCheckpoint(checkpointId: string): Promise<boolean> {
    if (!this.ctx.session || !checkpointId) return false;
    try {
      const params: CheckpointRestoreParams = { checkpointId, confirmed: true };
      await this.ctx.session.callJson('changes.checkpoints.restore', JSON.stringify(params));
      return true;
    } catch (err) {
      hilog.warn(0x0000, 'PiBotLink', 'checkpoints.restore.failed %{public}s', String(err));
      return false;
    }
  }

}
