import { common, ConfigurationConstant } from '@kit.AbilityKit';
import { backgroundTaskManager } from '@kit.BackgroundTasksKit';
import { connection } from '@kit.NetworkKit';
import { hilog } from '@kit.PerformanceAnalysisKit';
import { AssetSecureStoreAdapter } from '../adapters/AssetSecureStoreAdapter';
import { ArkDataSqliteAdapter } from '../adapters/ArkDataSqliteAdapter';
import { CryptoAdapter } from '../adapters/CryptoAdapter';
import { UserAuthAdapter } from '../adapters/UserAuthAdapter';
import { NetworkAdapter } from '../adapters/NetworkAdapter';
import { ScanAdapter } from '../adapters/ScanAdapter';
import { PushLiveViewAdapter } from '../adapters/PushLiveViewAdapter';
import { MediaFileShareAdapter, PickedAttachment } from '../adapters/MediaFileShareAdapter';
import { SmsUnsupportedAdapter } from '../adapters/SmsUnsupportedAdapter';
import { WebRtcAdapter } from '../adapters/WebRtcAdapter';
import {
  connectEncryptedSession,
  DecodedPairingInfo,
  EncryptedSessionHandle,
  PairWithDesktopResult,
} from './pibot_link_bundle';
import { getLanguage, setLanguage, t } from './I18n';
import {
  PairedComputerView,
  AvatarLookView,
  ConversationView,
  AttachmentPreviewData,
  MessageView,
  HeldPlanView,
  LanguagePackEntryView,
  RunReceiptView,
  ChatControlsView,
  PhoneDraftReviewView,
  BackgroundCommandView,
  AuditEntryView,
  ApprovalView,
  ApprovalResolveOptions,
  RecordItemView,
  RoutineProposalView,
  GroupEvidenceItemView,
  CheckpointView,
  TaskRunView,
  TodoView,
  SharedIncomingPayload,
  OfflineLedgerEntry,
} from './model/ViewModels';
import {
  AppAboutResult,
  SessionUpdateRpcParams,
  OfflineManifestData,
  QueuedTodoOp,
  PendingOfflineTurn,
} from './model/RpcTypes';
import {
  KEY_COMPUTERS,
  KEY_ACTIVE_COMPUTER,
  KEY_TODOS,
  KEY_TODO_QUEUE,
  KEY_CONVERSATIONS,
  KEY_OUTBOX,
  KEY_OFFLINE_MANIFEST,
  KEY_OFFLINE_LEDGER,
  KEY_OFFLINE_UPLOADS,
  KEY_NOTIFY_ENABLED,
  KEY_LANGUAGE_PREF,
  KEY_APPEARANCE_PREF,
  KEY_PHONE_PHOTOS_PREFIX,
  KEY_HISTORY_PREFIX,
  SECRET_CRED_PREFIX,
} from './model/StoreKeys';
import { StoreContext } from './services/StoreContext';
import { TodoService } from './services/TodoService';
import { OfflineService } from './services/OfflineService';
import { ApprovalTaskService } from './services/ApprovalTaskService';
import { ChatControlsService } from './services/ChatControlsService';
import { ChatInspectionService } from './services/ChatInspectionService';
import { ChatSyncService } from './services/ChatSyncService';
import { DesktopEventHandler } from './services/DesktopEventHandler';
import { DesktopSyncService } from './services/DesktopSyncService';
import { BootstrapPairingService } from './services/BootstrapPairingService';
import { TaskService } from './services/TaskService';
import { RecordsSyncService } from './services/RecordsSyncService';
import { LanguagePackService } from './services/LanguagePackService';


export class PiBotStore implements StoreContext {
  private static instance: PiBotStore | null = null;

  readonly secureStore: AssetSecureStoreAdapter;
  readonly sqlite: ArkDataSqliteAdapter;
  readonly crypto: CryptoAdapter;
  readonly userAuth: UserAuthAdapter;
  readonly network: NetworkAdapter;
  readonly scanner: ScanAdapter;
  readonly pushLiveView: PushLiveViewAdapter;
  readonly mediaFiles: MediaFileShareAdapter;
  readonly sms: SmsUnsupportedAdapter;
  readonly webrtc: WebRtcAdapter;

  private readonly appContext: common.UIAbilityContext;
  session: EncryptedSessionHandle | null = null;
  private listeners: Array<() => void> = [];
  private backgroundTimer: number = -1;
  private suspendDelayId: number = -1;
  private isForeground: boolean = true;
  private pushToken: string | null = null;
  private connectSeq: number = 0;
  private reconnectTimer: number = -1;
  private reconnectAttempt: number = 0;
  private netCon: connection.NetConnection | null = null;

