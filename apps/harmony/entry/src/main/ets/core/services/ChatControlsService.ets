import { hilog } from '@kit.PerformanceAnalysisKit';
import { t } from '../I18n';
import {
  ChangedFileView,
  ChatControlsView,
  PlanStepView,
  TopicItemView,
  WorkplaceFolderView,
} from '../model/ViewModels';
import {
  ChangesTurnRpcParams,
  QuestionAnswerRpcParams,
  RawBrowserTabsResult,
  RawChangesTurnResult,
  RawExecutionModeResult,
  RawPlanTodoResult,
  RawRetryPreviewResult,
  RawTopicEntry,
  RawWorkplaceGetResult,
  RawWorkplacesListResult,
  RawYoloResult,
} from '../model/RpcTypes';
import { StoreContext } from './StoreContext';

export class ChatControlsService {
  private readonly ctx: StoreContext;

  constructor(ctx: StoreContext) {
    this.ctx = ctx;
  }

  getChatControls(conversationId: string): ChatControlsView {
    return (
      this.ctx.controlsByConv.get(conversationId) ?? {
        topicTitle: '',
        topics: [],
        folderId: 'home',
        folderName: '',
        isHomeFolder: true,
        folders: [],
        mode: 'execute',
        modeVersion: 0,
        yoloEnabled: false,
        planItems: [],
        changesRunId: '',
        changesFiles: [],
        browserOpen: false,
        browserTakeover: false,
      }
    );
  }

