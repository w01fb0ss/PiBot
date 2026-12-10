import { hilog } from '@kit.PerformanceAnalysisKit';
import { PickedAttachment } from '../../adapters/MediaFileShareAdapter';
import { t } from '../I18n';
import { EncryptedSessionHandle } from '../pibot_link_bundle';
import {
  ConversationView,
  MessageAttachmentView,
  MessageView,
} from '../model/ViewModels';
import {
  ChatHistoryRpcParams,
  ChatSendRpcParams,
  QueuedOutboxItem,
  RawMessageEntry,
  UploadChunkRpcParams,
  UploadChunkRpcResult,
} from '../model/RpcTypes';
import {
  HISTORY_PAGE,
  KEY_CONVERSATIONS,
  KEY_HISTORY_PREFIX,
  KEY_OUTBOX,
  MAX_CACHED_HISTORY,
  PREFETCH_CONVS,
  PREVIEW_LIMIT,
  PREVIEW_PARALLEL,
} from '../model/StoreKeys';
import {
  extractMessageText,
  fetchHistoryDelta,
  mapRawMessages,
  sortConversations,
  toPreviewLine,
} from './ChatMapperService';
import { StoreContext } from './StoreContext';

export class ChatSyncService {
  private readonly ctx: StoreContext;

  constructor(ctx: StoreContext) {
    this.ctx = ctx;
  }

  async loadConversationPreviews(): Promise<void> {
    const session = this.ctx.session;
    if (!session || this.ctx.conversations.length === 0) return;
    const total = Math.min(this.ctx.conversations.length, PREVIEW_LIMIT);
    let updated = false;
    let next = 0;
    const worker = async (): Promise<void> => {
      while (next < total) {
        if (this.ctx.session !== session) return;
        const idx = next++;
        const conv = this.ctx.conversations[idx];
        const params: ChatHistoryRpcParams = {
          botId: conv.kind === 'bot' ? conv.id : undefined,
          groupId: conv.kind === 'group' ? conv.id : undefined,
          topicId: conv.topicId,
          limit: 1,
        };
        try {
          const raw = await session.callJson('chat.history', JSON.stringify(params));
          const rows = JSON.parse(raw) as Array<RawMessageEntry>;
          if (Array.isArray(rows) && rows.length > 0) {
            const last = rows[rows.length - 1];
            const preview = toPreviewLine(extractMessageText(last));
            const updatedAt = last.updatedAt ?? last.createdAt ?? conv.updatedAt;
            this.ctx.conversations[idx] = {
              id: conv.id,
              kind: conv.kind,
              name: conv.name,
              topicId: conv.topicId,
              looks: conv.looks,
              memberCount: conv.memberCount,
              isMain: conv.isMain,
              pinned: conv.pinned,
              pinOrder: conv.pinOrder,
              lastMessagePreview: preview || t('messagePlaceholder'),
              updatedAt,
              unreadCount: conv.unreadCount,
              offlineReplyEnabled: conv.offlineReplyEnabled,
            };
            updated = true;
          }
        } catch {
          // Preview is best-effort; keep existing preview.
        }
      }
    };
    const workers: Array<Promise<void>> = [];
    for (let w = 0; w < PREVIEW_PARALLEL; w++) {
      workers.push(worker());
    }
    await Promise.all(workers);
    if (updated && this.ctx.session === session) {
      this.ctx.conversations = sortConversations(this.ctx.conversations);
      this.ctx.sqlite.put(KEY_CONVERSATIONS, JSON.stringify(this.ctx.conversations));
      this.ctx.notify();
    }
  }

  async prefetchRecentHistories(session: EncryptedSessionHandle): Promise<void> {
    const targets = this.ctx.conversations.slice(0, PREFETCH_CONVS);
    for (const conv of targets) {
      if (this.ctx.session !== session) return;
      try {
        let local = this.ctx.messagesByConv.get(conv.id) ?? [];
        if (local.length === 0) {
          const cached = await this.ctx.sqlite.get(`${KEY_HISTORY_PREFIX}${conv.id}`);
          if (cached) {
            const parsed = JSON.parse(cached) as Array<MessageView>;
            if (Array.isArray(parsed)) local = parsed;
          }
        }
        const merged = await fetchHistoryDelta(session, conv, local, () => this.ctx.crypto.randomUuid());
        if (!merged || this.ctx.session !== session) continue;
        const capped = merged.slice(-MAX_CACHED_HISTORY);
        this.ctx.messagesByConv.set(conv.id, capped);
        await this.ctx.sqlite.put(`${KEY_HISTORY_PREFIX}${conv.id}`, JSON.stringify(capped));
      } catch {
        // Best-effort background cache warmup.
      }
    }
  }