  computers: Array<PairedComputerView> = [];
  activeComputerId: string | null = null;
  connectionPath: 'offline' | 'connecting' | 'lan' | 'punched' | 'direct' | 'relay' = 'offline';
  lastError: string = '';
  lanDiag: string = '';
  conversations: Array<ConversationView> = [];
  messagesByConv: Map<string, Array<MessageView>> = new Map();
  activeRunIdByConv: Map<string, string> = new Map();
  compactionProgressByConv: Map<string, string> = new Map();
  hasMoreHistoryByConv: Map<string, boolean> = new Map();
  controlsByConv: Map<string, ChatControlsView> = new Map();
  activeConversationId: string | null = null;
  loadingHistoryConvId: string | null = null;
  loadingOlderConvId: string | null = null;
  approvals: Array<ApprovalView> = [];
  routineProposals: Array<RoutineProposalView> = [];
  heldPlans: Array<HeldPlanView> = [];
  desktopVersion: string = '';
  lastRttMs: number = -1;
  supportsRoutineProposals: boolean = false;
  supportsGroupEvidence: boolean = false;
  supportsRelayReason: boolean = false;
  supportsEndpointCapabilities: boolean = false;
  private lastEventStreamId: string = '';
  lastEventSeq: number = 0;
  tasks: Array<TaskRunView> = [];
  routinesPausedUntil: string | null = null;
  nextRoutineName: string = '';
  nextRoutineAt: string = '';
  todos: Array<TodoView> = [];
  todosSyncedAt: string = '';
  todosUndatedCount: number = 0;
  records: Array<RecordItemView> = [];
  recordsSyncedAt: string = '';
  notificationsEnabled: boolean = true;
  pushAvailability: 'ready' | 'unconfigured' | 'unsupported' = 'unconfigured';
  pushRegistered: boolean = false;
  languagePref: 'system' | 'zh' | 'en' = 'system';
  languagePacks: Array<LanguagePackEntryView> = [];
  activeLanguagePackLocale: string = '';
  appearancePref: 'system' | 'light' | 'dark' = 'system';
  pendingShare: SharedIncomingPayload | null = null;
  offlineManifest: OfflineManifestData | null = null;
  offlineLedger: Array<OfflineLedgerEntry> = [];
  todoQueue: Array<QueuedTodoOp> = [];
  pendingOfflineUploads: Array<PendingOfflineTurn> = [];

  private readonly todoSvc: TodoService;
  private readonly offlineSvc: OfflineService;
  private readonly approvalTaskSvc: ApprovalTaskService;
  private readonly chatControlsSvc: ChatControlsService;
  private readonly chatInspectionSvc: ChatInspectionService;
  private readonly chatSyncSvc: ChatSyncService;
  private readonly eventHandler: DesktopEventHandler;
  private readonly desktopSyncSvc: DesktopSyncService;
  private readonly bootstrapPairingSvc: BootstrapPairingService;
  private readonly taskSvc: TaskService;
  private readonly recordsSyncSvc: RecordsSyncService;
  private readonly languagePackSvc: LanguagePackService;

  private constructor(context: common.UIAbilityContext) {
    this.appContext = context;
    this.secureStore = new AssetSecureStoreAdapter();
    this.sqlite = new ArkDataSqliteAdapter(context);
    this.crypto = new CryptoAdapter();
    this.userAuth = new UserAuthAdapter();
    this.network = new NetworkAdapter(context);
    this.scanner = new ScanAdapter(context);
    this.pushLiveView = new PushLiveViewAdapter();
    this.mediaFiles = new MediaFileShareAdapter(context);
    this.sms = new SmsUnsupportedAdapter();
    this.webrtc = new WebRtcAdapter();
    this.todoSvc = new TodoService(this);
    this.offlineSvc = new OfflineService(this);
    this.approvalTaskSvc = new ApprovalTaskService(this);
    this.chatControlsSvc = new ChatControlsService(this);
    this.chatInspectionSvc = new ChatInspectionService(this);
    this.chatSyncSvc = new ChatSyncService(this);
    this.eventHandler = new DesktopEventHandler(this);
    this.desktopSyncSvc = new DesktopSyncService(this);
    this.bootstrapPairingSvc = new BootstrapPairingService(this);
    this.taskSvc = new TaskService(this);
    this.recordsSyncSvc = new RecordsSyncService(this);
    this.languagePackSvc = new LanguagePackService(this);
  }

