import { ConfigurationConstant } from '@kit.AbilityKit';
import { pasteboard } from '@kit.BasicServicesKit';
import { router } from '@kit.ArkUI';
import {
  ApprovalView,
  AttachmentPreviewData,
  AuditEntryView,
  AvatarLookView,
  BackgroundCommandView,
  ChangedFileView,
  ChatControlsView,
  CheckpointView,
  ConversationView,
  MessageAttachmentView,
  MessageQuestionView,
  MessageView,
  PiBotStore,
  PlanStepView,
  QuestionOptionView,
  RunReceiptView,
  ToolStepView,
  TopicItemView,
  WorkplaceFolderView,
} from '../core/PiBotStore';
import { PickedAttachment } from '../adapters/MediaFileShareAdapter';
import { PiBotColors, resolveColors } from '../core/ThemeTokens';
import { formatClockTime, t, t1, t2 } from '../core/I18n';
import { BotAvatarView, ConversationAvatarView } from '../components/PiBotAvatar';
import { PiBotIcon } from '../components/PiBotIcon';
import { MarkdownText } from '../components/MarkdownText';

interface ConversationParams {
  conversationId: string;
  name: string;
  kind: 'bot' | 'group';
  draft?: string;
}

type ActiveSheet =
  | 'none'
  | 'topics'
  | 'more'
  | 'folder'
  | 'plan'
  | 'changes'
  | 'checkpoints'
  | 'run_logs'
  | 'yolo'
  | 'plus'
  | 'mode'
  | 'message'
  | 'receipt';

function resolveBotAccent(colorName: string | undefined, fallback: string): string {
  switch (colorName) {
    case 'blue':
    case 'sky':
      return '#1084FE';
    case 'teal':
    case 'mint':
    case 'green':
      return '#00A693';
    case 'orange':
    case 'amber':
      return '#FF6700';
    case 'pink':
    case 'rose':
    case 'coral':
      return '#E84393';
    case 'red':
    case 'crimson':
      return '#E03E52';
    case 'indigo':
      return '#5B5CE6';
    case 'violet':
    case 'purple':
      return '#9159FE';
    default:
      return fallback;
  }
}

function resolveBotRim(hex: string): string {
  // 45% alpha hex prefix (`#73RRGGBB`) for the composer border, matching `withAlpha(tone.wash, 0.45)`.
  if (hex.startsWith('#') && hex.length === 7) {
    return `#73${hex.slice(1)}`;
  }
  return hex;
}

@Entry
@Component
struct ConversationPage {
  @StorageProp('colorMode') colorMode: ConfigurationConstant.ColorMode =
    ConfigurationConstant.ColorMode.COLOR_MODE_LIGHT;
  @StorageProp('statusBarHeightVp') statusBarHeight: number = 38;
  @State conversationId: string = '';
  @State title: string = t('chatTitleFallback');
  @State kind: 'bot' | 'group' = 'bot';
  @State conv: ConversationView | null = null;
  @State connectionPath: string = 'offline';
  @State messages: Array<MessageView> = [];
  @State loading: boolean = false;
  @State loadingOlder: boolean = false;
  @State hasMoreHistory: boolean = false;
  @State activeRunId: string = '';
  @State controls: ChatControlsView = {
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
  };
  @State offlineDirectReady: boolean = false;
  @State activeReceipt: RunReceiptView | null = null;
  @State loadingReceipt: boolean = false;
  @State checkpoints: Array<CheckpointView> = [];
  @State loadingCheckpoints: boolean = false;
  @State runLogTab: 'commands' | 'audit' = 'commands';
  @State bgCommands: Array<BackgroundCommandView> = [];
  @State auditEntries: Array<AuditEntryView> = [];
  @State loadingRunLogs: boolean = false;
  @State pendingApprovals: Array<ApprovalView> = [];
  @State groupMembers: Array<ConversationView> = [];
  @State answeredQuestions: Record<string, string> = {};
  @State diffFilePath: string = '';
  @State diffLines: Array<string> = [];
  @State loadingDiff: boolean = false;
  @State previewAttName: string = '';
  @State previewAttMime: string = '';
  @State previewLoading: boolean = false;
  @State previewData: AttachmentPreviewData | null = null;
  @State previewError: string = '';
  @State draftText: string = '';
  @State pendingAttachments: Array<PickedAttachment> = [];
  @State sending: boolean = false;
  @State stopping: boolean = false;
  @State activeSheet: ActiveSheet = 'none';
  @State selectedMessage: MessageView | null = null;
  @State expandedToolMsgIds: Array<string> = [];
  @State toastText: string = '';

  private unsubscribe: (() => void) | null = null;
  private listScroller: Scroller = new Scroller();
  private lastMessageCount: number = 0;
  private toastTimer: number = -1;

  private colors(): PiBotColors {
    return resolveColors(this.colorMode);
  }

  private isOnline(): boolean {
    return (
      this.connectionPath === 'lan' ||
      this.connectionPath === 'punched' ||
      this.connectionPath === 'direct' ||
      this.connectionPath === 'relay'
    );
  }

  private botAccent(): string {
    const colorName = this.kind === 'bot' ? this.conv?.looks[0]?.color : 'violet';
    return resolveBotAccent(colorName, this.colors().brand);
  }

  private botLook(): AvatarLookView {
    return (
      this.conv?.looks[0] ?? {
        name: this.title,
        shape: 'blob',
        color: this.kind === 'group' ? 'pink' : 'violet',
        eyes: 'round',
      }
    );
  }

  private subtitleText(): string {
    const topicLabel = `# ${this.controls.topicTitle || t('untitledTopic')}`;
    let statusLabel = '';
    if (!this.isOnline()) {
      statusLabel = this.connectionPath === 'connecting' ? t('linkConnecting') : t('linkOffline');
    } else if (this.activeRunId.length > 0) {
      statusLabel = t('replying');
    } else if (this.kind === 'group') {
      const count = this.conv?.memberCount ?? this.conv?.looks.length ?? 0;
      statusLabel = count > 0 ? t1('memberCountFmt', 'count', count) : t('groupChat');
    } else {
      statusLabel = t('statusIdle');
    }
    return `${topicLabel} · ${statusLabel}`;
  }

  private folderChipLabel(): string {
    if (this.controls.isHomeFolder) {
      return this.controls.folderName || t('botFolderDefault');
    }
    return this.controls.folderName || t('workFolderLabel');
  }

  private showToast(msg: string): void {
    this.toastText = msg;
    if (this.toastTimer >= 0) {
      clearTimeout(this.toastTimer);
    }
    this.toastTimer = setTimeout(() => {
      this.toastText = '';
      this.toastTimer = -1;
    }, 2000);
  }

  private isToolsExpanded(msgId: string): boolean {
    return this.expandedToolMsgIds.includes(msgId);
  }

  private toggleToolsExpanded(msgId: string): void {
    if (this.expandedToolMsgIds.includes(msgId)) {
      this.expandedToolMsgIds = this.expandedToolMsgIds.filter((id) => id !== msgId);
    } else {
      this.expandedToolMsgIds = [...this.expandedToolMsgIds, msgId];
    }
  }

  private copyTextToClipboard(text: string): void {
    try {
      const data = pasteboard.createData(pasteboard.MIMETYPE_TEXT_PLAIN, text);
      pasteboard.getSystemPasteboard().setDataSync(data);
      this.showToast(t('toastCopied'));
    } catch {
      this.showToast(t('toastCopyFailed'));
    }
  }

  aboutToAppear(): void {
    const params = router.getParams() as ConversationParams | undefined;
    if (params) {
      this.conversationId = params.conversationId;
      this.title = params.name;
      this.kind = params.kind;
      if (params.draft) {
        this.draftText = params.draft;
      }
    }
    const store = PiBotStore.get();
    if (this.conversationId) {
      store.setActiveConversation(this.conversationId);
    }
    this.syncFromStore(store);
    this.unsubscribe = store.subscribe(() => this.syncFromStore(store));
    if (this.conversationId) {
      store.loadHistory(this.conversationId);
      store.loadChatControls(this.conversationId);
    }
  }

  aboutToDisappear(): void {
    PiBotStore.get().setActiveConversation(null);
    if (this.toastTimer >= 0) {
      clearTimeout(this.toastTimer);
      this.toastTimer = -1;
    }
    if (this.unsubscribe) {
      this.unsubscribe();
      this.unsubscribe = null;
    }
  }

  private syncFromStore(store: PiBotStore): void {
    this.connectionPath = store.connectionPath;
    this.conv = store.conversations.find((c) => c.id === this.conversationId) ?? null;
    if (this.conv && this.conv.name) {
      this.title = this.conv.name;
    }
    const next = [...(store.messagesByConv.get(this.conversationId) ?? [])];
    const prevCount = this.lastMessageCount;
    this.messages = next;
    this.loading = store.loadingHistoryConvId === this.conversationId;
    this.loadingOlder = store.loadingOlderConvId === this.conversationId;
    this.hasMoreHistory = store.hasMoreHistoryByConv.get(this.conversationId) === true;
    this.activeRunId = this.isOnline() ? (store.activeRunIdByConv.get(this.conversationId) ?? '') : '';
    this.controls = store.getChatControls(this.conversationId);
    this.offlineDirectReady =
      this.kind === 'bot' && store.canReplyOffline(this.conversationId);
    const topicId = this.conv?.topicId;
    this.pendingApprovals = store.approvals.filter(
      (a) =>
        a.botId === this.conversationId ||
        a.conversationId === this.conversationId ||
        (topicId !== undefined && a.conversationId === topicId),
    );
    if (this.kind === 'group') {
      const ids = this.conv?.memberIds ?? [];
      const bots = store.conversations.filter((c) => c.kind === 'bot');
      this.groupMembers =
        ids.length > 0 ? bots.filter((b) => ids.includes(b.id)) : bots;
    } else {
      this.groupMembers = [];
    }
    if (next.length > 0 && next.length !== prevCount && !this.loadingOlder) {
      this.lastMessageCount = next.length;
      if (prevCount === 0 || next.length > prevCount) {
        setTimeout(() => {
          try {
            this.listScroller.scrollEdge(Edge.Bottom);
          } catch {
            // Ignore if scroller not yet attached.
          }
        }, 60);
      }
    }
  }

