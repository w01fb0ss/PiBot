import { hilog } from '@kit.PerformanceAnalysisKit';
import { t, t1 } from '../I18n';
import { streamOfflineReply } from '../offline/OfflineModelClient';
import { MessageView, OfflineLedgerEntry } from '../model/ViewModels';
import {
  OfflineKeyIndexEntry,
  OfflineManifestData,
  OfflineManifestRpcParams,
  OfflineManifestRpcResult,
  OfflineSnapshotRpcResult,
  OfflineUploadRpcParams,
  OpenAiChatMsg,
  PendingOfflineTurn,
  StoredOfflineCred,
} from '../model/RpcTypes';
import {
  KEY_HISTORY_PREFIX,
  KEY_OFFLINE_KEY_INDEX,
  KEY_OFFLINE_LEDGER,
  KEY_OFFLINE_MANIFEST,
  KEY_OFFLINE_PROMPT_PREFIX,
  KEY_OFFLINE_UPLOADS,
  MAX_CACHED_HISTORY,
  SECRET_OFFLINE_KEY_PREFIX,
} from '../model/StoreKeys';
import { StoreContext } from './StoreContext';

export class OfflineService {
  private readonly ctx: StoreContext;

  constructor(ctx: StoreContext) {
    this.ctx = ctx;
  }

  /**
   * Removes every delivered offline model key from the asset store together with the offline
   * manifest and prompts. The next connection re-delivers what the computer still allows.
   */
  async clearOfflineSecrets(): Promise<void> {
    const rawIdx = await this.ctx.sqlite.get(KEY_OFFLINE_KEY_INDEX);
    if (rawIdx) {
      try {
        const entries = JSON.parse(rawIdx) as Array<OfflineKeyIndexEntry>;
        if (Array.isArray(entries)) {
          for (const entry of entries) {
            if (entry && entry.grantId) {
              await this.ctx.secureStore.remove(`${SECRET_OFFLINE_KEY_PREFIX}${entry.grantId}`);
            }
          }
        }
      } catch (err) {
        hilog.warn(0x0000, 'PiBotLink', 'offline.keys.clear_failed %{public}s', String(err));
      }
    }
    // Also covers keys whose index entry was lost: every grant the manifest still names.
    if (this.ctx.offlineManifest) {
      for (const m of this.ctx.offlineManifest.models) {
        await this.ctx.secureStore.remove(`${SECRET_OFFLINE_KEY_PREFIX}${m.grantId}`);
      }
    }
    await this.ctx.sqlite.remove(KEY_OFFLINE_KEY_INDEX);
    await this.ctx.sqlite.remove(KEY_OFFLINE_MANIFEST);
    await this.ctx.sqlite.remove(KEY_OFFLINE_LEDGER);
    await this.ctx.sqlite.remove(KEY_OFFLINE_UPLOADS);
    await this.ctx.sqlite.removePrefix(KEY_OFFLINE_PROMPT_PREFIX);
    this.ctx.offlineManifest = null;
    this.ctx.offlineLedger = [];
    this.ctx.pendingOfflineUploads = [];
  }

