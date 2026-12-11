import { AssetSecureStoreAdapter } from '../../adapters/AssetSecureStoreAdapter';
import { ArkDataSqliteAdapter } from '../../adapters/ArkDataSqliteAdapter';
import { CryptoAdapter } from '../../adapters/CryptoAdapter';
import { UserAuthAdapter } from '../../adapters/UserAuthAdapter';
import { NetworkAdapter } from '../../adapters/NetworkAdapter';
import { MediaFileShareAdapter } from '../../adapters/MediaFileShareAdapter';
import { PushLiveViewAdapter } from '../../adapters/PushLiveViewAdapter';
import { EncryptedSessionHandle } from '../pibot_link_bundle';
import {
  ApprovalView,
  ChatControlsView,
  ConversationView,
  HeldPlanView,
  LanguagePackEntryView,
  MessageView,
  OfflineLedgerEntry,
  PairedComputerView,
  RecordItemView,
  RoutineProposalView,
  TaskRunView,
  TodoView,
} from '../model/ViewModels';
import { OfflineManifestData, PendingOfflineTurn, QueuedTodoOp } from '../model/RpcTypes';

export interface StoreContext {
  readonly secureStore: AssetSecureStoreAdapter;
  readonly sqlite: ArkDataSqliteAdapter;
  readonly crypto: CryptoAdapter;
  readonly userAuth: UserAuthAdapter;
  readonly network: NetworkAdapter;
  readonly mediaFiles: MediaFileShareAdapter;
  readonly pushLiveView: PushLiveViewAdapter;

  session: EncryptedSessionHandle | null;
  lastEventSeq: number;
  computers: Array<PairedComputerView>;
  activeComputerId: string | null;
  connectionPath: 'offline' | 'connecting' | 'lan' | 'punched' | 'direct' | 'relay';
  lastError: string;
  lanDiag: string;
  conversations: Array<ConversationView>;
  messagesByConv: Map<string, Array<MessageView>>;
  activeRunIdByConv: Map<string, string>;
  compactionProgressByConv: Map<string, string>;
  hasMoreHistoryByConv: Map<string, boolean>;
  controlsByConv: Map<string, ChatControlsView>;
  activeConversationId: string | null;
  loadingHistoryConvId: string | null;
  loadingOlderConvId: string | null;
  approvals: Array<ApprovalView>;
  routineProposals: Array<RoutineProposalView>;
  heldPlans: Array<HeldPlanView>;
  desktopVersion: string;
  lastRttMs: number;
  supportsRoutineProposals: boolean;
  supportsGroupEvidence: boolean;
  supportsRelayReason: boolean;
  supportsEndpointCapabilities: boolean;
  tasks: Array<TaskRunView>;
  routinesPausedUntil: string | null;
  nextRoutineName: string;
  nextRoutineAt: string;
  todos: Array<TodoView>;
  todosSyncedAt: string;
  todosUndatedCount: number;
  records: Array<RecordItemView>;
  recordsSyncedAt: string;
  notificationsEnabled: boolean;
  pushAvailability: 'ready' | 'unconfigured' | 'unsupported';
  languagePref: 'system' | 'zh' | 'en';
  languagePacks: Array<LanguagePackEntryView>;
  activeLanguagePackLocale: string;
  appearancePref: 'system' | 'light' | 'dark';
  offlineManifest: OfflineManifestData | null;
  offlineLedger: Array<OfflineLedgerEntry>;
  todoQueue: Array<QueuedTodoOp>;
  pendingOfflineUploads: Array<PendingOfflineTurn>;

  notify(): void;
  getChatControls(conversationId: string): ChatControlsView;
  loadConversationPreviews(): Promise<void>;
  loadHistory(conversationId: string): Promise<void>;
  loadChatControls(conversationId: string): Promise<void>;
  refreshApprovals(): Promise<void>;
  refreshHeldPlans(): Promise<void>;
  refreshRoutineProposals(): Promise<void>;
  refreshTasks(): Promise<void>;
  refreshTodos(month?: string): Promise<void>;
  refreshOfflineManifest(): Promise<void>;
  refreshLanguagePacks(): Promise<void>;
  loadCachedLanguagePacks(): Promise<void>;
  canReplyOffline(botId: string): boolean;
  sendOfflineDirectReply(botId: string, prompt: string): Promise<void>;
  uploadPendingOfflineChats(): Promise<void>;
  clearOfflineSecrets(): Promise<void>;
  drainQueuedTodos(): Promise<void>;
  drainQueuedMessages(): Promise<void>;
  connectActive(): Promise<void>;
  registerNetMonitor(): void;
  applyLanguagePref(): void;
  applyAppearancePref(): void;
}