  private async handleSend(): Promise<void> {
    if (this.sending) return;
    const text = this.draftText.trim();
    const files = [...this.pendingAttachments];
    if (!text && files.length === 0) return;
    this.sending = true;
    this.draftText = '';
    this.pendingAttachments = [];
    try {
      await PiBotStore.get().sendMessage(this.conversationId, text, files);
    } finally {
      this.sending = false;
      setTimeout(() => {
        try {
          this.listScroller.scrollEdge(Edge.Bottom);
        } catch {
          // Ignore scroll error.
        }
      }, 60);
    }
  }

  private async handleStop(): Promise<void> {
    if (this.stopping || !this.activeRunId) return;
    this.stopping = true;
    try {
      const ok = await PiBotStore.get().stopRun(this.conversationId);
      if (ok) this.showToast(t('toastStopped'));
    } finally {
      this.stopping = false;
    }
  }

  private async pickPhotos(): Promise<void> {
    this.activeSheet = 'none';
    try {
      const picked = await PiBotStore.get().mediaFiles.pickMedia(5);
      if (picked.length > 0) {
        this.pendingAttachments = [...this.pendingAttachments, ...picked].slice(0, 5);
      }
    } catch {
      // User cancelled picker.
    }
  }

  private async pickFiles(): Promise<void> {
    this.activeSheet = 'none';
    try {
      const picked = await PiBotStore.get().mediaFiles.pickDocuments(5);
      if (picked.length > 0) {
        this.pendingAttachments = [...this.pendingAttachments, ...picked].slice(0, 5);
      }
    } catch {
      // User cancelled picker.
    }
  }

  private mentionMatches(): Array<ConversationView> {
    if (this.kind !== 'group' || this.groupMembers.length === 0) return [];
    const match = /(?:^|\s)@([^\s@]*)$/.exec(this.draftText);
    if (!match) return [];
    const query = match[1].toLowerCase();
    return this.groupMembers
      .filter((b) => query.length === 0 || b.name.toLowerCase().includes(query))
      .slice(0, 6);
  }

  private insertMention(bot: ConversationView): void {
    this.draftText = this.draftText.replace(/(^|\s)@([^\s@]*)$/, `$1@${bot.name} `);
  }

  private planDoneCount(): number {
    return this.controls.planItems.filter((item) => item.status === 'done').length;
  }

  private async openRunReceipt(runId: string): Promise<void> {
    this.activeReceipt = null;
    this.loadingReceipt = true;
    this.activeSheet = 'receipt';
    try {
      this.activeReceipt = await PiBotStore.get().readRunReceipt(runId);
    } finally {
      this.loadingReceipt = false;
    }
  }

  private async openAttachmentPreview(msgId: string, att: MessageAttachmentView): Promise<void> {
    this.previewAttName = att.name;
    this.previewAttMime = att.mimeType ?? (att.kind === 'image' ? 'image/png' : 'text/plain');
    this.previewData = null;
    this.previewError = '';
    if (!att.id) {
      this.previewError = t('previewUnsupported');
      return;
    }
    this.previewLoading = true;
    try {
      const lower = att.name.toLowerCase();
      const isOffice =
        lower.endsWith('.docx') ||
        lower.endsWith('.xlsx') ||
        lower.endsWith('.pptx') ||
        lower.endsWith('.doc') ||
        lower.endsWith('.xls') ||
        lower.endsWith('.ppt') ||
        lower.endsWith('.pdf');
      if (isOffice) {
        const officeText = await PiBotStore.get().previewOfficeAttachment(att.id);
        if (officeText) {
          this.previewData = {
            kind: 'text',
            encoding: 'utf8',
            data: officeText,
          };
          return;
        }
      }
      const data = await PiBotStore.get().readAttachmentPreview(msgId, att.id);
      if (data) {
        this.previewData = data;
      } else {
        this.previewError = isOffice ? t('officePreviewFailed') : t('previewLoadFailed');
      }
    } finally {
      this.previewLoading = false;
    }
  }

  private async openFileDiff(filePath: string): Promise<void> {
    if (this.diffFilePath === filePath) {
      this.diffFilePath = '';
      this.diffLines = [];
      return;
    }
    this.diffFilePath = filePath;
    this.diffLines = [];
    this.loadingDiff = true;
    try {
      this.diffLines = await PiBotStore.get().readFileDiff(this.conversationId, filePath);
    } finally {
      this.loadingDiff = false;
    }
  }

  @Builder
  private questionCardBuilder(msgId: string, q: MessageQuestionView) {
    Column({ space: 8 }) {
      if (q.question.length > 0) {
        Text(q.question)
          .fontSize(14)
          .fontWeight(FontWeight.Medium)
          .lineHeight(20)
          .fontColor(this.colors().textPrimary)
          .width('100%')
      }
      if (this.answeredQuestions[msgId]) {
        Row({ space: 6 }) {
          PiBotIcon({
            name: 'check',
            iconColor: this.colors().ok,
            iconSize: 15,
            iconStrokeWidth: 2.2,
          })
          Text(t1('selectedAnswerFmt', 'label', this.answeredQuestions[msgId]))
            .fontSize(13)
            .fontColor(this.colors().ok)
        }
        .width('100%')
      } else {
        ForEach(
          q.options,
          (opt: QuestionOptionView) => {
            Column({ space: 2 }) {
              Text(opt.label)
                .fontSize(14)
                .fontWeight(FontWeight.Medium)
                .fontColor(this.colors().textPrimary)
                .width('100%')
              if (opt.description && opt.description.length > 0) {
                Text(opt.description)
                  .fontSize(12)
                  .fontColor(this.colors().textSecondary)
                  .width('100%')
              }
            }
            .width('100%')
            .padding({ left: 12, right: 12, top: 9, bottom: 9 })
            .borderRadius(12)
            .backgroundColor(this.colors().bubble)
            .border({ width: 1, color: this.colors().border })
            .onClick(async () => {
              if (!this.isOnline()) return;
              const ok = await PiBotStore.get().answerQuestion(this.conversationId, msgId, opt.id);
              if (ok) {
                const updated: Record<string, string> = {};
                const keys = Object.keys(this.answeredQuestions);
                for (let i = 0; i < keys.length; i++) {
                  updated[keys[i]] = this.answeredQuestions[keys[i]];
                }
                updated[msgId] = opt.label;
                this.answeredQuestions = updated;
                this.showToast(t1('repliedAnswerFmt', 'label', opt.label));
              }
            })
          },
          (opt: QuestionOptionView) => opt.id,
        )
      }
    }
    .width('100%')
    .padding(12)
    .borderRadius(14)
    .backgroundColor(this.colors().card)
    .border({ width: 1, color: this.botAccent() })
  }

  @Builder
  private inlineApprovalCardBuilder(approval: ApprovalView) {
    Column({ space: 8 }) {
      Row({ space: 8 }) {
        PiBotIcon({
          name: 'shield',
          iconColor:
            approval.riskLevel === 'dangerous'
              ? this.colors().danger
              : this.colors().approvalsTint.ink,
          iconSize: 16,
          iconStrokeWidth: 2,
        })
        Text(approval.actionTitle)
          .fontSize(14.5)
          .fontWeight(FontWeight.Bold)
          .fontColor(this.colors().textPrimary)
          .layoutWeight(1)
          .maxLines(1)
          .textOverflow({ overflow: TextOverflow.Ellipsis })
        Text(approval.riskLevel === 'dangerous' ? t('highRiskBadge') : t('pendingApprovalBadge'))
          .fontSize(11)
          .fontWeight(FontWeight.Medium)
          .fontColor(
            approval.riskLevel === 'dangerous'
              ? this.colors().danger
              : this.colors().approvalsTint.ink,
          )
          .padding({ left: 7, right: 7, top: 2, bottom: 2 })
          .borderRadius(8)
          .backgroundColor(
            approval.riskLevel === 'dangerous'
              ? this.colors().dangerBg
              : this.colors().approvalsTint.washTop,
          )
      }
      .width('100%')

      if (approval.summary.length > 0) {
        Text(approval.summary)
          .fontSize(13)
          .lineHeight(18)
          .fontColor(this.colors().textSecondary)
          .width('100%')
      }

      if (approval.desktopOnly) {
        Text(t('desktopOnlyActionHint'))
          .fontSize(12)
          .fontColor(this.colors().textSecondary)
          .width('100%')
      } else {
        Row({ space: 8 }) {
          Button(t('denyBtn'))
            .layoutWeight(1)
            .height(34)
            .fontSize(13)
            .backgroundColor(this.colors().dangerBg)
            .fontColor(this.colors().danger)
            .borderRadius(17)
            .onClick(async () => {
              const ok = await PiBotStore.get().decideApproval(approval, 'deny');
              if (ok) this.showToast(t('toastDenied'));
            })
          Button(t('allowBtn'))
            .layoutWeight(1)
            .height(34)
            .fontSize(13)
            .backgroundColor(this.colors().ok)
            .fontColor(this.colors().onTone)
            .borderRadius(17)
            .onClick(async () => {
              const ok = await PiBotStore.get().decideApproval(approval, 'allow');
              if (ok) this.showToast(t('toastAllowed'));
            })
          if (approval.rememberable) {
            Button(t('alwaysAllowBtn'))
              .layoutWeight(1)
              .height(34)
              .fontSize(12.5)
              .backgroundColor(this.colors().bubble)
              .fontColor(this.colors().textPrimary)
              .borderRadius(17)
              .onClick(async () => {
                const ok = await PiBotStore.get().decideApproval(approval, 'allow_remember');
                if (ok) this.showToast(t('toastAlwaysAllowed'));
              })
          }
        }
        .width('100%')
      }
    }
    .width('100%')
    .padding(14)
    .borderRadius(16)
    .backgroundColor(this.colors().card)
    .border({
      width: 1,
      color:
        approval.riskLevel === 'dangerous'
          ? this.colors().danger
          : this.colors().approvalsTint.fill,
    })
    .shadow({ radius: 8, color: this.colors().shadowColor, offsetY: 2 })
  }