  async refreshOfflineManifest(): Promise<void> {
    if (!this.ctx.session) return;
    const session = this.ctx.session;
    try {
      let index: Array<OfflineKeyIndexEntry> = [];
      const rawIdx = await this.ctx.sqlite.get(KEY_OFFLINE_KEY_INDEX);
      if (rawIdx) {
        try {
          const parsedIdx = JSON.parse(rawIdx) as Array<OfflineKeyIndexEntry>;
          if (Array.isArray(parsedIdx)) index = parsedIdx;
        } catch {
          index = [];
        }
      }
      const params: OfflineManifestRpcParams = {
        ifVersion: this.ctx.offlineManifest?.version,
        keys: index,
      };
      const raw = await session.callJson('remote.offline.manifest', JSON.stringify(params));
      const res = JSON.parse(raw) as OfflineManifestRpcResult;
      const manifest = res.manifest ?? this.ctx.offlineManifest;
      if (!manifest) return;

      const digestMap: Map<string, string> = new Map();
      for (const item of index) {
        digestMap.set(item.grantId, item.digest);
      }
      if (Array.isArray(res.keys)) {
        for (const delivery of res.keys) {
          const cred: StoredOfflineCred = {
            key: delivery.key,
            headers: delivery.headers,
          };
          await this.ctx.secureStore.set(
            `${SECRET_OFFLINE_KEY_PREFIX}${delivery.grantId}`,
            JSON.stringify(cred),
          );
          digestMap.set(delivery.grantId, delivery.digest);
        }
      }
      const deliveredSet: Set<string> = new Set();
      for (const m of manifest.models) {
        if (m.delivered) deliveredSet.add(m.grantId);
      }
      const nextIndex: Array<OfflineKeyIndexEntry> = [];
      digestMap.forEach((digest: string, grantId: string) => {
        if (deliveredSet.has(grantId)) {
          nextIndex.push({ grantId, digest });
        } else {
          this.ctx.secureStore.remove(`${SECRET_OFFLINE_KEY_PREFIX}${grantId}`).catch(() => {});
        }
      });
      await this.ctx.sqlite.put(KEY_OFFLINE_KEY_INDEX, JSON.stringify(nextIndex));
      await this.ctx.sqlite.put(KEY_OFFLINE_MANIFEST, JSON.stringify(manifest));
      this.ctx.offlineManifest = manifest;

      // Best-effort fetch system prompts for offline-enabled bots.
      for (const bot of manifest.bots) {
        if (this.ctx.session !== session) break;
        if (!bot.offline || !bot.snapshotVersion) continue;
        try {
          const snapRaw = await session.callJson(
            'remote.offline.snapshot',
            JSON.stringify({ botId: bot.id }),
          );
          const snap = JSON.parse(snapRaw) as OfflineSnapshotRpcResult;
          if (snap?.systemPrompt) {
            await this.ctx.sqlite.put(`${KEY_OFFLINE_PROMPT_PREFIX}${bot.id}`, snap.systemPrompt);
          }
        } catch {
          // Best-effort prompt cache.
        }
      }

      // Reflect offlineReplyEnabled on conversations list.
      const offlineBotIds: Set<string> = new Set();
      for (const bot of manifest.bots) {
        if (bot.offline && bot.grantId && deliveredSet.has(bot.grantId)) {
          offlineBotIds.add(bot.id);
        }
      }
      this.ctx.conversations = this.ctx.conversations.map((c) =>
        c.kind === 'bot'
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
              unreadCount: c.unreadCount,
              offlineReplyEnabled: offlineBotIds.has(c.id),
            }
          : c,
      );
      this.ctx.notify();
      hilog.info(
        0x0000,
        'PiBotLink',
        'offline.manifest.synced models=%{public}d bots=%{public}d',
        manifest.models.length,
        offlineBotIds.size,
      );
    } catch (err) {
      hilog.warn(0x0000, 'PiBotLink', 'offline.manifest.failed %{public}s', String(err));
    }
  }

  canReplyOffline(botId: string): boolean {
    if (!this.ctx.offlineManifest) return false;
    const bot = this.ctx.offlineManifest.bots.find((b) => b.id === botId);
    if (!bot || !bot.offline || !bot.grantId) return false;
    const model = this.ctx.offlineManifest.models.find(
      (m) => m.grantId === bot.grantId && m.delivered,
    );
    return Boolean(model);
  }

  async sendOfflineDirectReply(conversationId: string, userText: string): Promise<void> {
    if (!this.ctx.offlineManifest) return;
    const bot = this.ctx.offlineManifest.bots.find((b) => b.id === conversationId);
    if (!bot || !bot.grantId) return;
    const model = this.ctx.offlineManifest.models.find(
      (m) => m.grantId === bot.grantId && m.delivered,
    );
    if (!model) return;
    const rawCred = await this.ctx.secureStore.get(`${SECRET_OFFLINE_KEY_PREFIX}${model.grantId}`);
    if (!rawCred) return;
    let cred: StoredOfflineCred | null = null;
    try {
      cred = JSON.parse(rawCred) as StoredOfflineCred;
    } catch {
      return;
    }
    if (!cred?.key) return;

    const systemPrompt =
      (await this.ctx.sqlite.get(`${KEY_OFFLINE_PROMPT_PREFIX}${conversationId}`)) ??
      `You are ${bot.name}. Reply concisely to the user.`;
    const history = this.ctx.messagesByConv.get(conversationId) ?? [];
    const recentMsgs: Array<OpenAiChatMsg> = [];
    const slice = history.slice(-12);
    for (const m of slice) {
      if (m.role === 'user' || m.role === 'assistant') {
        if (m.text.trim().length > 0) {
          recentMsgs.push({ role: m.role, content: m.text });
        }
      }
    }
    if (recentMsgs.length === 0 || recentMsgs[recentMsgs.length - 1].content !== userText) {
      recentMsgs.push({ role: 'user', content: userText });
    }

    const replyId = this.ctx.crypto.randomUuid();
    const conv = this.ctx.conversations.find((c) => c.id === conversationId);
    const placeholder: MessageView = {
      id: replyId,
      conversationId,
      role: 'assistant',
      senderName: `${conv?.name ?? bot.name} · ${t('offlineTag')}`,
      text: t('offlineReplying'),
      createdAt: new Date().toISOString(),
      status: 'streaming',
    };
    this.ctx.messagesByConv.set(conversationId, [...history, placeholder]);
    this.ctx.notify();

    try {
      const updateBubble = (fullText: string): void => {
        const cur = this.ctx.messagesByConv.get(conversationId) ?? [];
        this.ctx.messagesByConv.set(
          conversationId,
          cur.map((m): MessageView =>
            m.id === replyId
              ? {
                  id: m.id,
                  conversationId: m.conversationId,
                  role: m.role,
                  senderName: m.senderName,
                  text: fullText,
                  createdAt: m.createdAt,
                  status: 'streaming',
                }
              : m,
          ),
        );
        this.ctx.notify();
      };
      const result = await streamOfflineReply(model, cred, systemPrompt, recentMsgs, updateBubble);
      let replyText = result.text;
      if ((result.statusCode < 200 || result.statusCode >= 300) && !replyText) {
        replyText = t1('offlineHttpFailed', 'code', result.statusCode);
      }

      const finalAt = new Date().toISOString();
      const finalMsg: MessageView = {
        id: replyId,
        conversationId,
        role: 'assistant',
        senderName: `${conv?.name ?? bot.name} · ${t('offlineTag')}`,
        text: replyText || t('offlineEmptyReply'),
        createdAt: finalAt,
        status: 'sent',
      };
      const curList = this.ctx.messagesByConv.get(conversationId) ?? [];
      const updated = curList.map((m) => (m.id === replyId ? finalMsg : m));
      this.ctx.messagesByConv.set(conversationId, updated);
      await this.ctx.sqlite.put(
        `${KEY_HISTORY_PREFIX}${conversationId}`,
        JSON.stringify(updated.slice(-MAX_CACHED_HISTORY)),
      );
      await this.recordOfflineTurn(
        conversationId,
        conv?.name ?? bot.name,
        conv?.topicId,
        model.grantId,
        model.providerId,
        model.modelId,
        userText,
        replyText || t('offlineEmptyReply'),
        'done',
        recentMsgs.length,
        finalAt,
      );
      this.ctx.notify();
    } catch (err) {
      const failText = `${t('offlineRequestFailed')}: ${err instanceof Error ? err.message : String(err)}`;
      const failedMsg: MessageView = {
        id: replyId,
        conversationId,
        role: 'assistant',
        senderName: `${conv?.name ?? bot.name} · ${t('offlineTag')}`,
        text: failText,
        createdAt: new Date().toISOString(),
        status: 'failed',
      };
      const curList = this.ctx.messagesByConv.get(conversationId) ?? [];
      this.ctx.messagesByConv.set(
        conversationId,
        curList.map((m) => (m.id === replyId ? failedMsg : m)),
      );
      this.ctx.notify();
    }
  }

  private async recordOfflineTurn(
    botId: string,
    botName: string,
    topicId: string | undefined,
    grantId: string,
    providerId: string,
    modelId: string,
    userText: string,
    assistantText: string,
    assistantStatus: 'done' | 'error',
    messageCount: number,
    at: string,
  ): Promise<void> {
    const ledgerId = this.ctx.crypto.randomUuid();
    const userClientId = this.ctx.crypto.randomUuid();
    const assistantClientId = this.ctx.crypto.randomUuid();
    const localTopicId = this.ctx.crypto.randomUuid();
    const egressId = this.ctx.crypto.randomUuid();
    const entry: OfflineLedgerEntry = {
      id: ledgerId,
      at,
      botId,
      botName,
      providerId,
      modelId,
      messageCount,
      synced: false,
    };
    this.ctx.offlineLedger = [entry, ...this.ctx.offlineLedger].slice(0, 100);
    await this.ctx.sqlite.put(KEY_OFFLINE_LEDGER, JSON.stringify(this.ctx.offlineLedger));

    const turn: PendingOfflineTurn = {
      localTopicId,
      botId,
      topicId,
      grantId,
      providerId,
      modelId,
      ledgerId,
      messages: [
        {
          clientId: userClientId,
          role: 'user',
          content: userText.slice(0, 16000),
          status: 'done',
          createdAt: at,
        },
        {
          clientId: assistantClientId,
          role: 'assistant',
          content: assistantText.slice(0, 16000),
          status: assistantStatus,
          createdAt: at,
        },
      ],
      egress: {
        clientId: egressId,
        at,
        providerId,
        modelId,
        messageCount,
      },
    };
    this.ctx.pendingOfflineUploads.push(turn);
    await this.ctx.sqlite.put(KEY_OFFLINE_UPLOADS, JSON.stringify(this.ctx.pendingOfflineUploads));
  }

  async uploadPendingOfflineChats(): Promise<void> {
    if (!this.ctx.session || this.ctx.pendingOfflineUploads.length === 0) return;
    const session = this.ctx.session;
    const remaining: Array<PendingOfflineTurn> = [];
    for (let i = 0; i < this.ctx.pendingOfflineUploads.length; i++) {
      if (this.ctx.session !== session) {
        for (let j = i; j < this.ctx.pendingOfflineUploads.length; j++) {
          remaining.push(this.ctx.pendingOfflineUploads[j]);
        }
        break;
      }
      const turn = this.ctx.pendingOfflineUploads[i];
      const payload: OfflineUploadRpcParams = {
        localTopicId: turn.localTopicId,
        botId: turn.botId,
        topicId: turn.topicId,
        grantId: turn.grantId,
        providerId: turn.providerId,
        modelId: turn.modelId,
        part: 0,
        final: true,
        messages: turn.messages,
        audit: [],
        memory: [],
        egress: [turn.egress],
      };
      let uploaded = false;
      try {
        await session.callJson('remote.offline.upload', JSON.stringify(payload));
        uploaded = true;
      } catch (err) {
        if (turn.topicId) {
          // Older desktop may reject topicId as an unknown key; retry without it.
          const fallbackPayload: OfflineUploadRpcParams = {
            localTopicId: turn.localTopicId,
            botId: turn.botId,
            grantId: turn.grantId,
            providerId: turn.providerId,
            modelId: turn.modelId,
            part: 0,
            final: true,
            messages: turn.messages,
            audit: [],
            memory: [],
            egress: [turn.egress],
          };
          try {
            await session.callJson('remote.offline.upload', JSON.stringify(fallbackPayload));
            uploaded = true;
          } catch (fallbackErr) {
            hilog.warn(0x0000, 'PiBotLink', 'offline.upload.failed %{public}s', String(fallbackErr));
          }
        } else {
          hilog.warn(0x0000, 'PiBotLink', 'offline.upload.failed %{public}s', String(err));
        }
      }
      if (uploaded) {
        this.ctx.offlineLedger = this.ctx.offlineLedger.map((e) =>
          e.id === turn.ledgerId
            ? {
                id: e.id,
                at: e.at,
                botId: e.botId,
                botName: e.botName,
                providerId: e.providerId,
                modelId: e.modelId,
                messageCount: e.messageCount,
                synced: true,
              }
            : e,
        );
      } else {
        remaining.push(turn);
      }
    }
    this.ctx.pendingOfflineUploads = remaining;
    await this.ctx.sqlite.put(KEY_OFFLINE_UPLOADS, JSON.stringify(this.ctx.pendingOfflineUploads));
    await this.ctx.sqlite.put(KEY_OFFLINE_LEDGER, JSON.stringify(this.ctx.offlineLedger));
    this.ctx.notify();
  }

}