  async loadChatControls(conversationId: string): Promise<void> {
    if (!this.ctx.session) return;
    const session = this.ctx.session;
    const conv = this.ctx.conversations.find((c) => c.id === conversationId);
    if (!conv) return;
    const prev = this.getChatControls(conversationId);
    const next: ChatControlsView = {
      topicTitle: prev.topicTitle,
      topics: prev.topics,
      folderId: prev.folderId,
      folderName: prev.folderName,
      isHomeFolder: prev.isHomeFolder,
      folders: prev.folders,
      mode: prev.mode,
      modeVersion: prev.modeVersion,
      yoloEnabled: prev.yoloEnabled,
      planItems: prev.planItems,
      changesRunId: prev.changesRunId,
      changesFiles: prev.changesFiles,
      browserOpen: prev.browserOpen,
      browserTakeover: prev.browserTakeover,
    };

    // Mark read best-effort on desktop.
    const convKey = conv.kind === 'bot' ? `dm:${conv.id}` : `group:${conv.id}`;
    session.callJson('sidebar.read', JSON.stringify({ conversationKey: convKey })).catch(() => {});

    // 1. Topics list
    const topicsPromise = session
      .callJson(
        conv.kind === 'bot' ? 'topics.list' : 'groups.topics.list',
        JSON.stringify(
          conv.kind === 'bot' ? { botId: conv.id, limit: 50 } : { groupId: conv.id, limit: 50 },
        ),
      )
      .then((raw: string) => {
        const rows = JSON.parse(raw) as Array<RawTopicEntry>;
        if (!Array.isArray(rows)) return;
        next.topics = rows.map(
          (r): TopicItemView => ({
            id: r.id,
            title: r.title ?? '',
            isCurrent: r.isCurrent === true,
            updatedAt: r.updatedAt ?? '',
          }),
        );
        const cur = next.topics.find((item) => item.isCurrent) ?? next.topics[0];
        if (cur) {
          next.topicTitle = cur.title;
          if (!conv.topicId && cur.id) {
            this.updateConvTopicId(conversationId, cur.id);
          }
        }
      })
      .catch(() => {});

    // Wait for topics first if topicId is missing so subsequent scoped calls have topicId.
    if (!conv.topicId) {
      await topicsPromise;
    }
    const topicId = this.ctx.conversations.find((c) => c.id === conversationId)?.topicId ?? conv.topicId;

    const tasks: Array<Promise<void>> = [topicsPromise];

    if (conv.kind === 'bot' && topicId) {
      // 2. Workplace folders
      tasks.push(
        Promise.all([
          session.callJson('topics.workplace.get', JSON.stringify({ botId: conv.id, topicId })),
          session.callJson('workplaces.list', JSON.stringify({ botId: conv.id })),
        ])
          .then((res: Array<string>) => {
            const cur = JSON.parse(res[0]) as RawWorkplaceGetResult;
            const all = JSON.parse(res[1]) as RawWorkplacesListResult;
            const folderId = cur.folderId ?? 'home';
            const listed = (all.folders ?? []).filter((f) => f.association !== 'monitor');
            const folders: Array<WorkplaceFolderView> = [];
            for (const f of listed) {
              folders.push({ id: f.id, name: f.name ?? f.id, path: f.path });
            }
            next.folderId = folderId;
            next.isHomeFolder = folderId === 'home';
            const matched = folders.find((f) => f.id === folderId);
            next.folderName = next.isHomeFolder
              ? (all.home?.name ?? '')
              : (matched?.name ?? folderId);
            next.folders = folders;
          })
          .catch(() => {}),
      );

      // 3. Execution mode (execute / plan)
      tasks.push(
        session
          .callJson('execution.get', JSON.stringify({ botId: conv.id, conversationId: topicId }))
          .then((raw: string) => {
            const parsed = JSON.parse(raw) as RawExecutionModeResult;
            next.mode = parsed.mode === 'plan' ? 'plan' : 'execute';
            next.modeVersion = typeof parsed.version === 'number' ? parsed.version : 0;
          })
          .catch(() => {}),
      );

      // 4. YOLO
      tasks.push(
        session
          .callJson('conversations.yolo.get', JSON.stringify({ conversationId: topicId }))
          .then((raw: string) => {
            const parsed = JSON.parse(raw) as RawYoloResult;
            next.yoloEnabled = parsed.enabled === true;
          })
          .catch(() => {}),
      );

      // 4b. DM Plan progress (execution.todo.get)
      tasks.push(
        session
          .callJson('execution.todo.get', JSON.stringify({ botId: conv.id, conversationId: topicId }))
          .then((raw: string) => {
            const parsed = JSON.parse(raw) as RawPlanTodoResult;
            const list: Array<PlanStepView> = [];
            if (Array.isArray(parsed?.items)) {
              for (const item of parsed.items) {
                if (item.status === 'cancelled') continue;
                const files: Array<string> = [];
                if (Array.isArray(item.deliverables)) {
                  for (const d of item.deliverables) {
                    if (d && d.path) {
                      const parts = d.path.split('/');
                      files.push(parts[parts.length - 1] || d.path);
                    }
                  }
                }
                list.push({
                  id: item.id ?? this.ctx.crypto.randomUuid(),
                  title: item.title ?? item.content ?? '',
                  status: item.status ?? 'pending',
                  files: files.length > 0 ? files : undefined,
                });
              }
            }
            next.planItems = list;
          })
          .catch(() => {}),
      );

      // 4c. Bot remote browser status (browser.tabs)
      tasks.push(
        session
          .callJson('browser.tabs', JSON.stringify({ botId: conv.id }))
          .then((raw: string) => {
            const parsed = JSON.parse(raw) as RawBrowserTabsResult;
            next.browserOpen = Array.isArray(parsed?.tabs) && parsed.tabs.length > 0;
            next.browserTakeover = parsed?.takeover === true;
          })
          .catch(() => {
            next.browserOpen = false;
            next.browserTakeover = false;
          }),
      );
    }

    // 5. Turn file changes count
    const changesParams: ChangesTurnRpcParams =
      conv.kind === 'bot'
        ? { conversationKey: `dm:${conv.id}`, topicId }
        : { conversationKey: `group:${conv.id}` };
    tasks.push(
      session
        .callJson('changes.turn', JSON.stringify(changesParams))
        .then((raw: string) => {
          const parsed = JSON.parse(raw) as RawChangesTurnResult;
          next.changesRunId = parsed?.runId ?? '';
          if (Array.isArray(parsed?.files)) {
            const list: Array<ChangedFileView> = [];
            for (const f of parsed.files) {
              if (f.path && f.path.length > 0) {
                list.push({
                  path: f.path,
                  status: f.status ?? 'modified',
                  additions: typeof f.additions === 'number' ? f.additions : 0,
                  deletions: typeof f.deletions === 'number' ? f.deletions : 0,
                });
              }
            }
            next.changesFiles = list;
          } else {
            next.changesFiles = [];
          }
        })
        .catch(() => {}),
    );

    await Promise.all(tasks);
    if (this.ctx.session === session) {
      this.ctx.controlsByConv.set(conversationId, next);
      this.ctx.notify();
    }
  }

  private updateConvTopicId(conversationId: string, topicId: string): void {
    this.ctx.conversations = this.ctx.conversations.map((c) =>
      c.id === conversationId
        ? {
            id: c.id,
            kind: c.kind,
            name: c.name,
            topicId,
            looks: c.looks,
            memberCount: c.memberCount,
            isMain: c.isMain,
            pinned: c.pinned,
            pinOrder: c.pinOrder,
            lastMessagePreview: c.lastMessagePreview,
            updatedAt: c.updatedAt,
            unreadCount: c.unreadCount,
            offlineReplyEnabled: c.offlineReplyEnabled,
          }
        : c,
    );
  }