  @Builder
  private navBarBuilder() {
    Row({ space: 10 }) {
      Button({ type: ButtonType.Circle }) {
        PiBotIcon({
          name: 'back',
          iconColor: this.colors().textPrimary,
          iconSize: 20,
          iconStrokeWidth: 2,
        })
      }
      .width(36)
      .height(36)
      .backgroundColor(Color.Transparent)
      .onClick(() => {
        try {
          router.back();
        } catch {
          router.replaceUrl({ url: 'pages/Index' });
        }
      })

      ConversationAvatarView({
        kind: this.kind,
        looks: this.conv?.looks ?? [this.botLook()],
        memberCount: this.conv?.memberCount ?? 1,
        isMain: this.conv?.isMain ?? false,
        avatarSize: 34,
      })

      Column({ space: 2 }) {
        Row({ space: 4 }) {
          Text(this.title)
            .fontSize(16.5)
            .fontWeight(FontWeight.Bold)
            .fontColor(this.colors().textPrimary)
            .maxLines(1)
            .textOverflow({ overflow: TextOverflow.Ellipsis })
            .constraintSize({ maxWidth: '85%' })
          PiBotIcon({
            name: 'chevron',
            iconColor: this.colors().textSecondary,
            iconSize: 14,
            iconStrokeWidth: 1.8,
          })
        }
        .alignItems(VerticalAlign.Center)

        Text(this.subtitleText())
          .fontSize(11.5)
          .fontColor(this.activeRunId ? this.botAccent() : this.colors().textSecondary)
          .maxLines(1)
          .textOverflow({ overflow: TextOverflow.Ellipsis })
      }
      .alignItems(HorizontalAlign.Start)
      .layoutWeight(1)
      .onClick(() => {
        this.activeSheet = 'topics';
      })

      Button({ type: ButtonType.Circle }) {
        PiBotIcon({
          name: 'more',
          iconColor: this.colors().textPrimary,
          iconSize: 20,
          iconStrokeWidth: 2,
        })
      }
      .width(36)
      .height(36)
      .backgroundColor(Color.Transparent)
      .onClick(() => {
        this.activeSheet = 'more';
      })
    }
    .width('100%')
    .padding({ left: 10, right: 10, top: this.statusBarHeight + 6, bottom: 10 })
    .backgroundColor(this.colors().card)
    .border({ width: { bottom: 0.5 }, color: this.colors().border })
  }

  @Builder
  private controlStripBuilder() {
    Scroll() {
      Row({ space: 8 }) {
        if (this.kind === 'bot') {
          Row({ space: 5 }) {
            PiBotIcon({
              name: 'folder',
              iconColor: this.colors().textSecondary,
              iconSize: 14,
              iconStrokeWidth: 1.7,
            })
            Text(this.folderChipLabel())
              .fontSize(12.5)
              .fontColor(this.colors().textPrimary)
              .maxLines(1)
            PiBotIcon({
              name: 'chevron',
              iconColor: this.colors().textSecondary,
              iconSize: 12,
              iconStrokeWidth: 1.8,
            })
          }
          .height(30)
          .padding({ left: 10, right: 8 })
          .borderRadius(15)
          .backgroundColor(this.colors().card)
          .border({ width: 1, color: this.colors().border })
          .onClick(() => {
            this.activeSheet = 'folder';
          })
        }

        if (this.controls.planItems.length > 0) {
          Row({ space: 5 }) {
            PiBotIcon({
              name: 'audit',
              iconColor: this.botAccent(),
              iconSize: 14,
              iconStrokeWidth: 1.7,
            })
            Text(t2('planProgressChip', 'done', this.planDoneCount(), 'total', this.controls.planItems.length))
              .fontSize(12.5)
              .fontWeight(FontWeight.Medium)
              .fontColor(this.botAccent())
          }
          .height(30)
          .padding({ left: 10, right: 10 })
          .borderRadius(15)
          .backgroundColor(this.colors().card)
          .border({ width: 1, color: this.botAccent() })
          .onClick(() => {
            this.activeSheet = 'plan';
          })
        }

        Row({ space: 5 }) {
          PiBotIcon({
            name: 'file',
            iconColor: this.controls.changesFiles.length > 0 ? this.colors().accent : this.colors().textSecondary,
            iconSize: 14,
            iconStrokeWidth: 1.7,
          })
          Text(
            this.controls.changesFiles.length > 0
              ? t1('changesCountChip', 'count', this.controls.changesFiles.length)
              : t('changesChip'),
          )
            .fontSize(12.5)
            .fontColor(
              this.controls.changesFiles.length > 0 ? this.colors().accent : this.colors().textPrimary,
            )
        }
        .height(30)
        .padding({ left: 10, right: 10 })
        .borderRadius(15)
        .backgroundColor(
          this.controls.changesFiles.length > 0 ? this.colors().accentBg : this.colors().card,
        )
        .border({
          width: 1,
          color: this.controls.changesFiles.length > 0 ? this.colors().accent : this.colors().border,
        })
        .onClick(() => {
          this.activeSheet = 'changes';
        })

        if (this.kind === 'bot' && this.controls.browserOpen) {
          Row({ space: 5 }) {
            PiBotIcon({
              name: 'globe',
              iconColor: this.controls.browserTakeover
                ? this.colors().approvalsTint.ink
                : this.colors().accent,
              iconSize: 14,
              iconStrokeWidth: 1.7,
            })
            Text(this.controls.browserTakeover ? t('browserTakeoverChip') : t('browserChip'))
              .fontSize(12.5)
              .fontWeight(FontWeight.Medium)
              .fontColor(
                this.controls.browserTakeover
                  ? this.colors().approvalsTint.ink
                  : this.colors().accent,
              )
          }
          .height(30)
          .padding({ left: 10, right: 10 })
          .borderRadius(15)
          .backgroundColor(
            this.controls.browserTakeover
              ? this.colors().approvalsTint.washTop
              : this.colors().accentBg,
          )
          .border({
            width: 1,
            color: this.controls.browserTakeover
              ? this.colors().approvalsTint.fill
              : this.colors().accent,
          })
          .onClick(() => {
            router.pushUrl({
              url: 'pages/BrowserPage',
              params: {
                botId: this.conversationId,
                botName: this.title,
                topicId: this.conv?.topicId,
              },
            });
          })
        }

        if (this.kind === 'bot') {
          Row({ space: 5 }) {
            Text(this.controls.yoloEnabled ? t('yoloOnChip') : t('yoloOffChip'))
              .fontSize(12.5)
              .fontWeight(this.controls.yoloEnabled ? FontWeight.Medium : FontWeight.Normal)
              .fontColor(
                this.controls.yoloEnabled
                  ? this.colors().approvalsTint.ink
                  : this.colors().textPrimary,
              )
          }
          .height(30)
          .padding({ left: 10, right: 10 })
          .borderRadius(15)
          .backgroundColor(
            this.controls.yoloEnabled ? this.colors().approvalsTint.washTop : this.colors().card,
          )
          .border({
            width: 1,
            color: this.controls.yoloEnabled ? this.colors().approvalsTint.fill : this.colors().border,
          })
          .onClick(() => {
            this.activeSheet = 'yolo';
          })
        }
      }
      .padding({ left: 12, right: 12, top: 8, bottom: 8 })
    }
    .scrollable(ScrollDirection.Horizontal)
    .scrollBar(BarState.Off)
    .align(Alignment.Start)
    .width('100%')
    .backgroundColor(this.colors().bg)
    .border({ width: { bottom: 0.5 }, color: this.colors().border })
  }