  async loadHistory(conversationId: string): Promise<void> {
    const conv = this.ctx.conversations.find((c) => c.id === conversationId);
    if (!conv) {
      hilog.warn(0x0000, 'PiBotLink', 'chat.history.skip conv_not_found=%{public}s', conversationId);
      return;
    }

    // Hydrate cached messages immediately for instant first frame & offline reading.
    if ((this.ctx.messagesByConv.get(conversationId) ?? []).length === 0) {
      try {
        const cached = await this.ctx.sqlite.get(`${KEY_HISTORY_PREFIX}${conversationId}`);
        if (cached) {
          const parsed = JSON.parse(cached) as Array<MessageView>;
          if (Array.isArray(parsed) && parsed.length > 0) {
            this.ctx.messagesByConv.set(conversationId, parsed);
            this.ctx.notify();
          }
        }
      } catch {
        // Ignore cache read failure.
      }
    }

    if (!this.ctx.session) return;
    const session = this.ctx.session;
    const existingLocal = this.ctx.messagesByConv.get(conversationId) ?? [];
    this.ctx.loadingHistoryConvId = conversationId;
    this.ctx.notify();

    try {
      const mapped = await fetchHistoryDelta(session, conv, existingLocal, () => this.ctx.crypto.randomUuid());
      if (!mapped) {
        hilog.warn(0x0000, 'PiBotLink', 'chat.history.non_array conv=%{public}s', conversationId);
        return;
      }
      const capped = mapped.slice(-MAX_CACHED_HISTORY);
      hilog.info(
        0x0000,
        'PiBotLink',
        'chat.history.loaded conv=%{public}s count=%{public}d',
        conversationId,
        capped.length,
      );
      this.ctx.messagesByConv.set(conversationId, capped);
      this.ctx.hasMoreHistoryByConv.set(conversationId, mapped.length >= HISTORY_PAGE);
      // Track active streaming runId if any message is currently streaming.
      let streamingRun: string | undefined;
      for (let i = capped.length - 1; i >= 0; i--) {
        if (capped[i].status === 'streaming' && capped[i].runId) {
          streamingRun = capped[i].runId;
          break;
        }
      }
      if (streamingRun) {
        this.ctx.activeRunIdByConv.set(conversationId, streamingRun);
      } else {
        this.ctx.activeRunIdByConv.delete(conversationId);
      }
      await this.ctx.sqlite.put(`${KEY_HISTORY_PREFIX}${conversationId}`, JSON.stringify(capped));

      if (capped.length > 0) {
        const last = capped[capped.length - 1];
        const preview = toPreviewLine(last.text);
        this.ctx.conversations = this.ctx.conversations.map((c) =>
          c.id === conversationId
            ? {
                id: c.id,
                kind: c.kind,
                name: c.name,
                topicId: c.topicId,
                looks: c.looks,
                memberCount: c.memberCount,
                isMain: c.isMain,
                pinned: c.pinned,
                pinOrder: c.pinOrder,
                lastMessagePreview: preview,
                updatedAt: last.createdAt || c.updatedAt,
                unreadCount: 0,
                offlineReplyEnabled: c.offlineReplyEnabled,
              }
            : c,
        );
      }
    } catch (err) {
      hilog.error(0x0000, 'PiBotLink', 'chat.history.failed %{public}s', String(err));
    } finally {
      if (this.ctx.loadingHistoryConvId === conversationId) {
        this.ctx.loadingHistoryConvId = null;
      }
      this.ctx.notify();
    }
  }