  async switchTopic(conversationId: string, topicId: string): Promise<boolean> {
    if (!this.ctx.session) return false;
    const conv = this.ctx.conversations.find((c) => c.id === conversationId);
    if (!conv) return false;
    try {
      if (conv.kind === 'bot') {
        await this.ctx.session.callJson('topics.switch', JSON.stringify({ botId: conv.id, topicId }));
      } else {
        await this.ctx.session.callJson(
          'groups.topics.switch',
          JSON.stringify({ groupId: conv.id, topicId }),
        );
      }
      this.updateConvTopicId(conversationId, topicId);
      this.ctx.messagesByConv.set(conversationId, []);
      this.ctx.notify();
      await Promise.all([this.ctx.loadHistory(conversationId), this.loadChatControls(conversationId)]);
      return true;
    } catch (err) {
      hilog.warn(0x0000, 'PiBotLink', 'topic.switch.failed %{public}s', String(err));
      return false;
    }
  }

  async createTopic(conversationId: string): Promise<boolean> {
    if (!this.ctx.session) return false;
    const conv = this.ctx.conversations.find((c) => c.id === conversationId);
    if (!conv) return false;
    try {
      let newTopicId = '';
      if (conv.kind === 'bot') {
        const raw = await this.ctx.session.callJson('topics.create', JSON.stringify({ botId: conv.id }));
        const res = JSON.parse(raw) as Record<string, Object>;
        newTopicId = String(res['id'] ?? '');
      } else {
        const raw = await this.ctx.session.callJson(
          'groups.topics.create',
          JSON.stringify({ groupId: conv.id, requestId: this.ctx.crypto.randomUuid() }),
        );
        const res = JSON.parse(raw) as Record<string, Object>;
        newTopicId = String(res['conversationId'] ?? '');
      }
      if (newTopicId) {
        this.updateConvTopicId(conversationId, newTopicId);
        this.ctx.messagesByConv.set(conversationId, []);
        this.ctx.notify();
        await Promise.all([this.ctx.loadHistory(conversationId), this.loadChatControls(conversationId)]);
        return true;
      }
      return false;
    } catch (err) {
      hilog.warn(0x0000, 'PiBotLink', 'topic.create.failed %{public}s', String(err));
      return false;
    }
  }

  async setWorkplaceFolder(conversationId: string, folderId: string): Promise<boolean> {
    if (!this.ctx.session) return false;
    const conv = this.ctx.conversations.find((c) => c.id === conversationId);
    if (!conv || conv.kind !== 'bot' || !conv.topicId) return false;
    try {
      await this.ctx.session.callJson(
        'topics.workplace.set',
        JSON.stringify({ botId: conv.id, topicId: conv.topicId, folderId }),
      );
      await this.loadChatControls(conversationId);
      return true;
    } catch (err) {
      hilog.warn(0x0000, 'PiBotLink', 'workplace.set.failed %{public}s', String(err));
      return false;
    }
  }

  async setExecutionMode(conversationId: string, mode: 'execute' | 'plan'): Promise<boolean> {
    if (!this.ctx.session) return false;
    const conv = this.ctx.conversations.find((c) => c.id === conversationId);
    if (!conv || conv.kind !== 'bot' || !conv.topicId) return false;
    const controls = this.getChatControls(conversationId);
    try {
      await this.ctx.session.callJson(
        'execution.set',
        JSON.stringify({
          botId: conv.id,
          conversationId: conv.topicId,
          expectedVersion: controls.modeVersion,
          mode,
        }),
      );
      await this.loadChatControls(conversationId);
      return true;
    } catch (err) {
      hilog.warn(0x0000, 'PiBotLink', 'execution.set.failed %{public}s', String(err));
      return false;
    }
  }

  async setYoloEnabled(conversationId: string, enabled: boolean): Promise<boolean> {
    if (!this.ctx.session) return false;
    const conv = this.ctx.conversations.find((c) => c.id === conversationId);
    if (!conv || !conv.topicId) return false;
    try {
      await this.ctx.session.callJson(
        'conversations.yolo.set',
        JSON.stringify({ conversationId: conv.topicId, enabled }),
      );
      await this.loadChatControls(conversationId);
      return true;
    } catch (err) {
      hilog.warn(0x0000, 'PiBotLink', 'yolo.set.failed %{public}s', String(err));
      return false;
    }
  }