  @Builder
  private toolStepsBuilder(msgId: string, tools: Array<ToolStepView>) {
    Column({ space: 4 }) {
      Row({ space: 6 }) {
        PiBotIcon({
          name: 'audit',
          iconColor: this.colors().textSecondary,
          iconSize: 14,
          iconStrokeWidth: 1.7,
        })
        Text(
          tools.some((item) => item.status === 'running' || item.status === 'pending')
            ? t1('toolsRunningFmt', 'count', tools.length)
            : t1('toolsDoneFmt', 'count', tools.length),
        )
          .fontSize(12.5)
          .fontColor(this.colors().textSecondary)
        PiBotIcon({
          name: this.isToolsExpanded(msgId) ? 'chevron' : 'chevronRight',
          iconColor: this.colors().textSecondary,
          iconSize: 13,
          iconStrokeWidth: 1.8,
        })
      }
      .padding({ left: 6, right: 8, top: 4, bottom: 4 })
      .borderRadius(8)
      .backgroundColor(this.colors().bubble)
      .onClick(() => {
        this.toggleToolsExpanded(msgId);
      })

      if (this.isToolsExpanded(msgId)) {
        Column({ space: 4 }) {
          ForEach(
            tools,
            (step: ToolStepView) => {
              Row({ space: 6 }) {
                PiBotIcon({
                  name:
                    step.status === 'done'
                      ? 'check'
                      : step.status === 'running' || step.status === 'pending'
                        ? 'clock'
                        : 'close',
                  iconColor:
                    step.status === 'done'
                      ? this.colors().ok
                      : step.status === 'running' || step.status === 'pending'
                        ? this.colors().accent
                        : this.colors().danger,
                  iconSize: 13,
                  iconStrokeWidth: 2,
                })
                Text(step.summary ? `${step.tool} · ${step.summary}` : step.tool)
                  .fontSize(12)
                  .fontColor(this.colors().textPrimary)
                  .maxLines(2)
                  .textOverflow({ overflow: TextOverflow.Ellipsis })
                  .layoutWeight(1)
              }
              .width('100%')
              .padding({ left: 8, right: 6, top: 3, bottom: 3 })
              .border({
                width: { left: 2 },
                color:
                  step.status === 'running' || step.status === 'pending'
                    ? this.colors().accent
                    : this.colors().border,
              })
            },
            (step: ToolStepView) => `${step.toolCallId}_${step.status}`,
          )
        }
        .width('100%')
        .padding({ left: 6, top: 2 })
      }
    }
    .width('100%')
    .alignItems(HorizontalAlign.Start)
  }

  @Builder
  private messageRowBuilder(msg: MessageView) {
    if (msg.role === 'user') {
      Column({ space: 4 }) {
        Column({ space: 6 }) {
          if (msg.attachments && msg.attachments.length > 0) {
            Flex({ wrap: FlexWrap.Wrap, space: { main: { value: 6, unit: 1 }, cross: { value: 4, unit: 1 } } }) {
              ForEach(
                msg.attachments,
                (att: MessageAttachmentView) => {
                  Row({ space: 4 }) {
                    PiBotIcon({
                      name: att.kind === 'image' ? 'image' : 'file',
                      iconColor: this.colors().onTone,
                      iconSize: 12,
                      iconStrokeWidth: 1.8,
                    })
                    Text(att.name)
                      .fontSize(11.5)
                      .fontColor(this.colors().onTone)
                      .maxLines(1)
                      .constraintSize({ maxWidth: 140 })
                      .textOverflow({ overflow: TextOverflow.Ellipsis })
                  }
                  .padding({ left: 8, right: 8, top: 3, bottom: 3 })
                  .borderRadius(8)
                  .backgroundColor('#33FFFFFF')
                  .onClick(() => {
                    this.openAttachmentPreview(msg.id, att);
                  })
                },
                (att: MessageAttachmentView, i: number) => `${i}_${att.name}`,
              )
            }
          }
          if (msg.text.length > 0) {
            Text(msg.text)
              .fontSize(15.5)
              .lineHeight(22)
              .fontColor(this.colors().onTone)
              .copyOption(CopyOptions.LocalDevice)
          }
        }
        .alignItems(HorizontalAlign.Start)
        .padding({ left: 14, right: 14, top: 10, bottom: 10 })
        .borderRadius({ topLeft: 18, topRight: 18, bottomLeft: 18, bottomRight: 6 })
        .backgroundColor(this.botAccent())
        .constraintSize({ maxWidth: '80%' })
        .onClick(() => {
          this.selectedMessage = msg;
          this.activeSheet = 'message';
        })

        Row({ space: 6 }) {
          if (msg.status === 'queued') {
            PiBotIcon({
              name: 'clock',
              iconColor: this.colors().textSecondary,
              iconSize: 11,
              iconStrokeWidth: 1.8,
            })
            Text(t('queuedNote'))
              .fontSize(11)
              .fontColor(this.colors().textSecondary)
          } else if (msg.createdAt.length > 0) {
            Text(formatClockTime(msg.createdAt))
              .fontSize(10.5)
              .fontColor(this.colors().textSecondary)
          }
        }
      }
      .width('100%')
      .alignItems(HorizontalAlign.End)
    } else {
      Row({ space: 8 }) {
        BotAvatarView({
          look: this.botLook(),
          avatarSize: 28,
        })

        Column({ space: 5 }) {
          Row({ space: 6 }) {
            if (this.kind === 'group') {
              Text(msg.senderName)
                .fontSize(12)
                .fontWeight(FontWeight.Medium)
                .fontColor(this.colors().textSecondary)
            }
            if (msg.createdAt.length > 0) {
              Text(formatClockTime(msg.createdAt))
                .fontSize(10.5)
                .fontColor(this.colors().textSecondary)
            }
          }

          if (msg.tools && msg.tools.length > 0) {
            this.toolStepsBuilder(msg.id, msg.tools);
          }

          if (msg.text.length > 0 || msg.status === 'streaming') {
            Column({ space: 6 }) {
              if (msg.text.length > 0) {
                MarkdownText({
                  content: msg.text,
                  textColor: this.colors().textPrimary,
                })
              }
              if (msg.status === 'streaming') {
                Row({ space: 6 }) {
                  LoadingProgress()
                    .width(14)
                    .height(14)
                    .color(this.botAccent())
                  Text(t('replying'))
                    .fontSize(11.5)
                    .fontColor(this.botAccent())
                }
                .alignItems(VerticalAlign.Center)
              }
            }
            .alignItems(HorizontalAlign.Start)
            .padding({ left: 14, right: 14, top: 10, bottom: 10 })
            .borderRadius({ topLeft: 18, topRight: 18, bottomRight: 18, bottomLeft: 6 })
            .backgroundColor(this.colors().card)
            .border({ width: 0.5, color: this.colors().border })
            .onClick(() => {
              this.selectedMessage = msg;
              this.activeSheet = 'message';
            })
          }

          if (msg.attachments && msg.attachments.length > 0) {
            Flex({ wrap: FlexWrap.Wrap, space: { main: { value: 6, unit: 1 }, cross: { value: 6, unit: 1 } } }) {
              ForEach(
                msg.attachments,
                (att: MessageAttachmentView) => {
                  Row({ space: 6 }) {
                    PiBotIcon({
                      name: att.kind === 'image' ? 'image' : 'file',
                      iconColor: this.botAccent(),
                      iconSize: 15,
                      iconStrokeWidth: 1.8,
                    })
                    Text(att.name)
                      .fontSize(12.5)
                      .fontColor(this.colors().textPrimary)
                      .maxLines(1)
                      .constraintSize({ maxWidth: 180 })
                      .textOverflow({ overflow: TextOverflow.Ellipsis })
                  }
                  .padding({ left: 10, right: 10, top: 6, bottom: 6 })
                  .borderRadius(12)
                  .backgroundColor(this.colors().card)
                  .border({ width: 1, color: this.colors().border })
                  .onClick(() => {
                    this.openAttachmentPreview(msg.id, att);
                  })
                },
                (att: MessageAttachmentView, i: number) => `${i}_${att.id ?? att.name}`,
              )
            }
          }

          if (msg.question) {
            this.questionCardBuilder(msg.id, msg.question)
          }

          if (msg.status === 'streaming') {
            Row({ space: 5 }) {
              Circle().width(6).height(6).fill(this.botAccent())
              Text(t('replying'))
                .fontSize(11.5)
                .fontColor(this.botAccent())
            }
          } else if (msg.status === 'failed') {
            Text(t('replyFailedLabel'))
              .fontSize(11.5)
              .fontColor(this.colors().danger)
          } else if (msg.runId && this.isOnline()) {
            Row({ space: 4 }) {
              PiBotIcon({
                name: 'audit',
                iconColor: this.colors().textSecondary,
                iconSize: 12,
                iconStrokeWidth: 1.7,
              })
              Text(t('receiptLabel'))
                .fontSize(11.5)
                .fontColor(this.colors().textSecondary)
            }
            .padding({ left: 6, right: 8, top: 3, bottom: 3 })
            .borderRadius(8)
            .backgroundColor(this.colors().bubble)
            .onClick(() => {
              if (msg.runId) {
                this.openRunReceipt(msg.runId);
              }
            })
          }
        }
        .alignItems(HorizontalAlign.Start)
        .layoutWeight(1)
        .constraintSize({ maxWidth: '84%' })
      }
      .width('100%')
      .alignItems(VerticalAlign.Top)
    }
  }