  private async uploadAttachment(att: PickedAttachment): Promise<string | null> {
    if (!this.ctx.session || att.bytes <= 0) return null;
    const SLICE_BYTES = 196608; // (262144 / 4) * 3
    const total = Math.ceil(att.bytes / 3) * 4;
    const isImage = att.mimeType.startsWith('image/');
    let uploadId: string | undefined;
    for (let at = 0; at < att.bytes; at += SLICE_BYTES) {
      const length = Math.min(SLICE_BYTES, att.bytes - at);
      const chunk = await this.ctx.mediaFiles.readChunkBase64(att.uri, at, length);
      const params: UploadChunkRpcParams = {
        uploadId,
        kind: isImage ? 'image' : 'file',
        name: att.name,
        mimeType: att.mimeType,
        total,
        offset: Math.floor(at / 3) * 4,
        chunk,
      };
      const raw = await this.ctx.session.callJson('remote.share.upload', JSON.stringify(params));
      const receipt = JSON.parse(raw) as UploadChunkRpcResult;
      if (receipt.uploadId) uploadId = receipt.uploadId;
      if (receipt.attachmentId) return receipt.attachmentId;
    }
    return null;
  }

  async sendMessage(
    conversationId: string,
    text: string,
    attachments: Array<PickedAttachment> = [],
  ): Promise<void> {
    const trimmed = text.trim();
    if (!trimmed && attachments.length === 0) return;
    const conv = this.ctx.conversations.find((c) => c.id === conversationId);
    const msgAttachments: Array<MessageAttachmentView> = attachments.map(
      (a): MessageAttachmentView => ({
        name: a.name,
        kind: a.mimeType.startsWith('image/') ? 'image' : 'file',
      }),
    );
    const msg: MessageView = {
      id: this.ctx.crypto.randomUuid(),
      conversationId,
      role: 'user',
      senderName: t('meLabel'),
      text: trimmed || (msgAttachments.length > 0 ? t('attachmentPlaceholder') : ''),
      createdAt: new Date().toISOString(),
      status: this.ctx.session ? 'sent' : 'queued',
      attachments: msgAttachments.length > 0 ? msgAttachments : undefined,
    };
    const existing = [...(this.ctx.messagesByConv.get(conversationId) ?? [])];
    existing.push(msg);
    this.ctx.messagesByConv.set(conversationId, existing);
    this.ctx.notify();

    if (this.ctx.session) {
      const uploadedIds: Array<string> = [];
      for (const att of attachments) {
        try {
          const id = await this.uploadAttachment(att);
          if (id) uploadedIds.push(id);
        } catch (err) {
          hilog.warn(0x0000, 'PiBotLink', 'share.upload.failed %{public}s', String(err));
        }
      }
      const params: ChatSendRpcParams = {
        botId: conv?.kind === 'group' ? undefined : conversationId,
        groupId: conv?.kind === 'group' ? conversationId : undefined,
        topicId: conv?.topicId,
        text: trimmed,
        clientMessageId: msg.id,
        attachmentIds: uploadedIds.length > 0 ? uploadedIds : undefined,
      };
      try {
        await this.ctx.session.callJson('chat.send', JSON.stringify(params));
      } catch (err) {
        hilog.warn(0x0000, 'PiBotLink', 'chat.send.failed %{public}s', String(err));
      }
    } else if (trimmed.length > 0) {
      if (conv?.kind === 'bot' && this.ctx.canReplyOffline(conversationId)) {
        await this.ctx.sendOfflineDirectReply(conversationId, trimmed);
      } else {
        await this.enqueueOutbox({
          clientMessageId: msg.id,
          conversationId,
          kind: conv?.kind === 'group' ? 'group' : 'bot',
          topicId: conv?.topicId,
          text: trimmed,
        });
      }
    }
  }

  private async enqueueOutbox(item: QueuedOutboxItem): Promise<void> {
    try {
      const raw = await this.ctx.sqlite.get(KEY_OUTBOX);
      const list: Array<QueuedOutboxItem> = raw ? (JSON.parse(raw) as Array<QueuedOutboxItem>) : [];
      list.push(item);
      await this.ctx.sqlite.put(KEY_OUTBOX, JSON.stringify(list));
    } catch {
      // Best-effort offline queue persistence.
    }
  }

