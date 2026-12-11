import { t } from '../I18n';
import { ChatEventPayload, OfflineChangedPayload } from '../model/RpcTypes';
import { StoreContext } from './StoreContext';

export class DesktopEventHandler {
  private readonly ctx: StoreContext;

  constructor(ctx: StoreContext) {
    this.ctx = ctx;
  }

  handleDesktopEvent(eventName: string, payloadJson: string, seq?: number): void {
    if (typeof seq === 'number' && seq > this.ctx.lastEventSeq) {
      this.ctx.lastEventSeq = seq;
    }
    let payload: ChatEventPayload = {};
    try {
      payload = JSON.parse(payloadJson) as ChatEventPayload;
    } catch {
      payload = {};
    }

    if (eventName === 'chat.compaction') {
      const targetId = payload.groupId ?? payload.botId ?? this.ctx.activeConversationId;
      if (targetId && typeof payload.current === 'number' && typeof payload.total === 'number' && payload.total > 0) {
        this.ctx.compactionProgressByConv.set(targetId, `${payload.current}/${payload.total}`);
        this.ctx.notify();
      }
      return;
    }

    if (eventName === 'chat.status') {
      const targetId = payload.groupId ?? payload.botId ?? this.ctx.activeConversationId;
      if (targetId && payload.state === 'idle') {
        this.ctx.activeRunIdByConv.delete(targetId);
        this.ctx.compactionProgressByConv.delete(targetId);
        this.ctx.notify();
      }
      return;
    }

    if (eventName === 'languagePacks.changed') {
      this.ctx.refreshLanguagePacks();
      return;
    }

    if (eventName === 'chat.delta') {
      const targetId = payload.groupId ?? payload.botId ?? this.ctx.activeConversationId;
      const deltaText = payload.text ?? '';
      if (!targetId) return;
      if (payload.runId) {
        this.ctx.activeRunIdByConv.set(targetId, payload.runId);
      }
      if (!deltaText) {
        this.ctx.notify();
        return;
      }
      const conv = this.ctx.conversations.find((c) => c.id === targetId);
      const list = [...(this.ctx.messagesByConv.get(targetId) ?? [])];
      const msgId = payload.messageId ?? `stream_${payload.runId ?? targetId}`;
      const existingIdx = list.findIndex((m) => m.id === msgId);
      if (existingIdx >= 0) {
        const prev = list[existingIdx];
        list[existingIdx] = {
          id: prev.id,
          conversationId: prev.conversationId,
          role: prev.role,
          senderName: prev.senderName,
          text: `${prev.text}${deltaText}`,
          createdAt: prev.createdAt,
          status: 'streaming',
          runId: payload.runId ?? prev.runId,
          tools: prev.tools,
          attachments: prev.attachments,
        };
      } else {
        list.push({
          id: msgId,
          conversationId: targetId,
          role: 'assistant',
          senderName: conv?.name ?? 'Pi',
          text: deltaText,
          createdAt: new Date().toISOString(),
          status: 'streaming',
          runId: payload.runId,
        });
      }
      this.ctx.messagesByConv.set(targetId, list);
      this.ctx.notify();
      return;
    }

    if (
      eventName === 'chat.message' ||
      eventName === 'chat.done' ||
      eventName === 'chat.error' ||
      eventName === 'sidebar.changed'
    ) {
      const targetId = payload.groupId ?? payload.botId ?? this.ctx.activeConversationId;
      if (targetId && (eventName === 'chat.done' || eventName === 'chat.error')) {
        this.ctx.activeRunIdByConv.delete(targetId);
        this.ctx.compactionProgressByConv.delete(targetId);
      }
      if (targetId && targetId === this.ctx.activeConversationId) {
        this.ctx.loadHistory(targetId);
      }
      if (eventName === 'chat.done' || eventName === 'chat.message') {
        this.ctx.loadConversationPreviews();
      }
      return;
    }

    if (
      eventName === 'inbox.changed' ||
      eventName === 'approval.requested' ||
      eventName === 'approval.resolved'
    ) {
      this.ctx.refreshApprovals();
      this.ctx.refreshRoutineProposals();
      this.ctx.refreshHeldPlans();
      return;
    }

    if (eventName === 'runs.changed' || eventName === 'routines.changed' || eventName === 'routines.proposal.changed') {
      this.ctx.refreshTasks();
      this.ctx.refreshRoutineProposals();
      return;
    }

    if (
      eventName === 'chat.tool' ||
      eventName === 'chat.activity' ||
      eventName === 'chat.status' ||
      eventName === 'chat.dependencyNotice' ||
      eventName === 'changes.changed' ||
      eventName === 'yolo.changed' ||
      eventName === 'execution.changed'
    ) {
      if (this.ctx.activeConversationId) {
        this.ctx.loadChatControls(this.ctx.activeConversationId);
      }
      return;
    }

    if (
      eventName === 'groups.plan.changed' ||
      eventName === 'teams.dispatch.changed' ||
      eventName === 'teams.health.changed'
    ) {
      this.ctx.refreshHeldPlans();
      if (this.ctx.activeConversationId) {
        this.ctx.loadChatControls(this.ctx.activeConversationId);
      }
      return;
    }

    if (eventName === 'todos.changed') {
      this.ctx.refreshTodos();
      return;
    }

    if (eventName === 'remote.offline.changed') {
      try {
        const off = JSON.parse(payloadJson) as OfflineChangedPayload;
        if (off.clear) {
          this.ctx.clearOfflineSecrets();
          return;
        }
      } catch {
        // Fall through to manifest refresh.
      }
      this.ctx.refreshOfflineManifest();
    }
  }

}