  @Builder
  private composerBuilder() {
    Column({ space: 6 }) {
      if (this.mentionMatches().length > 0) {
        Column({ space: 2 }) {
          Text(t('mentionMemberLabel'))
            .fontSize(11.5)
            .fontColor(this.colors().textSecondary)
            .width('100%')
            .padding({ left: 10, right: 10, top: 4, bottom: 4 })
          ForEach(
            this.mentionMatches(),
            (bot: ConversationView) => {
              Row({ space: 10 }) {
                ConversationAvatarView({
                  kind: 'bot',
                  looks: bot.looks,
                  memberCount: 1,
                  isMain: bot.isMain,
                  avatarSize: 26,
                })
                Text(bot.name)
                  .fontSize(14.5)
                  .fontWeight(FontWeight.Medium)
                  .fontColor(this.colors().textPrimary)
                  .layoutWeight(1)
              }
              .width('100%')
              .padding({ left: 10, right: 10, top: 8, bottom: 8 })
              .borderRadius(10)
              .onClick(() => {
                this.insertMention(bot);
              })
            },
            (bot: ConversationView) => bot.id,
          )
        }
        .width('100%')
        .padding(6)
        .borderRadius(14)
        .backgroundColor(this.colors().card)
        .border({ width: 1, color: this.colors().border })
        .shadow({ radius: 12, color: this.colors().shadowColor, offsetY: 2 })
      }

      if (this.pendingAttachments.length > 0) {
        Scroll() {
          Row({ space: 8 }) {
            ForEach(
              this.pendingAttachments,
              (att: PickedAttachment) => {
                Row({ space: 6 }) {
                  PiBotIcon({
                    name: att.mimeType.startsWith('image/') ? 'image' : 'file',
                    iconColor: this.botAccent(),
                    iconSize: 14,
                    iconStrokeWidth: 1.8,
                  })
                  Text(att.name)
                    .fontSize(12)
                    .fontColor(this.colors().textPrimary)
                    .maxLines(1)
                    .constraintSize({ maxWidth: 130 })
                    .textOverflow({ overflow: TextOverflow.Ellipsis })
                  PiBotIcon({
                    name: 'close',
                    iconColor: this.colors().textSecondary,
                    iconSize: 13,
                    iconStrokeWidth: 2,
                  })
                }
                .height(30)
                .padding({ left: 10, right: 8 })
                .borderRadius(15)
                .backgroundColor(this.colors().card)
                .border({ width: 1, color: this.colors().border })
                .onClick(() => {
                  this.pendingAttachments = this.pendingAttachments.filter((item) => item.id !== att.id);
                })
              },
              (att: PickedAttachment) => att.id,
            )
          }
          .padding({ left: 2, right: 2 })
        }
        .scrollable(ScrollDirection.Horizontal)
        .scrollBar(BarState.Off)
        .width('100%')
      }

      Row({ space: 4 }) {
        Button({ type: ButtonType.Circle }) {
          PiBotIcon({
            name: 'plus',
            iconColor: this.colors().textPrimary,
            iconSize: 20,
            iconStrokeWidth: 1.9,
          })
        }
        .width(38)
        .height(38)
        .backgroundColor(Color.Transparent)
        .onClick(() => {
          this.activeSheet = 'plus';
        })

        TextArea({
          placeholder: !this.isOnline()
            ? t('offlineQueuePlaceholder')
            : this.kind === 'group'
              ? t('placeholderGroup')
              : t('placeholder'),
          text: this.draftText,
        })
          .fontSize(15.5)
          .lineHeight(22)
          .fontColor(this.colors().textPrimary)
          .placeholderColor(this.colors().textSecondary)
          .backgroundColor(Color.Transparent)
          .constraintSize({ minHeight: 38, maxHeight: 110 })
          .padding({ left: 4, right: 4, top: 8, bottom: 8 })
          .layoutWeight(1)
          .onChange((val: string) => {
            this.draftText = val;
          })

        if (this.kind === 'bot') {
          Row() {
            Text(this.controls.mode === 'plan' ? t('modePlanShort') : t('modeExecShort'))
              .fontSize(12.5)
              .fontWeight(FontWeight.Medium)
              .fontColor(
                this.controls.mode === 'plan' ? this.botAccent() : this.colors().textSecondary,
              )
              .padding({ left: 9, right: 9, top: 4, bottom: 4 })
              .borderRadius(12)
              .backgroundColor(this.colors().bubble)
          }
          .height(38)
          .alignItems(VerticalAlign.Center)
          .margin({ right: 2 })
          .onClick(() => {
            this.activeSheet = 'mode';
          })
        }

        if (this.activeRunId.length > 0 && !this.draftText.trim() && this.pendingAttachments.length === 0) {
          Button({ type: ButtonType.Circle }) {
            Column()
              .width(12)
              .height(12)
              .borderRadius(2.5)
              .backgroundColor(this.colors().onTone)
          }
          .width(38)
          .height(38)
          .backgroundColor(this.botAccent())
          .opacity(this.stopping ? 0.5 : 1)
          .onClick(() => {
            this.handleStop();
          })
        } else {
          Button({ type: ButtonType.Circle }) {
            PiBotIcon({
              name: 'up',
              iconColor: this.colors().onTone,
              iconSize: 19,
              iconStrokeWidth: 2.2,
            })
          }
          .width(38)
          .height(38)
          .backgroundColor(this.botAccent())
          .opacity(
            this.sending || (!this.draftText.trim() && this.pendingAttachments.length === 0) ? 0.35 : 1,
          )
          .onClick(() => {
            this.handleSend();
          })
        }
      }
      .width('100%')
      .alignItems(VerticalAlign.Bottom)
      .padding({ left: 5, right: 5, top: 5, bottom: 5 })
      .borderRadius(26)
      .backgroundColor(this.colors().card)
      .border({ width: 1.5, color: resolveBotRim(this.botAccent()) })
      .shadow({ radius: 14, color: this.colors().shadowColor, offsetX: 0, offsetY: 4 })
    }
    .width('100%')
    .padding({ left: 12, right: 12, top: 6, bottom: 22 })
    .backgroundColor(this.colors().bg)
  }