  async drainQueuedMessages(): Promise<void> {
    if (!this.ctx.session) return;
    try {
      const raw = await this.ctx.sqlite.get(KEY_OUTBOX);
      if (!raw) return;
      const list = JSON.parse(raw) as Array<QueuedOutboxItem>;
      if (!Array.isArray(list) || list.length === 0) return;
      const remaining: Array<QueuedOutboxItem> = [];
      for (const item of list) {
        if (!this.ctx.session) {
          remaining.push(item);
          continue;
        }
        const params: ChatSendRpcParams = {
          botId: item.kind === 'group' ? undefined : item.conversationId,
          groupId: item.kind === 'group' ? item.conversationId : undefined,
          topicId: item.topicId,
          text: item.text,
          clientMessageId: item.clientMessageId,
        };
        try {
          await this.ctx.session.callJson('chat.send', JSON.stringify(params));
          const msgs = this.ctx.messagesByConv.get(item.conversationId);
          if (msgs) {
            this.ctx.messagesByConv.set(
              item.conversationId,
              msgs.map((m) =>
                m.id === item.clientMessageId
                  ? {
                      id: m.id,
                      conversationId: m.conversationId,
                      role: m.role,
                      senderName: m.senderName,
                      text: m.text,
                      createdAt: m.createdAt,
                      status: 'sent',
                      runId: m.runId,
                      tools: m.tools,
                      attachments: m.attachments,
                      question: m.question,
                    }
                  : m,
              ),
            );
          }
        } catch {
          remaining.push(item);
        }
      }
      await this.ctx.sqlite.put(KEY_OUTBOX, JSON.stringify(remaining));
      this.ctx.notify();
    } catch {
      // Ignore outbox drain error.
    }
  }

  async markConversationRead(conversationId: string): Promise<void> {
    const conv = this.ctx.conversations.find((c) => c.id === conversationId);
    if (!conv) return;
    this.ctx.conversations = this.ctx.conversations.map((c) =>
      c.id === conversationId
        ? {
            id: c.id,
            kind: c.kind,
            name: c.name,
            topicId: c.topicId,
            looks: c.looks,
            memberIds: c.memberIds,
            memberCount: c.memberCount,
            isMain: c.isMain,
            pinned: c.pinned,
            pinOrder: c.pinOrder,
            lastMessagePreview: c.lastMessagePreview,
            updatedAt: c.updatedAt,
            unreadCount: 0,
            offlineReplyEnabled: c.offlineReplyEnabled,
          }
        : c,
    );
    this.ctx.notify();
    if (this.ctx.session) {
      const convKey = conv.kind === 'bot' ? `dm:${conv.id}` : `group:${conv.id}`;
      this.ctx.session.callJson('sidebar.read', JSON.stringify({ conversationKey: convKey })).catch(() => {});
    }
  }


  async loadOlderHistory(conversationId: string): Promise<boolean> {
    if (!this.ctx.session || this.ctx.loadingOlderConvId === conversationId) return false;
    const conv = this.ctx.conversations.find((c) => c.id === conversationId);
    const current = this.ctx.messagesByConv.get(conversationId) ?? [];
    if (!conv || current.length === 0) return false;
    const oldestId = current[0].id;
    this.ctx.loadingOlderConvId = conversationId;
    this.ctx.notify();
    try {
      const params: ChatHistoryRpcParams = {
        botId: conv.kind === 'bot' ? conv.id : undefined,
        groupId: conv.kind === 'group' ? conv.id : undefined,
        topicId: conv.topicId,
        before: oldestId,
        limit: HISTORY_PAGE,
      };
      const raw = await this.ctx.session.callJson('chat.history', JSON.stringify(params));
      const rows = JSON.parse(raw) as Array<RawMessageEntry>;
      if (!Array.isArray(rows) || rows.length === 0) {
        this.ctx.hasMoreHistoryByConv.set(conversationId, false);
        return false;
      }
      const older = mapRawMessages(rows, conv.id, conv.name, () => this.ctx.crypto.randomUuid());
      const existingIds = new Set<string>(current.map((m) => m.id));
      const uniqueOlder = older.filter((m) => !existingIds.has(m.id));
      this.ctx.hasMoreHistoryByConv.set(conversationId, rows.length >= HISTORY_PAGE);
      if (uniqueOlder.length > 0) {
        this.ctx.messagesByConv.set(conversationId, [...uniqueOlder, ...current]);
        return true;
      }
      return false;
    } catch (err) {
      hilog.warn(0x0000, 'PiBotLink', 'chat.history.older.failed %{public}s', String(err));
      return false;
    } finally {
      if (this.ctx.loadingOlderConvId === conversationId) {
        this.ctx.loadingOlderConvId = null;
      }
      this.ctx.notify();
    }
  }

}
