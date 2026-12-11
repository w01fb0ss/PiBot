import { ConfigurationConstant } from '@kit.AbilityKit';
import { pasteboard } from '@kit.BasicServicesKit';
import { router } from '@kit.ArkUI';
import { PiBotStore } from '../core/PiBotStore';
import {
  ApprovalView,
  AttachmentPreviewData,
  AuditEntryView,
  AvatarLookView,
  BackgroundCommandView,
  ChatControlsView,
  CheckpointView,
  ConversationView,
  MessageAttachmentView,
  MessageView,
  QuestionOptionView,
  RunReceiptView,
} from '../core/model/ViewModels';
import { PickedAttachment } from '../adapters/MediaFileShareAdapter';
import { PiBotColors, resolveColors } from '../core/ThemeTokens';
import { t, t1 } from '../core/I18n';
import { ConversationAvatarView } from '../components/PiBotAvatar';
import { PiBotIcon } from '../components/PiBotIcon';
import { resolveBotAccent } from '../core/BotTint';
import { ChatControlStrip } from '../components/chat/ChatControlStrip';
import { ChatInlineApprovalCard } from '../components/chat/ChatInlineApprovalCard';
import { ChatMessageItem } from '../components/chat/ChatMessageItem';
import { ChatComposer } from '../components/chat/ChatComposer';
import { ChatActionSheets } from '../components/chat/ChatActionSheets';
import { ChatInspectionSheets } from '../components/chat/ChatInspectionSheets';
import { AttachmentPreviewModal } from '../components/chat/AttachmentPreviewModal';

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
  @State compactionProgress: string = '';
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

  private isActionSheet(): boolean {
    return (
      this.activeSheet === 'topics' ||
      this.activeSheet === 'more' ||
      this.activeSheet === 'folder' ||
      this.activeSheet === 'yolo' ||
      this.activeSheet === 'plus' ||
      this.activeSheet === 'mode' ||
      this.activeSheet === 'message'
    );
  }

  private isInspectionSheet(): boolean {
    return (
      this.activeSheet === 'plan' ||
      this.activeSheet === 'changes' ||
      this.activeSheet === 'checkpoints' ||
      this.activeSheet === 'run_logs' ||
      this.activeSheet === 'receipt'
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
    this.compactionProgress = this.isOnline()
      ? (store.compactionProgressByConv.get(this.conversationId) ?? '')
      : '';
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
      this.groupMembers = ids.length > 0 ? bots.filter((b) => ids.includes(b.id)) : bots;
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

  private async handleAnswerQuestion(msgId: string, opt: QuestionOptionView): Promise<void> {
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

  private async openCheckpointsSheet(): Promise<void> {
    this.activeSheet = 'checkpoints';
    this.loadingCheckpoints = true;
    this.checkpoints = await PiBotStore.get().listCheckpoints(this.conversationId);
    this.loadingCheckpoints = false;
  }

  private async openRunLogsSheet(): Promise<void> {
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
          this.previewData = { kind: 'text', encoding: 'utf8', data: officeText };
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

  build() {
    Stack({ alignContent: Alignment.Top }) {
      Column() {
        this.navBarBuilder()

        ChatControlStrip({
          conversationId: this.conversationId,
          title: this.title,
          kind: this.kind,
          topicId: this.conv?.topicId ?? '',
          botAccent: this.botAccent(),
          controls: this.controls,
          onOpenSheet: (sheet: 'folder' | 'plan' | 'changes' | 'yolo') => {
            this.activeSheet = sheet;
          },
        })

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
                  ChatMessageItem({
                    msg,
                    kind: this.kind,
                    botAccent: this.botAccent(),
                    botLook: this.botLook(),
                    isOnline: this.isOnline(),
                    toolsExpanded: this.expandedToolMsgIds.includes(msg.id),
                    answeredLabel: this.answeredQuestions[msg.id] ?? '',
                    onToggleTools: (id: string) => this.toggleToolsExpanded(id),
                    onSelectMessage: (m: MessageView) => {
                      this.selectedMessage = m;
                      this.activeSheet = 'message';
                    },
                    onPreviewAttachment: (mid: string, att: MessageAttachmentView) => {
                      this.openAttachmentPreview(mid, att);
                    },
                    onOpenReceipt: (runId: string) => {
                      this.openRunReceipt(runId);
                    },
                    onAnswerQuestion: (mid: string, opt: QuestionOptionView) => {
                      this.handleAnswerQuestion(mid, opt);
                    },
                  })
                }
              },
              (msg: MessageView) =>
                `${msg.id}_${msg.text.length}_${msg.status}_${msg.tools?.length ?? 0}_${this.expandedToolMsgIds.includes(msg.id)}_${this.answeredQuestions[msg.id] ?? ''}`,
            )

            ForEach(
              this.pendingApprovals,
              (approval: ApprovalView) => {
                ListItem() {
                  ChatInlineApprovalCard({
                    approval,
                    onToast: (m: string) => this.showToast(m),
                  })
                }
              },
              (approval: ApprovalView) => approval.id,
            )
          }
          .width('100%')
          .padding({ left: 14, right: 14, top: 12, bottom: 12 })
          .layoutWeight(1)
        }

        if (this.compactionProgress.length > 0) {
          Row({ space: 8 }) {
            LoadingProgress()
              .width(14)
              .height(14)
              .color(this.botAccent())
            Text(
              this.compactionProgress.includes('/')
                ? `${t('toastCompacting')} (${this.compactionProgress})`
                : t('toastCompacting'),
            )
              .fontSize(12)
              .fontColor(this.colors().textPrimary)
              .layoutWeight(1)
            Button(t('cancel'))
              .height(24)
              .fontSize(11.5)
              .padding({ left: 10, right: 10 })
              .borderRadius(12)
              .backgroundColor(this.colors().bubble)
              .fontColor(this.colors().textSecondary)
              .onClick(async () => {
                await PiBotStore.get().cancelCompactTopic(this.conversationId);
                this.showToast(t('toastStopped'));
              })
          }
          .width('100%')
          .padding({ top: 6, bottom: 6, left: 14, right: 14 })
          .backgroundColor(this.colors().card)
          .border({ width: { top: 0.5 }, color: this.colors().border })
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

        ChatComposer({
          kind: this.kind,
          isOnline: this.isOnline(),
          botAccent: this.botAccent(),
          mode: this.controls.mode,
          activeRunId: this.activeRunId,
          sending: this.sending,
          stopping: this.stopping,
          groupMembers: this.groupMembers,
          draftText: $draftText,
          pendingAttachments: $pendingAttachments,
          onOpenPlus: () => {
            this.activeSheet = 'plus';
          },
          onOpenMode: () => {
            this.activeSheet = 'mode';
          },
          onSend: () => {
            this.handleSend();
          },
          onStop: () => {
            this.handleStop();
          },
        })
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

      if (this.isActionSheet()) {
        ChatActionSheets({
          activeSheet: this.activeSheet,
          conversationId: this.conversationId,
          title: this.title,
          kind: this.kind,
          isOnline: this.isOnline(),
          botAccent: this.botAccent(),
          controls: this.controls,
          selectedMessage: this.selectedMessage,
          onClose: () => {
            this.activeSheet = 'none';
          },
          onSwitchSheet: (sheet: string) => {
            this.activeSheet = sheet as ActiveSheet;
          },
          onOpenCheckpoints: () => {
            this.openCheckpointsSheet();
          },
          onOpenRunLogs: () => {
            this.openRunLogsSheet();
          },
          onPickPhotos: () => {
            this.pickPhotos();
          },
          onPickFiles: () => {
            this.pickFiles();
          },
          onCopyText: (txt: string) => {
            this.copyTextToClipboard(txt);
          },
          onToast: (m: string) => this.showToast(m),
        })
      }

      if (this.isInspectionSheet()) {
        ChatInspectionSheets({
          activeSheet: this.activeSheet,
          conversationId: this.conversationId,
          botAccent: this.botAccent(),
          controls: this.controls,
          checkpoints: this.checkpoints,
          loadingCheckpoints: this.loadingCheckpoints,
          bgCommands: this.bgCommands,
          auditEntries: this.auditEntries,
          loadingRunLogs: this.loadingRunLogs,
          activeReceipt: this.activeReceipt,
          loadingReceipt: this.loadingReceipt,
          diffFilePath: this.diffFilePath,
          diffLines: this.diffLines,
          loadingDiff: this.loadingDiff,
          onClose: () => {
            this.activeSheet = 'none';
          },
          onOpenFileDiff: (fp: string) => {
            this.openFileDiff(fp);
          },
          onToast: (m: string) => this.showToast(m),
        })
      }

      if (this.previewAttName.length > 0) {
        AttachmentPreviewModal({
          attName: this.previewAttName,
          attMime: this.previewAttMime,
          loading: this.previewLoading,
          previewData: this.previewData,
          previewError: this.previewError,
          botAccent: this.botAccent(),
          onClose: () => {
            this.previewAttName = '';
            this.previewData = null;
            this.previewError = '';
          },
          onCopy: (txt: string) => this.copyTextToClipboard(txt),
        })
      }
    }
    .width('100%')
    .height('100%')
  }
}