  @Builder
  private sheetOverlayBuilder() {
    Stack({ alignContent: Alignment.Bottom }) {
      Column()
        .width('100%')
        .height('100%')
        .backgroundColor('#66000000')
        .onClick(() => {
          this.activeSheet = 'none';
        })

      Column({ space: 12 }) {
        // Grab handle
        Column()
          .width(38)
          .height(4)
          .borderRadius(2)
          .backgroundColor(this.colors().border)

        if (this.activeSheet === 'topics') {
          Row() {
            Text(t('topicsTitle'))
              .fontSize(17)
              .fontWeight(FontWeight.Bold)
              .fontColor(this.colors().textPrimary)
            Blank()
            Button(t('newTopicBtn'))
              .height(32)
              .fontSize(13)
              .backgroundColor(this.botAccent())
              .fontColor(this.colors().onTone)
              .borderRadius(16)
              .padding({ left: 12, right: 12 })
              .onClick(async () => {
                this.activeSheet = 'none';
                const ok = await PiBotStore.get().createTopic(this.conversationId);
                if (ok) this.showToast(t('toastTopicCreated'));
              })
          }
          .width('100%')

          if (this.controls.topics.length === 0) {
            Text(t('noOtherTopics'))
              .fontSize(13.5)
              .fontColor(this.colors().textSecondary)
              .padding({ top: 16, bottom: 16 })
          } else {
            Scroll() {
              Column({ space: 6 }) {
                ForEach(
                  this.controls.topics,
                  (topic: TopicItemView) => {
                    Row({ space: 10 }) {
                      Text(`# ${topic.title || t('untitledTopic')}`)
                        .fontSize(15)
                        .fontWeight(topic.isCurrent ? FontWeight.Bold : FontWeight.Normal)
                        .fontColor(this.colors().textPrimary)
                        .maxLines(1)
                        .textOverflow({ overflow: TextOverflow.Ellipsis })
                        .layoutWeight(1)
                      if (topic.isCurrent) {
                        PiBotIcon({
                          name: 'check',
                          iconColor: this.botAccent(),
                          iconSize: 18,
                          iconStrokeWidth: 2.2,
                        })
                      }
                    }
                    .width('100%')
                    .padding({ left: 12, right: 12, top: 12, bottom: 12 })
                    .borderRadius(12)
                    .backgroundColor(topic.isCurrent ? this.colors().bubble : Color.Transparent)
                    .onClick(async () => {
                      this.activeSheet = 'none';
                      if (!topic.isCurrent) {
                        const ok = await PiBotStore.get().switchTopic(this.conversationId, topic.id);
                        if (ok) this.showToast(t('toastTopicSwitched'));
                      }
                    })
                  },
                  (topic: TopicItemView) => `${topic.id}_${topic.isCurrent}`,
                )
              }
            }
            .constraintSize({ maxHeight: 320 })
            .width('100%')
          }
        } else if (this.activeSheet === 'more') {
          Text(t('moreActionsTitle'))
            .fontSize(17)
            .fontWeight(FontWeight.Bold)
            .fontColor(this.colors().textPrimary)
            .width('100%')

          this.sheetActionRow('refresh', t('refreshMessagesAction'), () => {
            this.activeSheet = 'none';
            PiBotStore.get().loadHistory(this.conversationId);
            PiBotStore.get().loadChatControls(this.conversationId);
            this.showToast(t('toastRefreshed'));
          })

          this.sheetActionRow('message', t('switchTopicAction'), () => {
            this.activeSheet = 'topics';
          })

          if (this.kind === 'group') {
            this.sheetActionRow('settings', t('groupSettings'), () => {
              this.activeSheet = 'none';
              router.pushUrl({
                url: 'pages/GroupSettingsPage',
                params: {
                  groupId: this.conversationId,
                  name: this.title,
                },
              });
            })
          }

          if (this.kind === 'bot') {
            this.sheetActionRow('settings', t('botSettings'), () => {
              this.activeSheet = 'none';
              router.pushUrl({
                url: 'pages/BotSettingsPage',
                params: {
                  botId: this.conversationId,
                  name: this.title,
                },
              });
            })
            this.sheetActionRow('archive', t('compactContextAction'), async () => {
              this.activeSheet = 'none';
              this.showToast(t('toastCompacting'));
              const ok = await PiBotStore.get().compactTopic(this.conversationId);
              this.showToast(ok ? t('toastCompacted') : t('toastCompactFailed'));
            })
            this.sheetActionRow('refresh', t('checkpointsAction'), async () => {
              this.activeSheet = 'checkpoints';
              this.loadingCheckpoints = true;
              this.checkpoints = await PiBotStore.get().listCheckpoints(this.conversationId);
              this.loadingCheckpoints = false;
            })
            this.sheetActionRow('terminal', t('runLogsAction'), async () => {
              this.activeSheet = 'run_logs';
              this.loadingRunLogs = true;
              const store = PiBotStore.get();
              const res = await Promise.all([
                store.listBackgroundCommands(this.conversationId),
                store.listAuditEntries(this.conversationId),
              ]);
              this.bgCommands = res[0];
              this.auditEntries = res[1];
              this.loadingRunLogs = false;
            })
          }
        } else if (this.activeSheet === 'run_logs') {
          Text(t('runLogsTitle'))
            .fontSize(17)
            .fontWeight(FontWeight.Bold)
            .fontColor(this.colors().textPrimary)
            .width('100%')
          Row({ space: 8 }) {
            Button(t('bgCommandsTab'))
              .layoutWeight(1)
              .height(32)
              .fontSize(12.5)
              .borderRadius(16)
              .backgroundColor(
                this.runLogTab === 'commands' ? this.colors().accent : this.colors().bubble,
              )
              .fontColor(
                this.runLogTab === 'commands' ? this.colors().onTone : this.colors().textPrimary,
              )
              .onClick(() => {
                this.runLogTab = 'commands';
              })
            Button(t('auditLogTab'))
              .layoutWeight(1)
              .height(32)
              .fontSize(12.5)
              .borderRadius(16)
              .backgroundColor(
                this.runLogTab === 'audit' ? this.colors().accent : this.colors().bubble,
              )
              .fontColor(
                this.runLogTab === 'audit' ? this.colors().onTone : this.colors().textPrimary,
              )
              .onClick(() => {
                this.runLogTab = 'audit';
              })
          }
          .width('100%')

          if (this.loadingRunLogs) {
            Text(t('loading'))
              .fontSize(13.5)
              .fontColor(this.colors().textSecondary)
              .padding({ top: 14, bottom: 14 })
          } else if (this.runLogTab === 'commands') {
            if (this.bgCommands.length === 0) {
              Text(t('noRunLogs'))
                .fontSize(13.5)
                .fontColor(this.colors().textSecondary)
                .padding({ top: 14, bottom: 14 })
            } else {
              Scroll() {
                Column({ space: 8 }) {
                  ForEach(
                    this.bgCommands,
                    (cmd: BackgroundCommandView) => {
                      Column({ space: 4 }) {
                        Text(cmd.command)
                          .fontSize(13)
                          .fontColor(this.colors().textPrimary)
                          .maxLines(2)
                          .textOverflow({ overflow: TextOverflow.Ellipsis })
                          .width('100%')
                        Text(`${cmd.status} · ${cmd.startedAt.slice(0, 16).replace('T', ' ')}`)
                          .fontSize(11.5)
                          .fontColor(this.colors().textSecondary)
                          .width('100%')
                      }
                      .width('100%')
                      .padding(10)
                      .borderRadius(10)
                      .backgroundColor(this.colors().bubble)
                    },
                    (cmd: BackgroundCommandView) => cmd.id,
                  )
                }
              }
              .constraintSize({ maxHeight: 300 })
              .width('100%')
            }
          } else {
            if (this.auditEntries.length === 0) {
              Text(t('noRunLogs'))
                .fontSize(13.5)
                .fontColor(this.colors().textSecondary)
                .padding({ top: 14, bottom: 14 })
            } else {
              Scroll() {
                Column({ space: 8 }) {
                  ForEach(
                    this.auditEntries,
                    (entry: AuditEntryView) => {
                      Column({ space: 4 }) {
                        Text(entry.summary)
                          .fontSize(13)
                          .fontColor(this.colors().textPrimary)
                          .maxLines(2)
                          .textOverflow({ overflow: TextOverflow.Ellipsis })
                          .width('100%')
                        Text(`${entry.outcome} · ${entry.at.slice(0, 16).replace('T', ' ')}`)
                          .fontSize(11.5)
                          .fontColor(this.colors().textSecondary)
                          .width('100%')
                      }
                      .width('100%')
                      .padding(10)
                      .borderRadius(10)
                      .backgroundColor(this.colors().bubble)
                    },
                    (entry: AuditEntryView) => entry.id,
                  )
                }
              }
              .constraintSize({ maxHeight: 300 })
              .width('100%')
            }
          }
        } else if (this.activeSheet === 'checkpoints') {
          Text(t('checkpointsTitle'))
            .fontSize(17)
            .fontWeight(FontWeight.Bold)
            .fontColor(this.colors().textPrimary)
            .width('100%')
          if (this.loadingCheckpoints) {
            Text(t('loading'))
              .fontSize(13.5)
              .fontColor(this.colors().textSecondary)
              .padding({ top: 14, bottom: 14 })
          } else if (this.checkpoints.length === 0) {
            Text(t('noCheckpointsAvailable'))
              .fontSize(13.5)
              .fontColor(this.colors().textSecondary)
              .padding({ top: 14, bottom: 14 })
          } else {
            Scroll() {
              Column({ space: 8 }) {
                ForEach(
                  this.checkpoints,
                  (cp: CheckpointView) => {
                    Row({ space: 10 }) {
                      Column({ space: 2 }) {
                        Text(cp.label)
                          .fontSize(14)
                          .fontWeight(FontWeight.Medium)
                          .fontColor(this.colors().textPrimary)
                        Text(`${cp.createdAt.slice(0, 16).replace('T', ' ')} · ${t1('changedFilesCountFmt', 'count', cp.fileCount)}`)
                          .fontSize(12)
                          .fontColor(this.colors().textSecondary)
                      }
                      .alignItems(HorizontalAlign.Start)
                      .layoutWeight(1)

                      Button(t('restoreBtn'))
                        .height(30)
                        .fontSize(12)
                        .backgroundColor(this.colors().accentBg)
                        .fontColor(this.colors().accent)
                        .borderRadius(15)
                        .padding({ left: 12, right: 12 })
                        .onClick(async () => {
                          const ok = await PiBotStore.get().restoreCheckpoint(cp.id);
                          this.activeSheet = 'none';
                          this.showToast(ok ? t('toastCheckpointRestored') : t('toastCheckpointRestoreFailed'));
                          if (ok) {
                            PiBotStore.get().loadChatControls(this.conversationId);
                          }
                        })
                    }
                    .width('100%')
                    .padding(12)
                    .borderRadius(12)
                    .backgroundColor(this.colors().bubble)
                  },
                  (cp: CheckpointView) => cp.id,
                )
              }
            }
            .constraintSize({ maxHeight: 320 })
            .width('100%')
          }
        } else if (this.activeSheet === 'folder') {
          Text(t('workFolderLabel'))
            .fontSize(17)
            .fontWeight(FontWeight.Bold)
            .fontColor(this.colors().textPrimary)
            .width('100%')

          Scroll() {
            Column({ space: 6 }) {
              Row({ space: 10 }) {
                PiBotIcon({
                  name: 'home',
                  iconColor: this.colors().textPrimary,
                  iconSize: 18,
                  iconStrokeWidth: 1.8,
                })
                Text(t('botFolderDefault'))
                  .fontSize(15)
                  .fontWeight(this.controls.isHomeFolder ? FontWeight.Bold : FontWeight.Normal)
                  .fontColor(this.colors().textPrimary)
                  .layoutWeight(1)
                if (this.controls.isHomeFolder) {
                  PiBotIcon({
                    name: 'check',
                    iconColor: this.botAccent(),
                    iconSize: 18,
                    iconStrokeWidth: 2.2,
                  })
                }
              }
              .width('100%')
              .padding({ left: 12, right: 12, top: 12, bottom: 12 })
              .borderRadius(12)
              .backgroundColor(this.controls.isHomeFolder ? this.colors().bubble : Color.Transparent)
              .onClick(async () => {
                this.activeSheet = 'none';
                const ok = await PiBotStore.get().setWorkplaceFolder(this.conversationId, 'home');
                if (ok) this.showToast(t('toastSwitchedBotFolder'));
              })

              ForEach(
                this.controls.folders,
                (folder: WorkplaceFolderView) => {
                  Row({ space: 10 }) {
                    PiBotIcon({
                      name: 'folder',
                      iconColor: this.colors().textPrimary,
                      iconSize: 18,
                      iconStrokeWidth: 1.8,
                    })
                    Column({ space: 2 }) {
                      Text(folder.name)
                        .fontSize(15)
                        .fontWeight(
                          this.controls.folderId === folder.id ? FontWeight.Bold : FontWeight.Normal,
                        )
                        .fontColor(this.colors().textPrimary)
                        .maxLines(1)
                        .textOverflow({ overflow: TextOverflow.Ellipsis })
                      if (folder.path) {
                        Text(folder.path)
                          .fontSize(11.5)
                          .fontColor(this.colors().textSecondary)
                          .maxLines(1)
                          .textOverflow({ overflow: TextOverflow.Ellipsis })
                      }
                    }
                    .alignItems(HorizontalAlign.Start)
                    .layoutWeight(1)
                    if (this.controls.folderId === folder.id) {
                      PiBotIcon({
                        name: 'check',
                        iconColor: this.botAccent(),
                        iconSize: 18,
                        iconStrokeWidth: 2.2,
                      })
                    }
                  }
                  .width('100%')
                  .padding({ left: 12, right: 12, top: 10, bottom: 10 })
                  .borderRadius(12)
                  .backgroundColor(
                    this.controls.folderId === folder.id ? this.colors().bubble : Color.Transparent,
                  )
                  .onClick(async () => {
                    this.activeSheet = 'none';
                    const ok = await PiBotStore.get().setWorkplaceFolder(this.conversationId, folder.id);
                    if (ok) this.showToast(t1('toastSwitchedFolder', 'name', folder.name));
                  })
                },
                (folder: WorkplaceFolderView) => folder.id,
              )
            }
          }
          .constraintSize({ maxHeight: 300 })
          .width('100%')
        } else if (this.activeSheet === 'plan') {
          Text(t2('planProgressTitle', 'done', this.planDoneCount(), 'total', this.controls.planItems.length))
            .fontSize(17)
            .fontWeight(FontWeight.Bold)
            .fontColor(this.colors().textPrimary)
            .width('100%')

          if (this.controls.planItems.length === 0) {
            Text(t('noPlanSteps'))
              .fontSize(13.5)
              .fontColor(this.colors().textSecondary)
              .padding({ top: 14, bottom: 14 })
          } else {
            Scroll() {
              Column({ space: 8 }) {
                ForEach(
                  this.controls.planItems,
                  (step: PlanStepView) => {
                    Row({ space: 10 }) {
                      PiBotIcon({
                        name:
                          step.status === 'done'
                            ? 'check'
                            : step.status === 'in_progress'
                              ? 'clock'
                              : 'dot',
                        iconColor:
                          step.status === 'done'
                            ? this.colors().ok
                            : step.status === 'in_progress'
                              ? this.botAccent()
                              : this.colors().textSecondary,
                        iconSize: 16,
                        iconStrokeWidth: 2,
                      })
                      Text(step.title)
                        .fontSize(14)
                        .lineHeight(20)
                        .fontColor(
                          step.status === 'done'
                            ? this.colors().textSecondary
                            : this.colors().textPrimary,
                        )
                        .layoutWeight(1)
                    }
                    .width('100%')
                    .padding({ left: 10, right: 10, top: 8, bottom: 8 })
                    .borderRadius(10)
                    .backgroundColor(this.colors().bubble)
                  },
                  (step: PlanStepView) => `${step.id}_${step.status}`,
                )
              }
            }
            .constraintSize({ maxHeight: 320 })
            .width('100%')
          }
        } else if (this.activeSheet === 'receipt') {
          Text(t('receiptLabel'))
            .fontSize(17)
            .fontWeight(FontWeight.Bold)
            .fontColor(this.colors().textPrimary)
            .width('100%')

          if (this.loadingReceipt) {
            Text(t('loadingReceipt'))
              .fontSize(13.5)
              .fontColor(this.colors().textSecondary)
              .padding({ top: 16, bottom: 16 })
          } else if (!this.activeReceipt) {
            Text(t('noReceiptAvailable'))
              .fontSize(13.5)
              .fontColor(this.colors().textSecondary)
              .padding({ top: 16, bottom: 16 })
          } else {
            Column({ space: 8 }) {
              Row() {
                Text(t('statusFieldLabel'))
                  .fontSize(14)
                  .fontColor(this.colors().textSecondary)
                Blank()
                Text(this.activeReceipt.status)
                  .fontSize(14)
                  .fontWeight(FontWeight.Medium)
                  .fontColor(this.colors().ok)
              }
              .width('100%')

              if (this.activeReceipt.durationMs > 0) {
                Row() {
                  Text(t('durationFieldLabel'))
                    .fontSize(14)
                    .fontColor(this.colors().textSecondary)
                  Blank()
                  Text(`${(this.activeReceipt.durationMs / 1000).toFixed(1)} s`)
                    .fontSize(14)
                    .fontColor(this.colors().textPrimary)
                }
                .width('100%')
              }

              Row() {
                Text(t('toolCallsFieldLabel'))
                  .fontSize(14)
                  .fontColor(this.colors().textSecondary)
                Blank()
                Text(t1('toolCallsCountFmt', 'count', this.activeReceipt.toolCount))
                  .fontSize(14)
                  .fontColor(this.colors().textPrimary)
              }
              .width('100%')

              Row() {
                Text(t('changedFilesFieldLabel'))
                  .fontSize(14)
                  .fontColor(this.colors().textSecondary)
                Blank()
                Text(t1('changedFilesCountFmt', 'count', this.activeReceipt.filesChanged))
                  .fontSize(14)
                  .fontColor(this.colors().textPrimary)
              }
              .width('100%')

              if (this.activeReceipt.tokens > 0) {
                Row() {
                  Text(t('tokenUsageFieldLabel'))
                    .fontSize(14)
                    .fontColor(this.colors().textSecondary)
                  Blank()
                  Text(`${this.activeReceipt.tokens}`)
                    .fontSize(14)
                    .fontColor(this.colors().textPrimary)
                }
                .width('100%')
              }

              if (this.activeReceipt.summary.length > 0) {
                Text(this.activeReceipt.summary)
                  .fontSize(13)
                  .lineHeight(19)
                  .fontColor(this.colors().textSecondary)
                  .width('100%')
                  .padding({ top: 4 })
              }
            }
            .width('100%')
            .padding(14)
            .borderRadius(14)
            .backgroundColor(this.colors().bubble)
          }
        } else if (this.activeSheet === 'changes') {
          Text(t('turnFileChangesTitle'))
            .fontSize(17)
            .fontWeight(FontWeight.Bold)
            .fontColor(this.colors().textPrimary)
            .width('100%')

          if (this.controls.changesFiles.length === 0) {
            Text(t('noTurnFileChanges'))
              .fontSize(13.5)
              .fontColor(this.colors().textSecondary)
              .padding({ top: 14, bottom: 14 })
          } else {
            Scroll() {
              Column({ space: 6 }) {
                ForEach(
                  this.controls.changesFiles,
                  (file: ChangedFileView) => {
                    Column({ space: 6 }) {
                      Row({ space: 8 }) {
                        PiBotIcon({
                          name: 'file',
                          iconColor: this.colors().accent,
                          iconSize: 15,
                          iconStrokeWidth: 1.8,
                        })
                        Text(file.path)
                          .fontSize(13)
                          .fontFamily('monospace')
                          .fontColor(this.colors().textPrimary)
                          .maxLines(1)
                          .textOverflow({ overflow: TextOverflow.Ellipsis })
                          .layoutWeight(1)
                        if (file.additions > 0) {
                          Text(`+${file.additions}`)
                            .fontSize(11.5)
                            .fontWeight(FontWeight.Medium)
                            .fontColor(this.colors().ok)
                        }
                        if (file.deletions > 0) {
                          Text(`-${file.deletions}`)
                            .fontSize(11.5)
                            .fontWeight(FontWeight.Medium)
                            .fontColor(this.colors().danger)
                        }
                      }
                      .width('100%')

                      if (this.diffFilePath === file.path) {
                        if (this.loadingDiff) {
                          Text(t('loadingDiff'))
                            .fontSize(12)
                            .fontColor(this.colors().textSecondary)
                            .width('100%')
                        } else if (this.diffLines.length === 0) {
                          Text(t('noDiffContent'))
                            .fontSize(12)
                            .fontColor(this.colors().textSecondary)
                            .width('100%')
                        } else {
                          Column({ space: 1 }) {
                            ForEach(
                              this.diffLines,
                              (line: string) => {
                                Text(line)
                                  .fontSize(11.5)
                                  .fontFamily('monospace')
                                  .lineHeight(16)
                                  .fontColor(
                                    line.startsWith('+')
                                      ? this.colors().ok
                                      : line.startsWith('-')
                                        ? this.colors().danger
                                        : this.colors().textSecondary,
                                  )
                                  .width('100%')
                              },
                              (line: string, idx: number) => `${idx}_${line.length}`,
                            )
                          }
                          .width('100%')
                          .padding(8)
                          .borderRadius(8)
                          .backgroundColor(this.colors().card)
                        }
                      }
                    }
                    .width('100%')
                    .padding({ left: 10, right: 10, top: 9, bottom: 9 })
                    .borderRadius(10)
                    .backgroundColor(this.colors().bubble)
                    .onClick(() => {
                      this.openFileDiff(file.path);
                    })
                  },
                  (file: ChangedFileView) =>
                    `${file.path}_${this.diffFilePath === file.path}_${this.diffLines.length}`,
                )
              }
            }
            .constraintSize({ maxHeight: 340 })
            .width('100%')
          }
        } else if (this.activeSheet === 'yolo') {
          Row() {
            Column({ space: 4 }) {
              Text(t('yoloModeTitle'))
                .fontSize(17)
                .fontWeight(FontWeight.Bold)
                .fontColor(this.colors().textPrimary)
              Text(t('yoloModeDesc'))
                .fontSize(13)
                .lineHeight(18)
                .fontColor(this.colors().textSecondary)
            }
            .alignItems(HorizontalAlign.Start)
            .layoutWeight(1)

            Toggle({ type: ToggleType.Switch, isOn: this.controls.yoloEnabled })
              .selectedColor(this.colors().approvalsTint.fill)
              .onChange(async (isOn: boolean) => {
                if (isOn !== this.controls.yoloEnabled) {
                  await PiBotStore.get().setYoloEnabled(this.conversationId, isOn);
                  this.showToast(isOn ? t('toastYoloOn') : t('toastYoloOff'));
                }
              })
          }
          .width('100%')
          .padding({ top: 4, bottom: 8 })
        } else if (this.activeSheet === 'plus') {
          Text(t('addAttachmentTitle'))
            .fontSize(17)
            .fontWeight(FontWeight.Bold)
            .fontColor(this.colors().textPrimary)
            .width('100%')

          this.sheetActionRow('image', t('photosAndVideosAction'), () => {
            this.pickPhotos();
          })
          this.sheetActionRow('file', t('pickFileAction'), () => {
            this.pickFiles();
          })
        } else if (this.activeSheet === 'mode') {
          Text(t('sendModeTitle'))
            .fontSize(17)
            .fontWeight(FontWeight.Bold)
            .fontColor(this.colors().textPrimary)
            .width('100%')

          this.modeOptionRow(
            'execute',
            t('execModeLabel'),
            t('chatExecModeDesc'),
            this.controls.mode === 'execute',
          )
          this.modeOptionRow(
            'plan',
            t('planModeLabel'),
            t('chatPlanModeDesc'),
            this.controls.mode === 'plan',
          )
        } else if (this.activeSheet === 'message' && this.selectedMessage) {
          Text(t('messageActionsTitle'))
            .fontSize(17)
            .fontWeight(FontWeight.Bold)
            .fontColor(this.colors().textPrimary)
            .width('100%')

          this.sheetActionRow('copy', t('copyFullTextAction'), () => {
            const txt = this.selectedMessage?.text ?? '';
            this.activeSheet = 'none';
            if (txt) this.copyTextToClipboard(txt);
          })

          if (this.kind === 'bot' && this.selectedMessage.role === 'user' && this.isOnline()) {
            this.sheetActionRow('refresh', t('retryFromMessageAction'), async () => {
              const targetId = this.selectedMessage?.id ?? '';
              this.activeSheet = 'none';
              if (targetId) {
                const ok = await PiBotStore.get().retryFromMessage(this.conversationId, targetId);
                this.showToast(ok ? t('toastResent') : t('toastRetryUnsupported'));
              }
            })
          }
        }
      }
      .width('100%')
      .padding({ left: 18, right: 18, top: 10, bottom: 28 })
      .borderRadius({ topLeft: 22, topRight: 22 })
      .backgroundColor(this.colors().card)
    }
    .width('100%')
    .height('100%')
  }