  async stopRun(conversationId: string): Promise<boolean> {
    const runId = this.ctx.activeRunIdByConv.get(conversationId);
    if (!this.ctx.session || !runId) return false;
    try {
      await this.ctx.session.callJson('chat.abort', JSON.stringify({ runId }));
      this.ctx.activeRunIdByConv.delete(conversationId);
      this.ctx.notify();
      return true;
    } catch (err) {
      hilog.warn(0x0000, 'PiBotLink', 'chat.abort.failed %{public}s', String(err));
      return false;
    }
  }

  private activeCompactReqByConv: Map<string, string> = new Map();
  private cancelledCompactReqs: Set<string> = new Set();

  async compactTopic(conversationId: string): Promise<boolean> {
    if (!this.ctx.session) return false;
    const conv = this.ctx.conversations.find((c) => c.id === conversationId);
    if (!conv || conv.kind !== 'bot' || !conv.topicId) return false;
    const reqId = this.ctx.crypto.randomUuid();
    this.activeCompactReqByConv.set(conversationId, reqId);
    this.ctx.compactionProgressByConv.set(conversationId, '…');
    this.ctx.notify();
    try {
      await this.ctx.session.callJson(
        'chat.compact',
        JSON.stringify({
          botId: conv.id,
          conversationId: conv.topicId,
          requestId: reqId,
          fork: false,
        }),
      );
      await this.ctx.loadHistory(conversationId);
      return true;
    } catch (err) {
      if (this.cancelledCompactReqs.has(reqId)) {
        this.cancelledCompactReqs.delete(reqId);
        return true;
      }
      hilog.warn(0x0000, 'PiBotLink', 'chat.compact.failed %{public}s', String(err));
      return false;
    } finally {
      if (this.activeCompactReqByConv.get(conversationId) === reqId) {
        this.activeCompactReqByConv.delete(conversationId);
      }
      this.ctx.compactionProgressByConv.delete(conversationId);
      this.ctx.notify();
    }
  }

  async cancelCompactTopic(conversationId: string): Promise<boolean> {
    if (!this.ctx.session) return false;
    const conv = this.ctx.conversations.find((c) => c.id === conversationId);
    const reqId = this.activeCompactReqByConv.get(conversationId);
    if (!conv || !conv.topicId || !reqId) return false;
    this.cancelledCompactReqs.add(reqId);
    try {
      await this.ctx.session.callJson(
        'chat.compact.cancel',
        JSON.stringify({
          botId: conv.id,
          conversationId: conv.topicId,
          requestId: reqId,
        }),
      );
      this.ctx.compactionProgressByConv.delete(conversationId);
      this.ctx.notify();
      return true;
    } catch {
      return false;
    }
  }

  async retryFromMessage(conversationId: string, messageId: string): Promise<boolean> {
    if (!this.ctx.session) return false;
    const conv = this.ctx.conversations.find((c) => c.id === conversationId);
    if (!conv || conv.kind !== 'bot' || !conv.topicId) return false;
    try {
      const previewRaw = await this.ctx.session.callJson(
        'chat.retryPreview',
        JSON.stringify({ botId: conv.id, conversationId: conv.topicId, messageId }),
      );
      const preview = JSON.parse(previewRaw) as RawRetryPreviewResult;
      if (!preview.hash) return false;
      await this.ctx.session.callJson(
        'chat.retryFromMessage',
        JSON.stringify({
          botId: conv.id,
          conversationId: conv.topicId,
          messageId,
          requestId: this.ctx.crypto.randomUuid(),
          hash: preview.hash,
          confirmed: true,
        }),
      );
      await this.ctx.loadHistory(conversationId);
      return true;
    } catch (err) {
      hilog.warn(0x0000, 'PiBotLink', 'chat.retry.failed %{public}s', String(err));
      return false;
    }
  }

  async answerQuestion(
    conversationId: string,
    messageId: string,
    optionId: string,
  ): Promise<boolean> {
    if (!this.ctx.session) return false;
    try {
      const params: QuestionAnswerRpcParams = { messageId, reply: { optionId } };
      await this.ctx.session.callJson('execution.question.answer', JSON.stringify(params));
      await this.ctx.loadHistory(conversationId);
      return true;
    } catch (err) {
      hilog.warn(0x0000, 'PiBotLink', 'question.answer.failed %{public}s', String(err));
      return false;
    }
  }

}