  static init(context: common.UIAbilityContext): PiBotStore {
    if (!PiBotStore.instance) {
      PiBotStore.instance = new PiBotStore(context);
    }
    return PiBotStore.instance;
  }

  static get(): PiBotStore {
    if (!PiBotStore.instance) {
      throw new Error('PiBotStore_not_initialized');
    }
    return PiBotStore.instance;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.push(listener);
    return () => {
      const idx = this.listeners.indexOf(listener);
      if (idx >= 0) this.listeners.splice(idx, 1);
    };
  }

  notify(): void {
    // Copy so a listener that unsubscribes during the callback does not skip the next one.
    for (const fn of [...this.listeners]) fn();
  }

  private cancelReconnect(): void {
    if (this.reconnectTimer >= 0) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = -1;
    }
  }

  private scheduleReconnect(reason: string): void {
    this.cancelReconnect();
    if (!this.isForeground || !this.activeComputerId || this.session) return;
    const delays: Array<number> = [1500, 3000, 5000, 10000, 15000];
    const idx = Math.min(this.reconnectAttempt, delays.length - 1);
    const delayMs = delays[idx];
    this.reconnectAttempt++;
    hilog.info(
      0x0000,
      'PiBotLink',
      'reconnect.scheduled attempt=%{public}d delayMs=%{public}d reason=%{public}s',
      this.reconnectAttempt,
      delayMs,
      reason,
    );
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = -1;
      if (this.isForeground && this.activeComputerId && !this.session) {
        this.connectActive();
      }
    }, delayMs);
  }

  registerNetMonitor(): void {
    if (this.netCon) return;
    try {
      const con = connection.createNetConnection();
      this.netCon = con;
      con.register(() => {
        hilog.info(0x0000, 'PiBotLink', 'net.monitor.registered');
      });
      con.on('netAvailable', () => {
        hilog.info(0x0000, 'PiBotLink', 'net.available path=%{public}s', this.connectionPath);
        if (this.isForeground && this.activeComputerId && !this.session && this.connectionPath === 'offline') {
          this.reconnectAttempt = 0;
          this.cancelReconnect();
          this.connectActive();
        }
      });
      con.on('netUnavailable', () => {
        hilog.info(0x0000, 'PiBotLink', 'net.unavailable');
      });
    } catch (err) {
      hilog.warn(0x0000, 'PiBotLink', 'net.monitor.failed %{public}s', String(err));
    }
  }

  async connectActive(): Promise<void> {
    this.cancelReconnect();
    const seq = ++this.connectSeq;
    if (this.session) {
      this.session.close();
      this.session = null;
    }
    const target = this.computers.find((c) => c.id === this.activeComputerId);
    if (!target) {
      this.connectionPath = 'offline';
      this.notify();
      return;
    }

    const credJson = await this.secureStore.get(`${SECRET_CRED_PREFIX}${target.id}`);
    if (seq !== this.connectSeq) return;
    if (!credJson) {
      this.connectionPath = 'offline';
      this.lastError = 'missing_credential';
      this.notify();
      return;
    }

    this.connectionPath = 'connecting';
    this.lastError = '';
    this.notify();

    try {
      const handle = await connectEncryptedSession(
        credJson,
        (url: string) => this.network.connectWebSocket(url),
        (length: number) => this.crypto.randomBytes(length),
        (eventName: string, payloadJson: string, seq?: number) => {
          this.handleDesktopEvent(eventName, payloadJson, seq);
        },
        (reason: string) => {
          if (this.session === handle) {
            hilog.warn(0x0000, 'PiBotLink', 'session.closed reason=%{public}s', reason);
            this.session = null;
            this.connectionPath = 'offline';
            this.notify();
            this.scheduleReconnect(reason || 'closed');
          }
        },
        (msg: string) => {
          hilog.info(0x0000, 'PiBotLink', 'engine %{public}s', msg);
          this.lanDiag = msg;
          this.notify();
        },
        (stunUrl?: string) => this.webrtc.createPeer(stunUrl),
        (newPath: 'lan' | 'punched' | 'direct' | 'relay') => {
          if (this.session === handle || seq === this.connectSeq) {
            this.connectionPath = newPath;
            hilog.info(0x0000, 'PiBotLink', 'path.changed path=%{public}s', newPath);
            this.notify();
          }
        },
      );
      if (seq !== this.connectSeq || !this.isForeground) {
        handle.close();
        return;
      }
      this.session = handle;
      this.reconnectAttempt = 0;
      this.cancelReconnect();
      this.supportsRoutineProposals = handle.supportsRoutineProposals;
      this.supportsGroupEvidence = handle.supportsGroupEvidence;
      this.supportsRelayReason = handle.supportsRelayReason;
      this.supportsEndpointCapabilities = handle.supportsEndpointCapabilities;
      if (handle.eventStreamId && handle.eventStreamId === this.lastEventStreamId && this.lastEventSeq > 0) {
        try {
          const replayed = await handle.resumeEvents(this.lastEventSeq);
          hilog.info(0x0000, 'PiBotLink', 'events.resumed count=%{public}d afterSeq=%{public}d', replayed, this.lastEventSeq);
        } catch (resumeErr) {
          hilog.warn(0x0000, 'PiBotLink', 'events.resume.failed %{public}s', String(resumeErr));
          this.lastEventSeq = handle.eventStreamSeq ?? 0;
        }
      } else {
        this.lastEventStreamId = handle.eventStreamId ?? '';
        this.lastEventSeq = handle.eventStreamSeq ?? 0;
      }
      // Read desktop version via app.about (best-effort, non-blocking).
      handle
        .callJson('app.about')
        .then((aboutRaw: string) => {
          const about = JSON.parse(aboutRaw) as AppAboutResult;
          if (about && typeof about.version === 'string' && about.version.length > 0) {
            this.desktopVersion = about.version;
            this.notify();
          }
        })
        .catch(() => {});
      if (this.connectionPath === 'connecting' || this.connectionPath === 'offline') {
        this.connectionPath = handle.path === 'lan' ? 'lan' : 'relay';
      }
      if (handle.path === 'lan') {
        this.lanDiag = 'lan.ok';
      } else if (!this.lanDiag) {
        this.lanDiag = `relay (lanHints=${handle.lanAddresses.length})`;
      }
      hilog.info(
        0x0000,
        'PiBotLink',
        'session.connected path=%{public}s desktop=%{public}s id=%{public}s lanHints=%{public}d',
        this.connectionPath,
        handle.desktopName,
        handle.desktopId,
        handle.lanAddresses.length,
      );
      if (handle.lanAddresses.length > 0) {
        await this.saveLanHints(target.id, credJson, handle.lanAddresses);
      }
      // Update computer display name from real desktop identity if available.
      if (handle.desktopName && handle.desktopName !== target.name) {
        this.computers = this.computers.map((c) =>
          c.id === target.id
            ? { id: c.id, name: handle.desktopName, relay: c.relay, safetyCode: c.safetyCode }
            : c,
        );
        await this.sqlite.put(KEY_COMPUTERS, JSON.stringify(this.computers));
      }
      this.notify();
      // Register push in background so it never delays conversation list loading.
      this.registerHarmonyPush();
      this.refreshOfflineManifest();
      await this.uploadPendingOfflineChats();
      await this.drainQueuedTodos();
      this.drainQueuedMessages();
      await this.refreshDesktopState();
      // Background prefetch top conversations' histories (aligned with BackgroundSync / conversation-sync.ts)
      this.prefetchRecentHistories(handle);
    } catch (err) {
      if (seq !== this.connectSeq) return;
      this.session = null;
      this.connectionPath = 'offline';
      this.lastError = err instanceof Error ? err.message : String(err);
      hilog.error(0x0000, 'PiBotLink', 'session.connect.failed %{public}s', this.lastError);
      this.notify();
      this.scheduleReconnect('connect_failed');
    }
  }

  setActiveConversation(conversationId: string | null): void {
    this.activeConversationId = conversationId;
  }


  /**
   * Tells the desktop whether this phone is on screen and which push token (if any) to use.
   * With notifications off the token is cleared (`null`) so the desktop stops pushing here.
   */
  private async sendSessionUpdate(foreground: boolean): Promise<boolean> {
    if (!this.session) return false;
    const params: SessionUpdateRpcParams = {
      foreground,
      language: getLanguage(),
    };
    if (!this.notificationsEnabled) {
      params.pushToken = null;
    } else if (this.pushToken) {
      params.pushToken = this.pushToken;
    }
    try {
      await this.session.callJson('remote.session.update', JSON.stringify(params));
      return true;
    } catch (err) {
      hilog.warn(0x0000, 'PiBotLink', 'session.update.failed %{public}s', String(err));
      return false;
    }
  }

  private async registerHarmonyPush(): Promise<void> {
    if (!this.session) {
      this.pushRegistered = false;
      this.notify();
      return;
    }
    if (!this.notificationsEnabled) {
      await this.sendSessionUpdate(this.isForeground);
      this.pushRegistered = false;
      this.notify();
      return;
    }
    const token = await this.pushLiveView.getPushToken();
    this.pushToken = token;
    if (!token) {
      this.pushAvailability = 'unconfigured';
      this.pushRegistered = false;
      await this.sendSessionUpdate(this.isForeground);
      this.notify();
      return;
    }
    this.pushAvailability = 'ready';
    this.pushRegistered = await this.sendSessionUpdate(this.isForeground);
    this.notify();
  }

  async setNotificationsEnabled(enabled: boolean): Promise<void> {
    this.notificationsEnabled = enabled;
    await this.sqlite.put(KEY_NOTIFY_ENABLED, enabled ? '1' : '0');
    if (enabled) {
      await this.registerHarmonyPush();
    } else {
      // Clear the token on the desktop too, not only the local switch.
      await this.sendSessionUpdate(this.isForeground);
      this.pushRegistered = false;
      this.notify();
    }
  }

  private resolveSystemLanguage(): 'zh' | 'en' {
    const sys = (AppStorage.get<string>('systemLanguage') ?? 'zh').toLowerCase();
    return sys.startsWith('en') ? 'en' : 'zh';
  }

  applyLanguagePref(): void {
    const resolved: 'zh' | 'en' =
      this.languagePref === 'system' ? this.resolveSystemLanguage() : this.languagePref;
    setLanguage(resolved);
  }

  refreshSystemLanguage(): void {
    this.applyLanguagePref();
    this.notify();
  }

  async setLanguagePref(pref: 'system' | 'zh' | 'en'): Promise<void> {
    this.languagePref = pref;
    await this.languagePackSvc.clearActivePack();
    this.applyLanguagePref();
    this.notify();
    await this.sqlite.put(KEY_LANGUAGE_PREF, pref);
  }

  async selectLanguagePack(locale: string): Promise<boolean> {
    return this.languagePackSvc.activateLanguagePack(locale);
  }

  applyAppearancePref(): void {
    const sysMode =
      AppStorage.get<number>('systemColorMode') ?? ConfigurationConstant.ColorMode.COLOR_MODE_LIGHT;
    const targetMode =
      this.appearancePref === 'light'
        ? ConfigurationConstant.ColorMode.COLOR_MODE_LIGHT
        : this.appearancePref === 'dark'
          ? ConfigurationConstant.ColorMode.COLOR_MODE_DARK
          : sysMode;
    AppStorage.setOrCreate<number>('colorMode', targetMode);
    try {
      const appMode =
        this.appearancePref === 'light'
          ? ConfigurationConstant.ColorMode.COLOR_MODE_LIGHT
          : this.appearancePref === 'dark'
            ? ConfigurationConstant.ColorMode.COLOR_MODE_DARK
            : ConfigurationConstant.ColorMode.COLOR_MODE_NOT_SET;
      this.appContext.getApplicationContext().setColorMode(appMode);
    } catch {
      // Best-effort system color mode sync.
    }
  }

  async setAppearancePref(pref: 'system' | 'light' | 'dark'): Promise<void> {
    this.appearancePref = pref;
    this.applyAppearancePref();
    this.notify();
    await this.sqlite.put(KEY_APPEARANCE_PREF, pref);
  }

  async selectComputer(computerId: string): Promise<void> {
    if (this.activeComputerId === computerId && this.session) return;
    this.activeComputerId = computerId;
    await this.sqlite.put(KEY_ACTIVE_COMPUTER, computerId);
    this.notify();
    // Connect in background so PairingPage navigates to Index immediately (~30ms instead of blocking ~5s).
    this.connectActive();
  }

  async callRpcJson(method: string, paramsJson: string): Promise<string | null> {
    if (!this.session) return null;
    return await this.session.callJson(method, paramsJson);
  }

  async authenticateUser(reason: string): Promise<boolean> {
    const auth = await this.userAuth.authenticate(reason);
    return auth.verified;
  }

  async isPhotosEnabled(computerId: string): Promise<boolean> {
    return (await this.sqlite.get(`${KEY_PHONE_PHOTOS_PREFIX}${computerId}`)) === '1';
  }

  async setPhotosEnabled(computerId: string, enabled: boolean): Promise<void> {
    await this.sqlite.put(`${KEY_PHONE_PHOTOS_PREFIX}${computerId}`, enabled ? '1' : '0');
    this.notify();
  }

  // Phone data (photos / SMS) is not reported to the desktop: this client has no handler for
  // the desktop's read requests yet, and the protocol has no HarmonyOS platform value.



  // --- Delegated domain service facades ---
  async bootstrap(): Promise<void> { return this.bootstrapPairingSvc.bootstrap(); }
  decodeQrPreview(qr: string): DecodedPairingInfo { return this.bootstrapPairingSvc.decodeQrPreview(qr); }
  async performRealPairing(qr: string, onProgress?: (stage: string) => void): Promise<PairWithDesktopResult> { return this.bootstrapPairingSvc.performRealPairing(qr, onProgress); }
  async confirmPairing(computer: PairedComputerView, credentialJson: string): Promise<void> { return this.bootstrapPairingSvc.confirmPairing(computer, credentialJson); }
  async unpairComputer(computerId: string): Promise<void> { return this.bootstrapPairingSvc.unpairComputer(computerId); }
  async refreshDesktopState(): Promise<void> { return this.desktopSyncSvc.refreshDesktopState(); }
  private async saveLanHints(computerId: string, credJson: string, lanAddresses: Array<string>): Promise<void> { return this.desktopSyncSvc.saveLanHints(computerId, credJson, lanAddresses); }
  async measureLinkRtt(): Promise<number> { return this.desktopSyncSvc.measureLinkRtt(); }
  async refreshApprovals(): Promise<void> { return this.approvalTaskSvc.refreshApprovals(); }
  async abortTaskRun(runId: string): Promise<boolean> { return this.approvalTaskSvc.abortTaskRun(runId); }
  async refreshHeldPlans(): Promise<void> { return this.approvalTaskSvc.refreshHeldPlans(); }
  async chooseHeldPlan(plan: HeldPlanView, choice: 'continue' | 'new_plan' | 'stop'): Promise<string | null> { return this.approvalTaskSvc.chooseHeldPlan(plan, choice); }
  async readRunReceipt(runId: string): Promise<RunReceiptView | null> { return this.approvalTaskSvc.readRunReceipt(runId); }
  async refreshRoutineProposals(): Promise<void> { return this.approvalTaskSvc.refreshRoutineProposals(); }
  async resolveRoutineProposal(proposal: RoutineProposalView, accept: boolean): Promise<boolean> { return this.approvalTaskSvc.resolveRoutineProposal(proposal, accept); }
  async listGroupEvidence(groupId: string, workflowRunId: string, stepId: string): Promise<Array<GroupEvidenceItemView>> { return this.approvalTaskSvc.listGroupEvidence(groupId, workflowRunId, stepId); }
  async fetchApprovalPhoneReview(approvalId: string): Promise<PhoneDraftReviewView | null> { return this.approvalTaskSvc.fetchApprovalPhoneReview(approvalId); }
  async readGroupEvidenceThumbnail(groupId: string, workflowRunId: string, stepId: string, id: string): Promise<string | null> { return this.approvalTaskSvc.readGroupEvidenceThumbnail(groupId, workflowRunId, stepId, id); }
  async resolveGroupWorkflow(groupId: string, workflowRunId: string, stepId: string, action: 'retry' | 'skip' | 'accept'): Promise<boolean> { return this.approvalTaskSvc.resolveGroupWorkflow(groupId, workflowRunId, stepId, action); }
  async decideApproval(approval: ApprovalView, decision: 'allow' | 'deny' | 'allow_remember', options?: ApprovalResolveOptions): Promise<boolean> { return this.approvalTaskSvc.decideApproval(approval, decision, options); }
  async refreshTasks(): Promise<void> { return this.taskSvc.refreshTasks(); }
  async runRoutineNow(routineId: string): Promise<void> { return this.taskSvc.runRoutineNow(routineId); }
  async pauseAllRoutines(hours: number): Promise<void> { return this.taskSvc.pauseAllRoutines(hours); }
  async resumeAllRoutines(): Promise<void> { return this.taskSvc.resumeAllRoutines(); }
  async loadCachedRecords(): Promise<void> { return this.recordsSyncSvc.loadCachedRecords(); }
  async syncRecords(): Promise<boolean> { return this.recordsSyncSvc.syncRecords(); }
  async loadCachedLanguagePacks(): Promise<void> { return this.languagePackSvc.loadCachedLanguagePacks(); }
  async refreshLanguagePacks(): Promise<void> { return this.languagePackSvc.refreshLanguagePacks(); }

  async refreshTodos(month?: string): Promise<void> { return this.todoSvc.refreshTodos(month); }
  async drainQueuedTodos(): Promise<void> { return this.todoSvc.drainQueuedTodos(); }
  async addTodo(title: string, date: string = '', time: string = '', endDate: string = '', color: string = 'apricot', sticker: string = ''): Promise<void> { return this.todoSvc.addTodo(title, date, time, endDate, color, sticker); }
  async updateTodo(id: string, title: string, date: string, time: string, endDate: string, color: string, sticker: string): Promise<void> { return this.todoSvc.updateTodo(id, title, date, time, endDate, color, sticker); }
  async toggleTodo(id: string): Promise<void> { return this.todoSvc.toggleTodo(id); }
  async deleteTodo(id: string): Promise<void> { return this.todoSvc.deleteTodo(id); }

  async clearOfflineSecrets(): Promise<void> { return this.offlineSvc.clearOfflineSecrets(); }
  async refreshOfflineManifest(): Promise<void> { return this.offlineSvc.refreshOfflineManifest(); }
  canReplyOffline(botId: string): boolean { return this.offlineSvc.canReplyOffline(botId); }
  async sendOfflineDirectReply(botId: string, prompt: string): Promise<void> { return this.offlineSvc.sendOfflineDirectReply(botId, prompt); }
  async uploadPendingOfflineChats(): Promise<void> { return this.offlineSvc.uploadPendingOfflineChats(); }

  async loadConversationPreviews(): Promise<void> { return this.chatSyncSvc.loadConversationPreviews(); }
  private async prefetchRecentHistories(session: EncryptedSessionHandle): Promise<void> { return this.chatSyncSvc.prefetchRecentHistories(session); }
  async loadHistory(conversationId: string): Promise<void> { return this.chatSyncSvc.loadHistory(conversationId); }
  async loadOlderHistory(conversationId: string): Promise<boolean> { return this.chatSyncSvc.loadOlderHistory(conversationId); }
  async sendMessage(conversationId: string, text: string, attachments: Array<PickedAttachment> = []): Promise<void> { return this.chatSyncSvc.sendMessage(conversationId, text, attachments); }
  async drainQueuedMessages(): Promise<void> { return this.chatSyncSvc.drainQueuedMessages(); }
  async markConversationRead(conversationId: string): Promise<void> { return this.chatSyncSvc.markConversationRead(conversationId); }
  private handleDesktopEvent(eventName: string, payloadJson: string, seq?: number): void { this.eventHandler.handleDesktopEvent(eventName, payloadJson, seq); }

  getChatControls(conversationId: string): ChatControlsView { return this.chatControlsSvc.getChatControls(conversationId); }
  async loadChatControls(conversationId: string): Promise<void> { return this.chatControlsSvc.loadChatControls(conversationId); }
  async switchTopic(conversationId: string, topicId: string): Promise<boolean> { return this.chatControlsSvc.switchTopic(conversationId, topicId); }
  async createTopic(conversationId: string): Promise<boolean> { return this.chatControlsSvc.createTopic(conversationId); }
  async setWorkplaceFolder(conversationId: string, folderId: string): Promise<boolean> { return this.chatControlsSvc.setWorkplaceFolder(conversationId, folderId); }
  async setExecutionMode(conversationId: string, mode: 'execute' | 'plan'): Promise<boolean> { return this.chatControlsSvc.setExecutionMode(conversationId, mode); }
  async setYoloEnabled(conversationId: string, enabled: boolean): Promise<boolean> { return this.chatControlsSvc.setYoloEnabled(conversationId, enabled); }
  async stopRun(conversationId: string): Promise<boolean> { return this.chatControlsSvc.stopRun(conversationId); }
  async compactTopic(conversationId: string): Promise<boolean> { return this.chatControlsSvc.compactTopic(conversationId); }
  async cancelCompactTopic(conversationId: string): Promise<boolean> { return this.chatControlsSvc.cancelCompactTopic(conversationId); }
  async retryFromMessage(conversationId: string, messageId: string): Promise<boolean> { return this.chatControlsSvc.retryFromMessage(conversationId, messageId); }
  async answerQuestion(conversationId: string, messageId: string, optionId: string): Promise<boolean> { return this.chatControlsSvc.answerQuestion(conversationId, messageId, optionId); }

  async readAttachmentPreview(messageId: string, attachmentId: string): Promise<AttachmentPreviewData | null> { return this.chatInspectionSvc.readAttachmentPreview(messageId, attachmentId); }
  async readFileDiff(conversationId: string, filePath: string): Promise<Array<string>> { return this.chatInspectionSvc.readFileDiff(conversationId, filePath); }
  async listCheckpoints(conversationId: string): Promise<Array<CheckpointView>> { return this.chatInspectionSvc.listCheckpoints(conversationId); }
  async previewOfficeAttachment(attachmentId: string): Promise<string | null> { return this.chatInspectionSvc.previewOfficeAttachment(attachmentId); }
  async listBackgroundCommands(botId: string): Promise<Array<BackgroundCommandView>> { return this.chatInspectionSvc.listBackgroundCommands(botId); }
  async listAuditEntries(botId?: string): Promise<Array<AuditEntryView>> { return this.chatInspectionSvc.listAuditEntries(botId); }
  async restoreCheckpoint(checkpointId: string): Promise<boolean> { return this.chatInspectionSvc.restoreCheckpoint(checkpointId); }


  dispose(): void {
    this.cancelReconnect();
    this.cancelBackgroundSuspendDelay();
    if (this.netCon) {
      const con = this.netCon;
      this.netCon = null;
      try {
        con.unregister(() => {});
      } catch {
        // Ignore if network monitor already unregistered.
      }
    }
    if (this.session) {
      this.session.close();
      this.session = null;
    }
  }

  private cancelBackgroundSuspendDelay(): void {
    if (this.backgroundTimer >= 0) {
      clearTimeout(this.backgroundTimer);
      this.backgroundTimer = -1;
    }
    if (this.suspendDelayId >= 0) {
      const id = this.suspendDelayId;
      this.suspendDelayId = -1;
      try {
        backgroundTaskManager.cancelSuspendDelay(id);
      } catch {
        // Ignore if system already expired the delay handle.
      }
    }
  }

  private disconnectForBackground(reason: string): void {
    this.cancelBackgroundSuspendDelay();
    if (this.session) {
      hilog.info(0x0000, 'PiBotLink', 'bg.disconnect reason=%{public}s', reason);
      this.session.close();
      this.session = null;
      this.connectionPath = 'offline';
      this.notify();
    }
  }

  onForeground(): void {
    this.isForeground = true;
    this.reconnectAttempt = 0;
    this.cancelReconnect();
    this.cancelBackgroundSuspendDelay();
    if (this.activeComputerId && (!this.session || this.connectionPath === 'offline')) {
      this.connectActive();
    } else if (this.session) {
      // The link survived a short trip to the background: say we are on screen again.
      this.sendSessionUpdate(true);
    }
  }

  onBackground(): void {
    this.isForeground = false;
    this.cancelReconnect();
    this.cancelBackgroundSuspendDelay();
    if (!this.session) return;
    // Tell the desktop right away so replies and finished tasks are pushed while the link lingers.
    this.sendSessionUpdate(false);
    // Use HarmonyOS BackgroundTasksKit transient task (`requestSuspendDelay`) so quick app switches
    // keep the live link seamlessly, while the OS callback cleanly disconnects right before freeze
    // (avoiding ghost presence in the relay room or missed push notifications).
    try {
      const info = backgroundTaskManager.requestSuspendDelay(
        'Keep Pi Bot session alive during brief app switch',
        () => {
          this.disconnectForBackground('os_suspend_timeout');
        },
      );
      this.suspendDelayId = info.requestId;
      const budgetMs =
        info.actualDelayTime > 5_000
          ? info.actualDelayTime - 2_000
          : 150_000;
      hilog.info(
        0x0000,
        'PiBotLink',
        'bg.suspendDelay.granted id=%{public}d actualMs=%{public}d capMs=%{public}d',
        info.requestId,
        info.actualDelayTime,
        budgetMs,
      );
      this.backgroundTimer = setTimeout(() => {
        this.disconnectForBackground('suspend_cap');
      }, budgetMs);
    } catch (err) {
      hilog.warn(
        0x0000,
        'PiBotLink',
        'bg.suspendDelay.fallback %{public}s',
        String(err),
      );
      this.backgroundTimer = setTimeout(() => {
        this.disconnectForBackground('grace_fallback');
      }, 30_000);
    }
  }
}