  @Builder
  private sheetActionRow(icon: string, label: string, onTap: () => void) {
    Row({ space: 12 }) {
      PiBotIcon({
        name: icon,
        iconColor: this.colors().textPrimary,
        iconSize: 19,
        iconStrokeWidth: 1.8,
      })
      Text(label)
        .fontSize(15.5)
        .fontColor(this.colors().textPrimary)
        .layoutWeight(1)
    }
    .width('100%')
    .padding({ left: 12, right: 12, top: 13, bottom: 13 })
    .borderRadius(12)
    .backgroundColor(this.colors().bubble)
    .onClick(onTap)
  }

  @Builder
  private modeOptionRow(
    mode: 'execute' | 'plan',
    title: string,
    desc: string,
    selected: boolean,
  ) {
    Row({ space: 10 }) {
      Column({ space: 3 }) {
        Text(title)
          .fontSize(15)
          .fontWeight(FontWeight.Bold)
          .fontColor(this.colors().textPrimary)
        Text(desc)
          .fontSize(12.5)
          .fontColor(this.colors().textSecondary)
      }
      .alignItems(HorizontalAlign.Start)
      .layoutWeight(1)

      if (selected) {
        PiBotIcon({
          name: 'check',
          iconColor: this.botAccent(),
          iconSize: 18,
          iconStrokeWidth: 2.2,
        })
      }
    }
    .width('100%')
    .padding({ left: 12, right: 12, top: 12, bottom: 12 })
    .borderRadius(12)
    .backgroundColor(selected ? this.colors().bubble : Color.Transparent)
    .border({ width: 1, color: selected ? this.botAccent() : this.colors().border })
    .onClick(async () => {
      this.activeSheet = 'none';
      if (!selected) {
        const ok = await PiBotStore.get().setExecutionMode(this.conversationId, mode);
        if (ok) this.showToast(mode === 'plan' ? t('toastSwitchedToPlan') : t('toastSwitchedToExec'));
      }
    })
  }

  build() {
    Stack({ alignContent: Alignment.Top }) {
      Column() {
        this.navBarBuilder()
        this.controlStripBuilder()

        if (this.messages.length === 0) {
          Column({ space: 12 }) {
            ConversationAvatarView({
              kind: this.kind,
              looks: this.conv?.looks ?? [this.botLook()],
              memberCount: this.conv?.memberCount ?? 1,
              isMain: this.conv?.isMain ?? false,
              avatarSize: 56,
            })
            Text(this.loading ? t('loading') : t('emptyChat'))
              .fontSize(14)
              .fontColor(this.colors().textSecondary)
          }
          .width('100%')
          .layoutWeight(1)
          .justifyContent(FlexAlign.Center)
          .alignItems(HorizontalAlign.Center)
        } else {
          List({ space: 14, scroller: this.listScroller }) {
            if (this.hasMoreHistory) {
              ListItem() {
                Row() {
                  Button(this.loadingOlder ? t('loadingOlderBtn') : t('loadOlderBtn'))
                    .height(30)
                    .fontSize(12)
                    .backgroundColor(this.colors().bubble)
                    .fontColor(this.colors().textSecondary)
                    .borderRadius(15)
                    .padding({ left: 14, right: 14 })
                    .onClick(() => {
                      PiBotStore.get().loadOlderHistory(this.conversationId);
                    })
                }
                .width('100%')
                .justifyContent(FlexAlign.Center)
                .padding({ top: 4, bottom: 4 })
              }
            }

            ForEach(
              this.messages,
              (msg: MessageView) => {
                ListItem() {
                  this.messageRowBuilder(msg)
                }
              },
              (msg: MessageView) =>
                `${msg.id}_${msg.text.length}_${msg.status}_${msg.tools?.length ?? 0}_${this.expandedToolMsgIds.includes(msg.id)}_${this.answeredQuestions[msg.id] ?? ''}`,
            )

            ForEach(
              this.pendingApprovals,
              (approval: ApprovalView) => {
                ListItem() {
                  this.inlineApprovalCardBuilder(approval)
                }
              },
              (approval: ApprovalView) => approval.id,
            )
          }
          .width('100%')
          .padding({ left: 14, right: 14, top: 12, bottom: 12 })
          .layoutWeight(1)
        }

        if (!this.isOnline() && this.offlineDirectReady) {
          Row({ space: 6 }) {
            PiBotIcon({
              name: 'globe',
              iconColor: this.colors().accent,
              iconSize: 13,
              iconStrokeWidth: 1.8,
            })
            Text(t('offlineBannerText'))
              .fontSize(12)
              .fontColor(this.colors().accent)
          }
          .width('100%')
          .justifyContent(FlexAlign.Center)
          .padding({ top: 6, bottom: 6, left: 12, right: 12 })
          .backgroundColor(this.colors().accentBg)
        }

        this.composerBuilder()
      }
      .width('100%')
      .height('100%')
      .backgroundColor(this.colors().bg)

      if (this.toastText.length > 0) {
        Text(this.toastText)
          .fontSize(13)
          .fontColor(this.colors().onTone)
          .backgroundColor('#CC141414')
          .padding({ left: 14, right: 14, top: 8, bottom: 8 })
          .borderRadius(18)
          .margin({ top: 106 })
      }

      if (this.activeSheet !== 'none') {
        this.sheetOverlayBuilder()
      }

      if (this.previewAttName.length > 0) {
        Stack({ alignContent: Alignment.Center }) {
          Column()
            .width('100%')
            .height('100%')
            .backgroundColor('#B3000000')
            .onClick(() => {
              this.previewAttName = '';
              this.previewData = null;
              this.previewError = '';
            })

          Column({ space: 12 }) {
            Row({ space: 10 }) {
              Text(this.previewAttName)
                .fontSize(15.5)
                .fontWeight(FontWeight.Bold)
                .fontColor(this.colors().textPrimary)
                .maxLines(1)
                .textOverflow({ overflow: TextOverflow.Ellipsis })
                .layoutWeight(1)
              Button({ type: ButtonType.Circle }) {
                PiBotIcon({
                  name: 'close',
                  iconColor: this.colors().textPrimary,
                  iconSize: 18,
                  iconStrokeWidth: 2,
                })
              }
              .width(32)
              .height(32)
              .backgroundColor(this.colors().bubble)
              .onClick(() => {
                this.previewAttName = '';
                this.previewData = null;
                this.previewError = '';
              })
            }
            .width('100%')

            if (this.previewLoading) {
              Text(t('loadingPreview'))
                .fontSize(13.5)
                .fontColor(this.colors().textSecondary)
                .padding({ top: 32, bottom: 32 })
            } else if (this.previewError.length > 0) {
              Text(this.previewError)
                .fontSize(13.5)
                .fontColor(this.colors().textSecondary)
                .textAlign(TextAlign.Center)
                .padding({ top: 24, bottom: 24 })
            } else if (this.previewData) {
              if (this.previewData.encoding === 'base64') {
                Image(`data:${this.previewAttMime};base64,${this.previewData.data}`)
                  .width('100%')
                  .constraintSize({ maxHeight: 420 })
                  .objectFit(ImageFit.Contain)
                  .borderRadius(12)
              } else {
                Scroll() {
                  Text(this.previewData.data)
                    .fontSize(12.5)
                    .lineHeight(18)
                    .fontFamily('monospace')
                    .fontColor(this.colors().textPrimary)
                    .width('100%')
                    .copyOption(CopyOptions.LocalDevice)
                }
                .constraintSize({ maxHeight: 380 })
                .width('100%')
                .padding(10)
                .borderRadius(10)
                .backgroundColor(this.colors().bubble)

                Button(t('copyContentBtn'))
                  .width('100%')
                  .height(38)
                  .fontSize(13.5)
                  .backgroundColor(this.botAccent())
                  .fontColor(this.colors().onTone)
                  .borderRadius(19)
                  .onClick(() => {
                    if (this.previewData) {
                      this.copyTextToClipboard(this.previewData.data);
                    }
                  })
              }
            }
          }
          .width('90%')
          .padding(16)
          .borderRadius(20)
          .backgroundColor(this.colors().card)
        }
        .width('100%')
        .height('100%')
      }
    }
    .width('100%')
    .height('100%')
  }
}
