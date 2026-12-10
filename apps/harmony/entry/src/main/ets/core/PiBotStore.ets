import { common, ConfigurationConstant } from '@kit.AbilityKit';
import { util } from '@kit.ArkTS';
import { backgroundTaskManager } from '@kit.BackgroundTasksKit';
import { deviceInfo } from '@kit.BasicServicesKit';
import { connection, http } from '@kit.NetworkKit';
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
  decodePairingCode,
  DecodedPairingInfo,
  EncryptedSessionHandle,
  pairWithDesktop,
  PairWithDesktopResult,
} from './pibot_link_bundle';
import { getLanguage, setLanguage, t, t1 } from './I18n';

export interface PairedComputerView {
  id: string;
  name: string;
  relay: string;
  safetyCode: string;
  lastOnlineAt?: string;
}

export interface AvatarLookView {
  name: string;
  shape: string;
  color: string;
  eyes: string;
  image?: string;
}

export interface ConversationView {
  id: string;
  kind: 'bot' | 'group';
  name: string;
  topicId?: string;
  looks: Array<AvatarLookView>;
  memberIds?: Array<string>;
  memberCount: number;
  isMain: boolean;
  pinned: boolean;
  pinOrder: number;
  lastMessagePreview: string;
  updatedAt: string;
  unreadCount: number;
  offlineReplyEnabled: boolean;
}

export interface ToolStepView {
  toolCallId: string;
  tool: string;
  status: string;
  summary: string;
}

export interface MessageAttachmentView {
  id?: string;
  name: string;
  kind: string;
  mimeType?: string;
}

export interface AttachmentPreviewData {
  kind: string;
  encoding: string;
  data: string;
}

export interface QuestionOptionView {
  id: string;
  label: string;
  description?: string;
}

export interface MessageQuestionView {
  question: string;
  options: Array<QuestionOptionView>;
}

export interface MessageView {
  id: string;
  conversationId: string;
  role: 'user' | 'assistant' | 'system';
  senderName: string;
  text: string;
  createdAt: string;
  status: 'queued' | 'streaming' | 'sent' | 'failed';
  runId?: string;
  tools?: Array<ToolStepView>;
  attachments?: Array<MessageAttachmentView>;
  question?: MessageQuestionView;
}

export interface TopicItemView {
  id: string;
  title: string;
  isCurrent: boolean;
  updatedAt: string;
}

export interface WorkplaceFolderView {
  id: string;
  name: string;
  path?: string;
}

export interface ChangedFileView {
  path: string;
  status: string;
  additions: number;
  deletions: number;
}

export interface PlanStepView {
  id: string;
  title: string;
  status: string;
}

export interface HeldPlanView {
  groupId: string;
  groupName: string;
  workflowRunId: string;
  goal: string;
  reason: string;
  doneSteps: number;
  totalSteps: number;
}

export interface RunReceiptView {
  runId: string;
  status: string;
  durationMs: number;
  toolCount: number;
  filesChanged: number;
  tokens: number;
  summary: string;
}

export interface ChatControlsView {
  topicTitle: string;
  topics: Array<TopicItemView>;
  folderId: string;
  folderName: string;
  isHomeFolder: boolean;
  folders: Array<WorkplaceFolderView>;
  mode: 'execute' | 'plan';
  modeVersion: number;
  yoloEnabled: boolean;
  planItems: Array<PlanStepView>;
  changesRunId: string;
  changesFiles: Array<ChangedFileView>;
  browserOpen: boolean;
  browserTakeover: boolean;
}

export interface LoginAccountOption {
  id: string;
  label: string;
}

export interface PhoneDraftReviewView {
  kind: string;
  target: string;
  content: string;
  contentDigest: string;
}

export interface BackgroundCommandView {
  id: string;
  command: string;
  status: string;
  startedAt: string;
  exitCode?: number;
}

export interface AuditEntryView {
  id: string;
  kind: string;
  summary: string;
  outcome: string;
  at: string;
}

export interface ApprovalView {
  id: string;
  botId?: string;
  botName: string;
  conversationId?: string;
  routineRunId?: string;
  category?: string;
  specialKind?: 'computer' | 'login' | 'draft';
  actionTitle: string;
  summary: string;
  directory?: string;
  riskLevel: 'standard' | 'dangerous';
  rememberable: boolean;
  allowRunAvailable: boolean;
  preauthorizeAvailable: boolean;
  windowsConsentOffer: boolean;
  desktopOnly: boolean;
  computerApps?: Array<string>;
  loginDefaultCredentialId?: string;
  loginAccounts?: Array<LoginAccountOption>;
  policySteps: Array<string>;
  createdAt: string;
}

export interface ApprovalResolveOptions {
  allowRun?: boolean;
  preauthorize?: boolean;
  grantWindowsConsent?: boolean;
  selectedApps?: Array<string>;
  duration?: string;
  foregroundAsk?: boolean;
  credentialId?: string;
  reviewedDigest?: string;
}

export interface RoutineProposalView {
  id: string;
  botId: string;
  botName: string;
  messageId: string;
  title: string;
  scheduleText: string;
  grantsPermissions: boolean;
  needsComputer: boolean;
  status: string;
}

export interface GroupEvidenceItemView {
  id: string;
  label: string;
  status: 'pass' | 'fail' | 'unverified';
  screenshotIds: Array<string>;
}

export interface CheckpointView {
  id: string;
  label: string;
  createdAt: string;
  fileCount: number;
}

export interface TaskRunView {
  id: string;
  routineId?: string;
  botId?: string;
  groupId?: string;
  conversationId?: string;
  taskId?: string;
  userMessageId?: string;
  kind: 'single' | 'group' | 'routine';
  title: string;
  botName: string;
  status: 'queued' | 'running' | 'paused' | 'waiting_approval' | 'completed' | 'failed' | 'stopped';
  progressText: string;
  progressPercent: number;
  createdAt: string;
  finishedAt?: string;
}

export interface TodoView {
  id: string;
  title: string;
  date: string;
  time?: string;
  endDate?: string;
  color?: string;
  sticker?: string;
  completed: boolean;
  syncState: 'synced' | 'pending_sync';
  updatedAt?: string;
}

export interface SharedIncomingPayload {
  text?: string;
  uris: Array<string>;
}

interface BotListEntry {
  id: string;
  name?: string;
  avatarShape?: string;
  avatarColor?: string;
  avatarEyes?: string;
  avatarImage?: string;
  isMain?: boolean;
  defaultTopicId?: string;
  updatedAt?: string;
  createdAt?: string;
}

interface GroupMemberEntry {
  botId: string;
  position?: number;
}

interface GroupListEntry {
  id: string;
  name?: string;
  conversationId?: string;
  defaultTopicId?: string;
  members?: Array<GroupMemberEntry>;
  updatedAt?: string;
  createdAt?: string;
}

interface ChatEventPayload {
  botId?: string;
  groupId?: string;
  conversationId?: string;
  conversationKey?: string;
  messageId?: string;
  runId?: string;
  text?: string;
}

interface SidebarListEntry {
  conversationKey?: string;
  unread?: boolean;
  pinnedAt?: string | null;
}

interface SidebarListResponse {
  entries?: Array<SidebarListEntry>;
}

interface RawApprovalFact {
  kind?: string;
  label?: string;
  value?: string;
}

interface RawApprovalStep {
  code?: string;
  reason?: string;
  text?: string;
}

interface RawApprovalLocalized {
  title?: string;
  summary?: string;
}

interface RawComputerGrantInfo {
  apps?: Array<string>;
}

interface RawLoginAccount {
  id?: string;
  label?: string;
}

interface RawLoginApprovalInfo {
  accounts?: Array<RawLoginAccount>;
}

interface RawPendingApproval {
  id: string;
  botId?: string;
  botName?: string;
  conversationId?: string;
  routineRunId?: string;
  category?: string;
  toolName?: string;
  title?: string;
  command?: string;
  summary?: string;
  localized?: RawApprovalLocalized;
  cwd?: string;
  risk?: string;
  canRemember?: boolean;
  rememberOnly?: boolean;
  canAllowRun?: boolean;
  canPreauthorize?: boolean;
  windowsConsentOffer?: boolean;
  computer?: RawComputerGrantInfo | boolean;
  login?: RawLoginApprovalInfo | boolean;
  draft?: Object | boolean;
  facts?: Array<RawApprovalFact>;
  explanation?: Array<RawApprovalStep>;
  createdAt?: string;
}

interface ApprovalsPendingParams {
  limit: number;
}

interface ApprovalResolveRpcParams {
  id: string;
  decision: 'allow' | 'deny';
  remember: boolean;
  allowRun?: boolean;
  preauthorize?: boolean;
  grantWindowsConsent?: boolean;
  conversationId?: string;
}

interface PhoneReviewRpcParams {
  id: string;
}

interface PhoneReviewRpcResult {
  kind?: string;
  target?: string;
  content?: string;
  contentDigest?: string;
}

interface GroupEvidenceThumbParams {
  groupId: string;
  workflowRunId: string;
  stepId: string;
  id: string;
}

interface RawThumbnailResult {
  mimeType?: string;
  data?: string;
}

interface GroupWorkflowResolveParams {
  groupId: string;
  workflowRunId: string;
  stepId: string;
  action: 'retry' | 'skip' | 'reassign' | 'accept';
  confirmed: boolean;
}

interface BackgroundCommandsListParams {
  botId: string;
  limit: number;
}

interface RawBackgroundCommand {
  id?: string;
  command?: string;
  status?: string;
  startedAt?: string;
  exitCode?: number;
}

interface AuditListParams {
  botId?: string;
  limit: number;
}

interface RawAuditEntry {
  id?: string;
  kind?: string;
  event?: string;
  summary?: string;
  toolName?: string;
  outcome?: string;
  at?: string;
  createdAt?: string;
}

interface OfficePreviewParams {
  attachmentId: string;
}

interface RawOfficePreviewResult {
  text?: string;
  summary?: string;
  markdown?: string;
}

interface ComputerGrantResolveParams {
  approvalId: string;
  decision: 'allow' | 'deny';
  apps?: Array<string>;
  duration?: string;
  foregroundAsk?: boolean;
  allowCoordinates?: boolean;
  preauthorize?: boolean;
}

interface CredentialsLoginResolveParams {
  approvalId: string;
  decision: 'allow' | 'deny';
  credentialId?: string;
  remember?: boolean;
  preauthorize?: boolean;
}

interface DraftsResolveParams {
  approvalId: string;
  action: 'send' | 'discard';
  reviewedDigest?: string;
}

interface RawRoutineProposalDraft {
  name?: string;
  title?: string;
  scheduleText?: string;
  cron?: string;
  preauth?: Array<Object>;
}

interface RawRoutineProposalPayload {
  draft?: RawRoutineProposalDraft;
  missingFields?: Array<string>;
}

interface RawRoutineProposal {
  id: string;
  botId: string;
  messageId?: string;
  status?: string;
  payload?: RawRoutineProposalPayload;
}

interface RoutineProposalResolveParams {
  proposalId: string;
  accept: boolean;
}

interface AppAboutResult {
  version?: string;
}

interface OfflineChangedPayload {
  clear?: boolean;
}

interface GroupEvidenceListParams {
  groupId: string;
  workflowRunId: string;
  stepId: string;
}

interface RawGroupEvidenceShot {
  id: string;
  available?: boolean;
}

interface RawGroupEvidenceCriterion {
  id: string;
  label?: string;
  status?: string;
  screenshots?: Array<RawGroupEvidenceShot>;
}

interface CheckpointGetParams {
  conversationKey: string;
  topicId?: string;
}

interface RawCheckpointEntry {
  id?: string;
  label?: string;
  title?: string;
  createdAt?: string;
  fileCount?: number;
  files?: Array<Object>;
}

interface RawCheckpointGetResult {
  checkpoints?: Array<RawCheckpointEntry>;
}

interface CheckpointRestoreParams {
  checkpointId: string;
  confirmed: boolean;
}

interface RawMessagePart {
  type?: string;
  text?: string;
}

interface RawMessageTool {
  toolCallId?: string;
  tool?: string;
  status?: string;
  summary?: string;
}

interface RawMessageAttachment {
  id?: string;
  attachmentId?: string;
  name?: string;
  kind?: string;
  mimeType?: string;
}

interface RawQuestionOption {
  id?: string;
  label?: string;
  description?: string;
}

interface RawExecutionPause {
  kind?: string;
  question?: string;
  prompt?: string;
  options?: Array<RawQuestionOption>;
}

interface RawMessageUsage {
  executionPause?: RawExecutionPause;
}

interface RawMessageEntry {
  id?: string;
  role?: string;
  senderName?: string;
  text?: string;
  content?: string | Array<RawMessagePart>;
  status?: string;
  runId?: string;
  tools?: Array<RawMessageTool>;
  attachments?: Array<RawMessageAttachment>;
  usage?: RawMessageUsage;
  createdAt?: string;
  updatedAt?: string;
}

interface ChatHistoryRpcParams {
  botId?: string;
  groupId?: string;
  topicId?: string;
  before?: string;
  limit: number;
}

interface ChatSendRpcParams {
  botId?: string;
  groupId?: string;
  topicId?: string;
  text: string;
  clientMessageId: string;
  attachmentIds?: Array<string>;
}

interface UploadChunkRpcParams {
  uploadId?: string;
  kind: 'image' | 'file';
  name: string;
  mimeType: string;
  total: number;
  offset: number;
  chunk: string;
}

interface UploadChunkRpcResult {
  uploadId?: string;
  attachmentId?: string;
}

interface RawTopicEntry {
  id: string;
  title?: string;
  isCurrent?: boolean;
  updatedAt?: string;
}

interface RawWorkplaceFolder {
  id: string;
  name?: string;
  path?: string;
  association?: string;
}

interface RawWorkplaceFoldersBox {
  folders?: Array<RawWorkplaceFolder>;
}

interface RawHomeInfo {
  name?: string;
}

interface RawWorkplaceGetResult {
  folderId?: string;
  workplace?: RawWorkplaceFoldersBox;
}

interface RawWorkplacesListResult {
  home?: RawHomeInfo;
  folders?: Array<RawWorkplaceFolder>;
}

interface ChangesTurnRpcParams {
  conversationKey: string;
  topicId?: string;
}

interface RawExecutionModeResult {
  mode?: string;
  version?: number;
}

interface RawYoloResult {
  enabled?: boolean;
}

interface RawChangesFile {
  path?: string;
  status?: string;
  additions?: number;
  deletions?: number;
}

interface RawChangesTurnResult {
  runId?: string;
  files?: Array<RawChangesFile>;
}

interface ChangesDiffRpcParams {
  conversationKey: string;
  topicId?: string;
  path: string;
  scope: string;
  runId: string;
}

interface RawDiffLine {
  type?: string;
  text?: string;
  content?: string;
}

interface RawDiffHunk {
  header?: string;
  lines?: Array<RawDiffLine>;
}

interface RawChangesDiffResult {
  diff?: string;
  patch?: string;
  hunks?: Array<RawDiffHunk>;
}

interface QuestionAnswerReply {
  optionId: string;
}

interface QuestionAnswerRpcParams {
  messageId: string;
  reply: QuestionAnswerReply;
}

interface PreviewReadRpcParams {
  attachmentId: string;
  messageId: string;
  offset: number;
  revision?: string;
}

interface PreviewReadRpcResult {
  chunk?: string;
  encoding?: string;
  offset?: number;
  total?: number;
  revision?: string;
  kind?: string;
}

interface QueuedOutboxItem {
  clientMessageId: string;
  conversationId: string;
  kind: 'bot' | 'group';
  topicId?: string;
  text: string;
}

interface RawPlanTodoItem {
  id?: string;
  title?: string;
  content?: string;
  status?: string;
}

interface RawPlanTodoResult {
  items?: Array<RawPlanTodoItem>;
}

interface RawInboxPlanCard {
  id?: string;
  status?: string;
  goal?: string;
  title?: string;
}

interface RawInboxPlanItem {
  kind?: string;
  groupId?: string;
  groupName?: string;
  card?: RawInboxPlanCard;
}

interface RawPlanProgressResult {
  workflowRunId?: string;
  status?: string;
  choice?: Object;
  reason?: string;
  done?: number;
  total?: number;
}

interface RawPlanChooseResult {
  newPlanGoal?: string;
}

interface RawRunReceiptResult {
  status?: string;
  durationMs?: number;
  toolCount?: number;
  toolsCount?: number;
  filesChanged?: number;
  totalTokens?: number;
  summary?: string;
}

interface InboxPlanListParam {
  kind: string;
  limit: number;
}

interface GroupPlanProgressParam {
  groupId: string;
  workflowRunId: string;
}

interface GroupPlanChooseParam {
  groupId: string;
  workflowRunId: string;
  choice: string;
  confirmed: boolean;
}

interface RunReceiptParam {
  runId: string;
}

interface RawRetryPreviewResult {
  hash?: string;
}

interface SessionUpdateRpcParams {
  foreground: boolean;
  pushToken?: string | null;
  language: 'zh' | 'en';
}

interface RawPersonalTodo {
  id: string;
  title?: string;
  dueAt?: string | null;
  endAt?: string | null;
  color?: string | null;
  sticker?: string | null;
  status?: string;
  updatedAt?: string;
  createdAt?: string;
}

interface PersonalTodosListParams {
  status: 'open' | 'done';
  from?: string;
  to?: string;
  limit: number;
}

interface PersonalTodosCreateParams {
  requestId: string;
  title: string;
  dueAt: string | null;
  endAt?: string | null;
  color?: string | null;
  sticker?: string | null;
}

interface PersonalTodosUpdateParams {
  id: string;
  title: string;
  dueAt: string | null;
  endAt?: string | null;
  color?: string | null;
  sticker?: string | null;
}

interface PersonalTodosStatusParams {
  id: string;
  status: 'open' | 'done';
}

interface PersonalTodosDeleteParams {
  id: string;
  confirmed: boolean;
}

interface RawRoutineBot {
  name?: string;
}

interface RawRoutineRun {
  id: string;
  routineId?: string;
  taskName?: string;
  routineName?: string;
  title?: string;
  bot?: RawRoutineBot;
  botName?: string;
  status?: string;
  errorMessage?: string;
  scheduledFor?: string;
  createdAt?: string;
  startedAt?: string;
  finishedAt?: string;
}

interface RawRoutineNext {
  name?: string;
  at?: string;
}

interface RawRoutineSummary {
  pausedUntil?: string | null;
  next?: RawRoutineNext | null;
}

interface RoutinesHistoryParams {
  from: string;
  limit: number;
}

interface RoutineRunNowParams {
  id: string;
}

interface RoutinesPauseAllParams {
  until: string;
}

interface RawBrowserTabsResult {
  tabs?: Array<Object>;
  takeover?: boolean;
}

interface OfflineModelManifestItem {
  grantId: string;
  providerId: string;
  providerName: string;
  modelId: string;
  modelName: string;
  api: string;
  baseUrl: string;
  maxTokens?: number;
  delivered: boolean;
}

interface OfflineBotManifestItem {
  id: string;
  name: string;
  kind?: string;
  offline: boolean;
  grantId?: string | null;
  modelId?: string | null;
  snapshotVersion?: string | null;
}

interface OfflineManifestData {
  version: string;
  language?: string;
  models: Array<OfflineModelManifestItem>;
  bots: Array<OfflineBotManifestItem>;
}

interface OfflineKeyIndexEntry {
  grantId: string;
  digest: string;
}

interface OfflineKeyDeliveryItem {
  grantId: string;
  key: string;
  headers?: Record<string, string>;
  digest: string;
}

interface OfflineManifestRpcParams {
  ifVersion?: string;
  keys: Array<OfflineKeyIndexEntry>;
}

interface OfflineManifestRpcResult {
  version: string;
  manifest?: OfflineManifestData;
  keys?: Array<OfflineKeyDeliveryItem>;
}

interface OfflineSnapshotRpcResult {
  botId: string;
  version: string;
  systemPrompt?: string;
  reference?: string;
}

interface StoredOfflineCred {
  key: string;
  headers?: Record<string, string>;
}

interface OpenAiChatMsg {
  role: string;
  content: string;
}

interface OpenAiChatReq {
  model: string;
  messages: Array<OpenAiChatMsg>;
  max_tokens?: number;
  stream?: boolean;
}

interface OpenAiResponsesReq {
  model: string;
  instructions?: string;
  input: Array<OpenAiChatMsg>;
  max_output_tokens?: number;
  stream?: boolean;
}

interface AnthropicMsgReq {
  model: string;
  max_tokens: number;
  system?: string;
  messages: Array<OpenAiChatMsg>;
  stream?: boolean;
}

interface SseDeltaObj {
  text?: string;
  content?: string;
}

interface SseChoiceObj {
  delta?: SseDeltaObj;
}

interface SseEventData {
  type?: string;
  delta?: SseDeltaObj | string;
  choices?: Array<SseChoiceObj>;
}

interface OpenAiChoiceMessage {
  content?: string;
}

interface OpenAiChoice {
  message?: OpenAiChoiceMessage;
}

interface OpenAiChatResp {
  choices?: Array<OpenAiChoice>;
}

interface AnthropicContentBlock {
  type?: string;
  text?: string;
}

interface AnthropicMsgResp {
  content?: Array<AnthropicContentBlock>;
}

interface QueuedTodoOp {
  op: 'create' | 'update' | 'setStatus' | 'delete';
  id: string;
  title?: string;
  dueAt?: string | null;
  endAt?: string | null;
  color?: string;
  sticker?: string | null;
  status?: 'open' | 'done';
}

export interface OfflineLedgerEntry {
  id: string;
  at: string;
  botId: string;
  botName: string;
  providerId: string;
  modelId: string;
  messageCount: number;
  synced: boolean;
}

interface OfflineUploadMsgPayload {
  clientId: string;
  role: 'user' | 'assistant';
  content: string;
  status: 'done' | 'error' | 'aborted';
  createdAt: string;
}

interface OfflineUploadEgressPayload {
  clientId: string;
  at: string;
  providerId: string;
  modelId: string;
  messageCount: number;
}

interface PendingOfflineTurn {
  localTopicId: string;
  botId: string;
  topicId?: string;
  grantId: string;
  providerId: string;
  modelId: string;
  ledgerId: string;
  messages: Array<OfflineUploadMsgPayload>;
  egress: OfflineUploadEgressPayload;
}

interface OfflineUploadRpcParams {
  localTopicId: string;
  botId: string;
  topicId?: string;
  grantId: string;
  providerId: string;
  modelId: string;
  part: number;
  final: boolean;
  messages: Array<OfflineUploadMsgPayload>;
  audit: Array<Object>;
  memory: Array<Object>;
  egress: Array<OfflineUploadEgressPayload>;
}

const KEY_COMPUTERS = 'pibot:computers';
const KEY_ACTIVE_COMPUTER = 'pibot:active_computer';
const KEY_TODOS = 'pibot:todos';
const KEY_TODO_QUEUE = 'pibot:todo_queue';
const KEY_CONVERSATIONS = 'pibot:conversations';
const KEY_OUTBOX = 'pibot:queued_outbox';
const KEY_OFFLINE_MANIFEST = 'pibot:offline_manifest';
const KEY_OFFLINE_KEY_INDEX = 'pibot:offline_key_index';
const KEY_OFFLINE_LEDGER = 'pibot:offline_ledger';
const KEY_OFFLINE_UPLOADS = 'pibot:offline_uploads';
const KEY_OFFLINE_PROMPT_PREFIX = 'pibot:offline_prompt:';
const SECRET_OFFLINE_KEY_PREFIX = 'pibot_offline_key_';
const KEY_NOTIFY_ENABLED = 'pibot:notify_enabled';
const KEY_LANGUAGE_PREF = 'pibot:language_pref';
const KEY_APPEARANCE_PREF = 'pibot:appearance_pref';
const KEY_PHONE_PHOTOS_PREFIX = 'pibot:phone_photos:';
const KEY_HISTORY_PREFIX = 'pibot:history:';
const SECRET_CRED_PREFIX = 'pibot_cred_';
// Aligned with apps/mobile/src/features/chat/history-sync.ts & use-conversations.ts & conversation-sync.ts
const HISTORY_PAGE = 50;
const HISTORY_TAIL = 10;
const MAX_CACHED_HISTORY = 100;
const PREVIEW_PARALLEL = 4;
const PREVIEW_LIMIT = 40;
const PREFETCH_CONVS = 10;

/**
 * Central ArkTS store & real `@pibot/link` Noise E2EE session coordinator.
 */
export class PiBotStore {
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
  private session: EncryptedSessionHandle | null = null;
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
  private lastEventSeq: number = 0;
  tasks: Array<TaskRunView> = [];
  routinesPausedUntil: string | null = null;
  nextRoutineName: string = '';
  nextRoutineAt: string = '';
  todos: Array<TodoView> = [];
  todosSyncedAt: string = '';
  todosUndatedCount: number = 0;
  notificationsEnabled: boolean = true;
  pushAvailability: 'ready' | 'unconfigured' | 'unsupported' = 'unconfigured';
  pushRegistered: boolean = false;
  languagePref: 'system' | 'zh' | 'en' = 'system';
  appearancePref: 'system' | 'light' | 'dark' = 'system';
  pendingShare: SharedIncomingPayload | null = null;
  offlineManifest: OfflineManifestData | null = null;
  offlineLedger: Array<OfflineLedgerEntry> = [];
  private todoQueue: Array<QueuedTodoOp> = [];
  private pendingOfflineUploads: Array<PendingOfflineTurn> = [];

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

  private notify(): void {
    // Copy so a listener that unsubscribes during the callback does not skip the next one.
    for (const fn of [...this.listeners]) fn();
  }

  async bootstrap(): Promise<void> {
    await this.sqlite.open();
    const rawComputers = await this.sqlite.get(KEY_COMPUTERS);
    if (rawComputers) {
      try {
        this.computers = JSON.parse(rawComputers) as Array<PairedComputerView>;
      } catch {
        // A corrupted cache must not crash startup; the pairings can be redone.
        this.computers = [];
      }
    }
    const storedActive = await this.sqlite.get(KEY_ACTIVE_COMPUTER);
    this.activeComputerId = storedActive ?? (this.computers[0]?.id ?? null);

    const rawNotify = await this.sqlite.get(KEY_NOTIFY_ENABLED);
    this.notificationsEnabled = rawNotify === null ? true : rawNotify === '1';

    const rawLang = await this.sqlite.get(KEY_LANGUAGE_PREF);
    if (rawLang === 'zh' || rawLang === 'en' || rawLang === 'system') {
      this.languagePref = rawLang;
    }
    this.applyLanguagePref();

    const rawAppearance = await this.sqlite.get(KEY_APPEARANCE_PREF);
    if (rawAppearance === 'light' || rawAppearance === 'dark' || rawAppearance === 'system') {
      this.appearancePref = rawAppearance;
    }
    this.applyAppearancePref();

    const rawConvs = await this.sqlite.get(KEY_CONVERSATIONS);
    if (rawConvs) {
      try {
        this.conversations = JSON.parse(rawConvs) as Array<ConversationView>;
      } catch {
        // Ignore corrupted conversation cache.
      }
    }

    const rawTodos = await this.sqlite.get(KEY_TODOS);
    if (rawTodos) {
      try {
        this.todos = JSON.parse(rawTodos) as Array<TodoView>;
      } catch {
        // Corrupted local copy; the desktop list is fetched again on connect.
        this.todos = [];
      }
    }

    const rawOffline = await this.sqlite.get(KEY_OFFLINE_MANIFEST);
    if (rawOffline) {
      try {
        this.offlineManifest = JSON.parse(rawOffline) as OfflineManifestData;
      } catch {
        // Ignore corrupted offline manifest cache.
      }
    }

    const rawTodoQueue = await this.sqlite.get(KEY_TODO_QUEUE);
    if (rawTodoQueue) {
      try {
        const parsed = JSON.parse(rawTodoQueue) as Array<QueuedTodoOp>;
        if (Array.isArray(parsed)) this.todoQueue = parsed;
      } catch {
        this.todoQueue = [];
      }
    }

    const rawLedger = await this.sqlite.get(KEY_OFFLINE_LEDGER);
    if (rawLedger) {
      try {
        const parsed = JSON.parse(rawLedger) as Array<OfflineLedgerEntry>;
        if (Array.isArray(parsed)) this.offlineLedger = parsed;
      } catch {
        this.offlineLedger = [];
      }
    }

    const rawUploads = await this.sqlite.get(KEY_OFFLINE_UPLOADS);
    if (rawUploads) {
      try {
        const parsed = JSON.parse(rawUploads) as Array<PendingOfflineTurn>;
        if (Array.isArray(parsed)) this.pendingOfflineUploads = parsed;
      } catch {
        this.pendingOfflineUploads = [];
      }
    }

    this.notify();
    this.registerNetMonitor();
    // Probe Push Kit availability in the background so it never delays startup or WebSocket connect.
    this.pushLiveView.availability().then((avail) => {
      this.pushAvailability = avail;
      this.notify();
    });
    if (this.activeComputerId) {
      await this.connectActive();
    }
  }

  decodeQrPreview(qr: string): DecodedPairingInfo {
    return decodePairingCode(qr);
  }

  private resolveDeviceName(): string {
    const raw = (deviceInfo.marketName || deviceInfo.productModel || '')
      .replace(/[\u0000-\u001F\u007F-\u009F]/g, '')
      .trim()
      .slice(0, 80);
    return raw || t('phone');
  }

  /**
   * Perform real `@pibot/link` Noise IKpsk2 pairing handshake against Pi Bot Desktop.
   */
  async performRealPairing(
    qr: string,
    onStage?: (stage: string) => void,
  ): Promise<PairWithDesktopResult> {
    return await pairWithDesktop(
      qr,
      this.resolveDeviceName(),
      (url: string) => this.network.connectWebSocket(url),
      (length: number) => this.crypto.randomBytes(length),
      onStage,
    );
  }

  async confirmPairing(
    computer: PairedComputerView,
    credentialJson: string,
  ): Promise<void> {
    await this.secureStore.set(`${SECRET_CRED_PREFIX}${computer.id}`, credentialJson);
    this.computers = this.computers.filter((c) => c.id !== computer.id);
    this.computers.push(computer);
    this.activeComputerId = computer.id;
    await this.sqlite.put(KEY_COMPUTERS, JSON.stringify(this.computers));
    await this.sqlite.put(KEY_ACTIVE_COMPUTER, computer.id);
    this.notify();
    // Connect in background so PairingPage navigates to Index immediately (~30ms instead of blocking ~5s).
    this.connectActive();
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

  private registerNetMonitor(): void {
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

  async refreshDesktopState(): Promise<void> {
    if (!this.session) return;
    const session = this.session;
    const prevById: Map<string, ConversationView> = new Map();
    for (const c of this.conversations) {
      prevById.set(c.id, c);
    }

    const botsPromise = session
      .callJson('bots.list', JSON.stringify({ limit: 200 }))
      .catch((err: Error): string => {
        hilog.error(0x0000, 'PiBotLink', 'bots.list.failed %{public}s', String(err));
        return '';
      });
    const groupsPromise = session
      .callJson('groups.list', JSON.stringify({ limit: 200 }))
      .catch((err: Error): string => {
        hilog.error(0x0000, 'PiBotLink', 'groups.list.failed %{public}s', String(err));
        return '';
      });
    const sidebarPromise = session
      .callJson('sidebar.list', JSON.stringify({ limit: 200 }))
      .catch((err: Error): string => {
        hilog.warn(0x0000, 'PiBotLink', 'sidebar.list.failed %{public}s', String(err));
        return '';
      });
    const approvalsPromise = this.refreshApprovals();
    this.refreshRoutineProposals();
    this.refreshHeldPlans();

    const results = await Promise.all([botsPromise, groupsPromise, sidebarPromise, approvalsPromise]);
    const botsRaw = results[0];
    const groupsRaw = results[1];
    const sidebarRaw = results[2];

    const convs: Array<ConversationView> = [];
    const botLooksById: Map<string, AvatarLookView> = new Map();

    if (botsRaw) {
      try {
        const botsList = JSON.parse(botsRaw) as Array<BotListEntry>;
        if (Array.isArray(botsList)) {
          for (const b of botsList) {
            const look: AvatarLookView = {
              name: b.name ?? 'Pi',
              shape: b.avatarShape ?? 'blob',
              color: b.avatarColor ?? 'violet',
              eyes: b.avatarEyes ?? 'round',
              image: b.avatarImage && b.avatarImage.length <= 65536 ? b.avatarImage : undefined,
            };
            botLooksById.set(b.id, look);
            const prev = prevById.get(b.id);
            convs.push({
              id: b.id,
              kind: 'bot',
              name: b.name ?? 'Pi',
              topicId: b.defaultTopicId,
              looks: [look],
              memberCount: 1,
              isMain: b.isMain === true,
              pinned: false,
              pinOrder: -1,
              lastMessagePreview: prev?.lastMessagePreview ?? '',
              updatedAt: prev?.updatedAt ?? b.updatedAt ?? b.createdAt ?? new Date().toISOString(),
              unreadCount: 0,
              offlineReplyEnabled: false,
            });
          }
        }
      } catch (err) {
        hilog.error(0x0000, 'PiBotLink', 'bots.list.parse_failed %{public}s', String(err));
      }
    }

    if (groupsRaw) {
      try {
        const groupsList = JSON.parse(groupsRaw) as Array<GroupListEntry>;
        if (Array.isArray(groupsList)) {
          for (const g of groupsList) {
            const sortedMembers = [...(g.members ?? [])].sort(
              (a, b) => (a.position ?? 0) - (b.position ?? 0),
            );
            const groupLooks: Array<AvatarLookView> = [];
            for (const m of sortedMembers) {
              const look = botLooksById.get(m.botId);
              if (look) groupLooks.push(look);
              if (groupLooks.length >= 4) break;
            }
            const prev = prevById.get(g.id);
            convs.push({
              id: g.id,
              kind: 'group',
              name: g.name ?? t('groupChat'),
              topicId: g.conversationId ?? g.defaultTopicId,
              looks: groupLooks,
              memberIds: sortedMembers.map((m) => m.botId),
              memberCount: sortedMembers.length || groupLooks.length || 1,
              isMain: false,
              pinned: false,
              pinOrder: -1,
              lastMessagePreview: prev?.lastMessagePreview ?? '',
              updatedAt: prev?.updatedAt ?? g.updatedAt ?? g.createdAt ?? new Date().toISOString(),
              unreadCount: 0,
              offlineReplyEnabled: false,
            });
          }
        }
      } catch (err) {
        hilog.error(0x0000, 'PiBotLink', 'groups.list.parse_failed %{public}s', String(err));
      }
    }

    if (sidebarRaw) {
      try {
        const parsed = JSON.parse(sidebarRaw) as SidebarListResponse | Array<SidebarListEntry>;
        const entries: Array<SidebarListEntry> = Array.isArray(parsed)
          ? parsed
          : (parsed.entries ?? []);
        const unreadSet: Set<string> = new Set();
        const pinMap: Map<string, number> = new Map();
        for (const entry of entries) {
          if (!entry.conversationKey) continue;
          if (entry.unread) unreadSet.add(entry.conversationKey);
          if (entry.pinnedAt) pinMap.set(entry.conversationKey, pinMap.size);
        }
        for (let i = 0; i < convs.length; i++) {
          const c = convs[i];
          const key = `${c.kind === 'bot' ? 'dm' : 'group'}:${c.id}`;
          const pinOrder = pinMap.has(key) ? (pinMap.get(key) ?? -1) : -1;
          convs[i] = {
            id: c.id,
            kind: c.kind,
            name: c.name,
            topicId: c.topicId,
            looks: c.looks,
            memberCount: c.memberCount,
            isMain: c.isMain,
            pinned: pinOrder >= 0,
            pinOrder,
            lastMessagePreview: c.lastMessagePreview,
            updatedAt: c.updatedAt,
            unreadCount: unreadSet.has(key) ? 1 : 0,
            offlineReplyEnabled: c.offlineReplyEnabled,
          };
        }
      } catch (err) {
        hilog.warn(0x0000, 'PiBotLink', 'sidebar.list.parse_failed %{public}s', String(err));
      }
    }

    this.conversations = this.sortConversations(convs);
    this.sqlite.put(KEY_CONVERSATIONS, JSON.stringify(this.conversations));

    hilog.info(
      0x0000,
      'PiBotLink',
      'state.refreshed convs=%{public}d approvals=%{public}d',
      this.conversations.length,
      this.approvals.length,
    );
    this.notify();
    await Promise.all([
      this.loadConversationPreviews(),
      this.refreshTodos(),
      this.refreshTasks(),
    ]);
  }

  async refreshApprovals(): Promise<void> {
    if (!this.session) return;
    try {
      const params: ApprovalsPendingParams = { limit: 50 };
      const raw = await this.session.callJson('approvals.pending', JSON.stringify(params));
      const list = JSON.parse(raw) as Array<RawPendingApproval>;
      if (Array.isArray(list)) {
        this.approvals = list.map((a): ApprovalView => {
          const matchedBot = a.botId
            ? this.conversations.find((c) => c.kind === 'bot' && c.id === a.botId)
            : undefined;
          const factSummary = (a.facts ?? [])
            .map((f) => f.value ?? f.label ?? '')
            .filter((s) => s.length > 0)
            .join(' · ');
          const steps = (a.explanation ?? [])
            .map((s) => s.reason ?? s.text ?? s.code ?? '')
            .filter((s) => s.length > 0);
          const specialKind: 'computer' | 'login' | 'draft' | undefined = a.computer
            ? 'computer'
            : a.login
              ? 'login'
              : a.draft
                ? 'draft'
                : undefined;
          const compObj = typeof a.computer === 'object' && a.computer !== null
            ? (a.computer as RawComputerGrantInfo)
            : null;
          const loginObj = typeof a.login === 'object' && a.login !== null
            ? (a.login as RawLoginApprovalInfo)
            : null;
          const defaultCredId =
            loginObj && Array.isArray(loginObj.accounts) && loginObj.accounts.length > 0
              ? loginObj.accounts[0].id
              : undefined;
          const loginAccts: Array<LoginAccountOption> | undefined =
            loginObj && Array.isArray(loginObj.accounts)
              ? loginObj.accounts
                  .filter((acc) => Boolean(acc.id))
                  .map((acc): LoginAccountOption => ({
                    id: acc.id ?? '',
                    label: acc.label ?? acc.id ?? '',
                  }))
              : undefined;
          const titleText = a.localized?.title ?? a.title ?? a.toolName ?? t('actionRequestFallback');
          const summaryText = a.localized?.summary ?? a.summary ?? a.command ?? factSummary;
          return {
            id: a.id,
            botId: a.botId,
            botName: a.botName ?? matchedBot?.name ?? 'Pi',
            conversationId: a.conversationId,
            routineRunId: a.routineRunId,
            category: a.category,
            specialKind,
            actionTitle: titleText,
            summary: summaryText,
            directory: a.cwd,
            riskLevel: a.risk === 'danger' ? 'dangerous' : 'standard',
            rememberable: a.canRemember === true && a.rememberOnly !== true && a.risk !== 'danger',
            allowRunAvailable: a.canAllowRun === true,
            preauthorizeAvailable: a.canPreauthorize === true || Boolean(a.routineRunId),
            windowsConsentOffer: a.windowsConsentOffer === true,
            desktopOnly: false,
            computerApps: compObj?.apps,
            loginDefaultCredentialId: defaultCredId,
            loginAccounts: loginAccts,
            policySteps: steps,
            createdAt: a.createdAt ?? new Date().toISOString(),
          };
        });
      }
      this.notify();
    } catch (err) {
      hilog.warn(0x0000, 'PiBotLink', 'approvals.pending.failed %{public}s', String(err));
    }
  }

  private extractMessageText(m: RawMessageEntry): string {
    let text = m.text ?? '';
    if (!text && typeof m.content === 'string') {
      text = m.content;
    } else if (!text && Array.isArray(m.content)) {
      text = m.content
        .map((p) => (p.type === 'text' ? (p.text ?? '') : ''))
        .filter((s) => s.length > 0)
        .join('\n');
    }
    return text.trim();
  }

  private toPreviewLine(raw: string): string {
    const cleaned = raw
      .replace(/```[\s\S]*?```/g, t('codePlaceholder'))
      .replace(/[#>*`_~]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    return cleaned.length > 60 ? `${cleaned.slice(0, 60)}…` : cleaned;
  }

  private sortConversations(list: Array<ConversationView>): Array<ConversationView> {
    return [...list].sort((a, b) => {
      if (a.pinned && !b.pinned) return -1;
      if (!a.pinned && b.pinned) return 1;
      if (a.pinned && b.pinned && a.pinOrder !== b.pinOrder) return a.pinOrder - b.pinOrder;
      return b.updatedAt.localeCompare(a.updatedAt);
    });
  }

  private async loadConversationPreviews(): Promise<void> {
    const session = this.session;
    if (!session || this.conversations.length === 0) return;
    const total = Math.min(this.conversations.length, PREVIEW_LIMIT);
    let updated = false;
    let next = 0;
    const worker = async (): Promise<void> => {
      while (next < total) {
        if (this.session !== session) return;
        const idx = next++;
        const conv = this.conversations[idx];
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
            const preview = this.toPreviewLine(this.extractMessageText(last));
            const updatedAt = last.updatedAt ?? last.createdAt ?? conv.updatedAt;
            this.conversations[idx] = {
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
    if (updated && this.session === session) {
      this.conversations = this.sortConversations(this.conversations);
      this.sqlite.put(KEY_CONVERSATIONS, JSON.stringify(this.conversations));
      this.notify();
    }
  }

  private async saveLanHints(
    computerId: string,
    credJson: string,
    lanAddresses: Array<string>,
  ): Promise<void> {
    try {
      const parsed = JSON.parse(credJson) as Record<string, Object>;
      const prev = Array.isArray(parsed['lanAddresses'])
        ? (parsed['lanAddresses'] as Array<string>)
        : [];
      const merged: Array<string> = [];
      for (const addr of lanAddresses) {
        if (addr && !merged.includes(addr)) merged.push(addr);
      }
      for (const addr of prev) {
        if (addr && !merged.includes(addr) && merged.length < 12) merged.push(addr);
      }
      if (JSON.stringify(merged) === JSON.stringify(prev)) return;
      parsed['lanAddresses'] = merged;
      await this.secureStore.set(`${SECRET_CRED_PREFIX}${computerId}`, JSON.stringify(parsed));
    } catch {
      // Best-effort LAN hint persistence.
    }
  }

  private mapRawMessages(
    rows: Array<RawMessageEntry>,
    conversationId: string,
    convName: string,
  ): Array<MessageView> {
    return rows.map((m): MessageView => {
      const text = this.extractMessageText(m);
      const tools: Array<ToolStepView> = [];
      if (Array.isArray(m.tools)) {
        for (const item of m.tools) {
          tools.push({
            toolCallId: item.toolCallId ?? this.crypto.randomUuid(),
            tool: item.tool ?? 'tool',
            status: item.status ?? 'done',
            summary: item.summary ?? '',
          });
        }
      }
      const attachments: Array<MessageAttachmentView> = [];
      if (Array.isArray(m.attachments)) {
        for (const att of m.attachments) {
          attachments.push({
            id: att.id ?? att.attachmentId,
            name: att.name ?? 'file',
            kind: att.kind ?? 'file',
            mimeType: att.mimeType,
          });
        }
      }
      let question: MessageQuestionView | undefined;
      const pause = m.usage?.executionPause;
      if (pause && Array.isArray(pause.options) && pause.options.length > 0) {
        const opts: Array<QuestionOptionView> = [];
        for (const opt of pause.options) {
          if (opt.id && opt.label) {
            opts.push({ id: opt.id, label: opt.label, description: opt.description });
          }
        }
        if (opts.length > 0) {
          question = {
            question: pause.question ?? pause.prompt ?? '',
            options: opts,
          };
        }
      }
      const mappedStatus: 'queued' | 'streaming' | 'sent' | 'failed' =
        m.status === 'streaming' ? 'streaming' : m.status === 'failed' ? 'failed' : 'sent';
      return {
        id: m.id ?? this.crypto.randomUuid(),
        conversationId,
        role: m.role === 'user' ? 'user' : m.role === 'system' ? 'system' : 'assistant',
        senderName: m.senderName ?? (m.role === 'user' ? t('meLabel') : convName),
        text:
          text ||
          (tools.length > 0 || question
            ? ''
            : attachments.length > 0
              ? t('attachmentPlaceholder')
              : t('messagePlaceholder')),
        createdAt: m.createdAt ?? new Date().toISOString(),
        status: mappedStatus,
        runId: m.runId,
        tools: tools.length > 0 ? tools : undefined,
        attachments: attachments.length > 0 ? attachments : undefined,
        question,
      };
    });
  }

  /**
   * Tail-delta history sync aligned with `apps/mobile/src/features/chat/history-sync.ts`:
   * when local cached messages exist, read only the newest 10 (`HISTORY_TAIL`) first and splice
   * onto the local copy if the overlap matches; fall back to full 50 (`HISTORY_PAGE`) otherwise.
   */
  private async fetchHistoryDelta(
    session: EncryptedSessionHandle,
    conv: ConversationView,
    local: Array<MessageView>,
  ): Promise<Array<MessageView> | null> {
    const read = async (limit: number): Promise<Array<MessageView> | null> => {
      const params: ChatHistoryRpcParams = {
        botId: conv.kind === 'bot' ? conv.id : undefined,
        groupId: conv.kind === 'group' ? conv.id : undefined,
        topicId: conv.topicId,
        limit,
      };
      const raw = await session.callJson('chat.history', JSON.stringify(params));
      const rows = JSON.parse(raw) as Array<RawMessageEntry>;
      if (!Array.isArray(rows)) return null;
      return this.mapRawMessages(rows, conv.id, conv.name);
    };

    const settledLocal = local.filter((m) => m.status !== 'streaming');
    if (settledLocal.length > 0) {
      const tail = await read(HISTORY_TAIL);
      if (tail !== null) {
        if (tail.length < HISTORY_TAIL) {
          return tail;
        }
        const firstId = tail[0].id;
        const at = settledLocal.findIndex((m) => m.id === firstId);
        if (at >= 0) {
          const tailIds = new Set<string>(tail.map((m) => m.id));
          const hasDupBefore = settledLocal.slice(0, at).some((m) => tailIds.has(m.id));
          if (!hasDupBefore) {
            return [...settledLocal.slice(0, at), ...tail];
          }
        }
      }
    }
    return await read(HISTORY_PAGE);
  }

  private async prefetchRecentHistories(session: EncryptedSessionHandle): Promise<void> {
    const targets = this.conversations.slice(0, PREFETCH_CONVS);
    for (const conv of targets) {
      if (this.session !== session) return;
      try {
        let local = this.messagesByConv.get(conv.id) ?? [];
        if (local.length === 0) {
          const cached = await this.sqlite.get(`${KEY_HISTORY_PREFIX}${conv.id}`);
          if (cached) {
            const parsed = JSON.parse(cached) as Array<MessageView>;
            if (Array.isArray(parsed)) local = parsed;
          }
        }
        const merged = await this.fetchHistoryDelta(session, conv, local);
        if (!merged || this.session !== session) continue;
        const capped = merged.slice(-MAX_CACHED_HISTORY);
        this.messagesByConv.set(conv.id, capped);
        await this.sqlite.put(`${KEY_HISTORY_PREFIX}${conv.id}`, JSON.stringify(capped));
      } catch {
        // Best-effort background cache warmup.
      }
    }
  }

  setActiveConversation(conversationId: string | null): void {
    this.activeConversationId = conversationId;
  }

  private handleDesktopEvent(eventName: string, payloadJson: string, seq?: number): void {
    if (typeof seq === 'number' && seq > this.lastEventSeq) {
      this.lastEventSeq = seq;
    }
    let payload: ChatEventPayload = {};
    try {
      payload = JSON.parse(payloadJson) as ChatEventPayload;
    } catch {
      payload = {};
    }

    if (eventName === 'chat.delta') {
      const targetId = payload.groupId ?? payload.botId ?? this.activeConversationId;
      const deltaText = payload.text ?? '';
      if (!targetId) return;
      if (payload.runId) {
        this.activeRunIdByConv.set(targetId, payload.runId);
      }
      if (!deltaText) {
        this.notify();
        return;
      }
      const conv = this.conversations.find((c) => c.id === targetId);
      const list = [...(this.messagesByConv.get(targetId) ?? [])];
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
      this.messagesByConv.set(targetId, list);
      this.notify();
      return;
    }

    if (
      eventName === 'chat.message' ||
      eventName === 'chat.done' ||
      eventName === 'chat.error' ||
      eventName === 'sidebar.changed'
    ) {
      const targetId = payload.groupId ?? payload.botId ?? this.activeConversationId;
      if (targetId && (eventName === 'chat.done' || eventName === 'chat.error')) {
        this.activeRunIdByConv.delete(targetId);
      }
      if (targetId && targetId === this.activeConversationId) {
        this.loadHistory(targetId);
      }
      if (eventName === 'chat.done' || eventName === 'chat.message') {
        this.loadConversationPreviews();
      }
      return;
    }

    if (
      eventName === 'inbox.changed' ||
      eventName === 'approval.requested' ||
      eventName === 'approval.resolved'
    ) {
      this.refreshApprovals();
      this.refreshRoutineProposals();
      this.refreshHeldPlans();
      return;
    }

    if (eventName === 'runs.changed' || eventName === 'routines.changed' || eventName === 'routines.proposal.changed') {
      this.refreshTasks();
      this.refreshRoutineProposals();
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
      if (this.activeConversationId) {
        this.loadChatControls(this.activeConversationId);
      }
      return;
    }

    if (
      eventName === 'groups.plan.changed' ||
      eventName === 'teams.dispatch.changed' ||
      eventName === 'teams.health.changed'
    ) {
      this.refreshHeldPlans();
      if (this.activeConversationId) {
        this.loadChatControls(this.activeConversationId);
      }
      return;
    }

    if (eventName === 'todos.changed') {
      this.refreshTodos();
      return;
    }

    if (eventName === 'remote.offline.changed') {
      try {
        const off = JSON.parse(payloadJson) as OfflineChangedPayload;
        if (off.clear) {
          this.clearOfflineSecrets();
          return;
        }
      } catch {
        // Fall through to manifest refresh.
      }
      this.refreshOfflineManifest();
    }
  }

  async loadHistory(conversationId: string): Promise<void> {
    const conv = this.conversations.find((c) => c.id === conversationId);
    if (!conv) {
      hilog.warn(0x0000, 'PiBotLink', 'chat.history.skip conv_not_found=%{public}s', conversationId);
      return;
    }

    // Hydrate cached messages immediately for instant first frame & offline reading.
    if ((this.messagesByConv.get(conversationId) ?? []).length === 0) {
      try {
        const cached = await this.sqlite.get(`${KEY_HISTORY_PREFIX}${conversationId}`);
        if (cached) {
          const parsed = JSON.parse(cached) as Array<MessageView>;
          if (Array.isArray(parsed) && parsed.length > 0) {
            this.messagesByConv.set(conversationId, parsed);
            this.notify();
          }
        }
      } catch {
        // Ignore cache read failure.
      }
    }

    if (!this.session) return;
    const session = this.session;
    const existingLocal = this.messagesByConv.get(conversationId) ?? [];
    this.loadingHistoryConvId = conversationId;
    this.notify();

    try {
      const mapped = await this.fetchHistoryDelta(session, conv, existingLocal);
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
      this.messagesByConv.set(conversationId, capped);
      this.hasMoreHistoryByConv.set(conversationId, mapped.length >= HISTORY_PAGE);
      // Track active streaming runId if any message is currently streaming.
      let streamingRun: string | undefined;
      for (let i = capped.length - 1; i >= 0; i--) {
        if (capped[i].status === 'streaming' && capped[i].runId) {
          streamingRun = capped[i].runId;
          break;
        }
      }
      if (streamingRun) {
        this.activeRunIdByConv.set(conversationId, streamingRun);
      } else {
        this.activeRunIdByConv.delete(conversationId);
      }
      await this.sqlite.put(`${KEY_HISTORY_PREFIX}${conversationId}`, JSON.stringify(capped));

      if (capped.length > 0) {
        const last = capped[capped.length - 1];
        const preview = this.toPreviewLine(last.text);
        this.conversations = this.conversations.map((c) =>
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
      if (this.loadingHistoryConvId === conversationId) {
        this.loadingHistoryConvId = null;
      }
      this.notify();
    }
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

  private applyLanguagePref(): void {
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
    this.applyLanguagePref();
    this.notify();
    await this.sqlite.put(KEY_LANGUAGE_PREF, pref);
  }

  private applyAppearancePref(): void {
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

  async unpairComputer(computerId: string): Promise<void> {
    const wasActive = this.activeComputerId === computerId;
    if (wasActive && this.session) {
      this.session.close();
      this.session = null;
    }
    await this.secureStore.remove(`${SECRET_CRED_PREFIX}${computerId}`);
    await this.sqlite.remove(`${KEY_PHONE_PHOTOS_PREFIX}${computerId}`);
    await this.clearOfflineSecrets();
    if (wasActive) {
      // Everything cached below came from this computer.
      await this.sqlite.remove(KEY_CONVERSATIONS);
      await this.sqlite.remove(KEY_OUTBOX);
      await this.sqlite.remove(KEY_TODOS);
      await this.sqlite.remove(KEY_TODO_QUEUE);
      await this.sqlite.removePrefix(KEY_HISTORY_PREFIX);
      this.todoQueue = [];
      this.messagesByConv.clear();
      this.controlsByConv.clear();
      this.activeRunIdByConv.clear();
      this.todos = [];
      this.heldPlans = [];
      this.tasks = [];
    }
    await this.mediaFiles.clearCache();

    this.computers = this.computers.filter((c) => c.id !== computerId);
    await this.sqlite.put(KEY_COMPUTERS, JSON.stringify(this.computers));
    if (wasActive) {
      this.activeComputerId = this.computers[0]?.id ?? null;
      if (this.activeComputerId) {
        await this.sqlite.put(KEY_ACTIVE_COMPUTER, this.activeComputerId);
      } else {
        await this.sqlite.remove(KEY_ACTIVE_COMPUTER);
      }
      this.connectionPath = 'offline';
      this.conversations = [];
      this.approvals = [];
    }
    this.notify();
  }

  /**
   * Removes every delivered offline model key from the asset store together with the offline
   * manifest and prompts. The next connection re-delivers what the computer still allows.
   */
  private async clearOfflineSecrets(): Promise<void> {
    const rawIdx = await this.sqlite.get(KEY_OFFLINE_KEY_INDEX);
    if (rawIdx) {
      try {
        const entries = JSON.parse(rawIdx) as Array<OfflineKeyIndexEntry>;
        if (Array.isArray(entries)) {
          for (const entry of entries) {
            if (entry && entry.grantId) {
              await this.secureStore.remove(`${SECRET_OFFLINE_KEY_PREFIX}${entry.grantId}`);
            }
          }
        }
      } catch (err) {
        hilog.warn(0x0000, 'PiBotLink', 'offline.keys.clear_failed %{public}s', String(err));
      }
    }
    // Also covers keys whose index entry was lost: every grant the manifest still names.
    if (this.offlineManifest) {
      for (const m of this.offlineManifest.models) {
        await this.secureStore.remove(`${SECRET_OFFLINE_KEY_PREFIX}${m.grantId}`);
      }
    }
    await this.sqlite.remove(KEY_OFFLINE_KEY_INDEX);
    await this.sqlite.remove(KEY_OFFLINE_MANIFEST);
    await this.sqlite.remove(KEY_OFFLINE_LEDGER);
    await this.sqlite.remove(KEY_OFFLINE_UPLOADS);
    await this.sqlite.removePrefix(KEY_OFFLINE_PROMPT_PREFIX);
    this.offlineManifest = null;
    this.offlineLedger = [];
    this.pendingOfflineUploads = [];
  }

  private async uploadAttachment(att: PickedAttachment): Promise<string | null> {
    if (!this.session || att.bytes <= 0) return null;
    const SLICE_BYTES = 196608; // (262144 / 4) * 3
    const total = Math.ceil(att.bytes / 3) * 4;
    const isImage = att.mimeType.startsWith('image/');
    let uploadId: string | undefined;
    for (let at = 0; at < att.bytes; at += SLICE_BYTES) {
      const length = Math.min(SLICE_BYTES, att.bytes - at);
      const chunk = await this.mediaFiles.readChunkBase64(att.uri, at, length);
      const params: UploadChunkRpcParams = {
        uploadId,
        kind: isImage ? 'image' : 'file',
        name: att.name,
        mimeType: att.mimeType,
        total,
        offset: Math.floor(at / 3) * 4,
        chunk,
      };
      const raw = await this.session.callJson('remote.share.upload', JSON.stringify(params));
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
    const conv = this.conversations.find((c) => c.id === conversationId);
    const msgAttachments: Array<MessageAttachmentView> = attachments.map(
      (a): MessageAttachmentView => ({
        name: a.name,
        kind: a.mimeType.startsWith('image/') ? 'image' : 'file',
      }),
    );
    const msg: MessageView = {
      id: this.crypto.randomUuid(),
      conversationId,
      role: 'user',
      senderName: t('meLabel'),
      text: trimmed || (msgAttachments.length > 0 ? t('attachmentPlaceholder') : ''),
      createdAt: new Date().toISOString(),
      status: this.session ? 'sent' : 'queued',
      attachments: msgAttachments.length > 0 ? msgAttachments : undefined,
    };
    const existing = [...(this.messagesByConv.get(conversationId) ?? [])];
    existing.push(msg);
    this.messagesByConv.set(conversationId, existing);
    this.notify();

    if (this.session) {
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
        await this.session.callJson('chat.send', JSON.stringify(params));
      } catch (err) {
        hilog.warn(0x0000, 'PiBotLink', 'chat.send.failed %{public}s', String(err));
      }
    } else if (trimmed.length > 0) {
      if (conv?.kind === 'bot' && this.canReplyOffline(conversationId)) {
        await this.sendOfflineDirectReply(conversationId, trimmed);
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
      const raw = await this.sqlite.get(KEY_OUTBOX);
      const list: Array<QueuedOutboxItem> = raw ? (JSON.parse(raw) as Array<QueuedOutboxItem>) : [];
      list.push(item);
      await this.sqlite.put(KEY_OUTBOX, JSON.stringify(list));
    } catch {
      // Best-effort offline queue persistence.
    }
  }

  private async drainQueuedMessages(): Promise<void> {
    if (!this.session) return;
    try {
      const raw = await this.sqlite.get(KEY_OUTBOX);
      if (!raw) return;
      const list = JSON.parse(raw) as Array<QueuedOutboxItem>;
      if (!Array.isArray(list) || list.length === 0) return;
      const remaining: Array<QueuedOutboxItem> = [];
      for (const item of list) {
        if (!this.session) {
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
          await this.session.callJson('chat.send', JSON.stringify(params));
          const msgs = this.messagesByConv.get(item.conversationId);
          if (msgs) {
            this.messagesByConv.set(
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
      await this.sqlite.put(KEY_OUTBOX, JSON.stringify(remaining));
      this.notify();
    } catch {
      // Ignore outbox drain error.
    }
  }

  async markConversationRead(conversationId: string): Promise<void> {
    const conv = this.conversations.find((c) => c.id === conversationId);
    if (!conv) return;
    this.conversations = this.conversations.map((c) =>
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
    this.notify();
    if (this.session) {
      const convKey = conv.kind === 'bot' ? `dm:${conv.id}` : `group:${conv.id}`;
      this.session.callJson('sidebar.read', JSON.stringify({ conversationKey: convKey })).catch(() => {});
    }
  }

  async readAttachmentPreview(
    messageId: string,
    attachmentId: string,
  ): Promise<AttachmentPreviewData | null> {
    if (!this.session || !attachmentId) return null;
    try {
      const firstParams: PreviewReadRpcParams = { attachmentId, messageId, offset: 0 };
      const firstRaw = await this.session.callJson('remote.preview.read', JSON.stringify(firstParams));
      const first = JSON.parse(firstRaw) as PreviewReadRpcResult;
      if (!first || typeof first.chunk !== 'string') return null;
      const chunks: Array<string> = [first.chunk];
      let offset = first.chunk.length;
      const total = typeof first.total === 'number' ? first.total : offset;
      const revision = first.revision;
      const MAX_PREVIEW_LEN = 4 * 1024 * 1024;
      while (offset < total && offset < MAX_PREVIEW_LEN) {
        const nextParams: PreviewReadRpcParams = { attachmentId, messageId, offset, revision };
        const nextRaw = await this.session.callJson('remote.preview.read', JSON.stringify(nextParams));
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

  async abortTaskRun(runId: string): Promise<boolean> {
    if (!this.session || !runId) return false;
    try {
      await this.session.callJson('chat.abort', JSON.stringify({ runId }));
      await this.refreshTasks();
      return true;
    } catch {
      return false;
    }
  }

  async refreshHeldPlans(): Promise<void> {
    if (!this.session) return;
    const session = this.session;
    try {
      const listParam: InboxPlanListParam = { kind: 'group_plan', limit: 20 };
      const raw = await session.callJson('inbox.list', JSON.stringify(listParam));
      const items = JSON.parse(raw) as Array<RawInboxPlanItem>;
      if (!Array.isArray(items)) return;
      const out: Array<HeldPlanView> = [];
      for (const item of items) {
        if (item.kind !== 'group_plan' || !item.groupId || !item.card?.id) continue;
        if (item.card.status !== 'started') continue;
        try {
          const p: GroupPlanProgressParam = {
            groupId: item.groupId,
            workflowRunId: item.card.id,
          };
          const progRaw = await session.callJson('groups.plan.progress', JSON.stringify(p));
          const prog = JSON.parse(progRaw) as RawPlanProgressResult;
          if (prog.choice && (prog.status === 'running' || prog.status === 'waiting')) {
            const grp = this.conversations.find((c) => c.id === item.groupId);
            out.push({
              groupId: item.groupId,
              groupName: item.groupName ?? grp?.name ?? t('groupChat'),
              workflowRunId: prog.workflowRunId ?? item.card.id,
              goal: item.card.goal ?? item.card.title ?? t('collabPlanFallback'),
              reason: prog.reason ?? t('heldPlanReasonFallback'),
              doneSteps: typeof prog.done === 'number' ? prog.done : 0,
              totalSteps: typeof prog.total === 'number' ? prog.total : 0,
            });
          }
        } catch {
          // Ignore individual progress read error.
        }
      }
      if (this.session === session) {
        this.heldPlans = out;
        this.notify();
      }
    } catch {
      // Optional on older desktops.
    }
  }

  async chooseHeldPlan(
    plan: HeldPlanView,
    choice: 'continue' | 'stop' | 'new_plan',
  ): Promise<string | null> {
    if (!this.session) return null;
    try {
      const p: GroupPlanChooseParam = {
        groupId: plan.groupId,
        workflowRunId: plan.workflowRunId,
        choice,
        confirmed: true,
      };
      const raw = await this.session.callJson('groups.plan.choose', JSON.stringify(p));
      const res = JSON.parse(raw) as RawPlanChooseResult;
      await this.refreshHeldPlans();
      return res?.newPlanGoal ?? '';
    } catch {
      return null;
    }
  }

  async readRunReceipt(runId: string): Promise<RunReceiptView | null> {
    if (!this.session || !runId) return null;
    try {
      const p: RunReceiptParam = { runId };
      const raw = await this.session.callJson('runs.receipt', JSON.stringify(p));
      const res = JSON.parse(raw) as RawRunReceiptResult;
      return {
        runId,
        status: res.status ?? 'done',
        durationMs: typeof res.durationMs === 'number' ? res.durationMs : 0,
        toolCount:
          typeof res.toolCount === 'number'
            ? res.toolCount
            : typeof res.toolsCount === 'number'
              ? res.toolsCount
              : 0,
        filesChanged: typeof res.filesChanged === 'number' ? res.filesChanged : 0,
        tokens: typeof res.totalTokens === 'number' ? res.totalTokens : 0,
        summary: res.summary ?? '',
      };
    } catch {
      return null;
    }
  }

  async loadOlderHistory(conversationId: string): Promise<boolean> {
    if (!this.session || this.loadingOlderConvId === conversationId) return false;
    const conv = this.conversations.find((c) => c.id === conversationId);
    const current = this.messagesByConv.get(conversationId) ?? [];
    if (!conv || current.length === 0) return false;
    const oldestId = current[0].id;
    this.loadingOlderConvId = conversationId;
    this.notify();
    try {
      const params: ChatHistoryRpcParams = {
        botId: conv.kind === 'bot' ? conv.id : undefined,
        groupId: conv.kind === 'group' ? conv.id : undefined,
        topicId: conv.topicId,
        before: oldestId,
        limit: HISTORY_PAGE,
      };
      const raw = await this.session.callJson('chat.history', JSON.stringify(params));
      const rows = JSON.parse(raw) as Array<RawMessageEntry>;
      if (!Array.isArray(rows) || rows.length === 0) {
        this.hasMoreHistoryByConv.set(conversationId, false);
        return false;
      }
      const older = this.mapRawMessages(rows, conv.id, conv.name);
      const existingIds = new Set<string>(current.map((m) => m.id));
      const uniqueOlder = older.filter((m) => !existingIds.has(m.id));
      this.hasMoreHistoryByConv.set(conversationId, rows.length >= HISTORY_PAGE);
      if (uniqueOlder.length > 0) {
        this.messagesByConv.set(conversationId, [...uniqueOlder, ...current]);
        return true;
      }
      return false;
    } catch (err) {
      hilog.warn(0x0000, 'PiBotLink', 'chat.history.older.failed %{public}s', String(err));
      return false;
    } finally {
      if (this.loadingOlderConvId === conversationId) {
        this.loadingOlderConvId = null;
      }
      this.notify();
    }
  }

  getChatControls(conversationId: string): ChatControlsView {
    return (
      this.controlsByConv.get(conversationId) ?? {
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
    if (!this.session) return;
    const session = this.session;
    const conv = this.conversations.find((c) => c.id === conversationId);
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
    const topicId = this.conversations.find((c) => c.id === conversationId)?.topicId ?? conv.topicId;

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
                list.push({
                  id: item.id ?? this.crypto.randomUuid(),
                  title: item.title ?? item.content ?? '',
                  status: item.status ?? 'pending',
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
    if (this.session === session) {
      this.controlsByConv.set(conversationId, next);
      this.notify();
    }
  }

  private updateConvTopicId(conversationId: string, topicId: string): void {
    this.conversations = this.conversations.map((c) =>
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
    if (!this.session) return false;
    const conv = this.conversations.find((c) => c.id === conversationId);
    if (!conv) return false;
    try {
      if (conv.kind === 'bot') {
        await this.session.callJson('topics.switch', JSON.stringify({ botId: conv.id, topicId }));
      } else {
        await this.session.callJson(
          'groups.topics.switch',
          JSON.stringify({ groupId: conv.id, topicId }),
        );
      }
      this.updateConvTopicId(conversationId, topicId);
      this.messagesByConv.set(conversationId, []);
      this.notify();
      await Promise.all([this.loadHistory(conversationId), this.loadChatControls(conversationId)]);
      return true;
    } catch (err) {
      hilog.warn(0x0000, 'PiBotLink', 'topic.switch.failed %{public}s', String(err));
      return false;
    }
  }

  async createTopic(conversationId: string): Promise<boolean> {
    if (!this.session) return false;
    const conv = this.conversations.find((c) => c.id === conversationId);
    if (!conv) return false;
    try {
      let newTopicId = '';
      if (conv.kind === 'bot') {
        const raw = await this.session.callJson('topics.create', JSON.stringify({ botId: conv.id }));
        const res = JSON.parse(raw) as Record<string, Object>;
        newTopicId = String(res['id'] ?? '');
      } else {
        const raw = await this.session.callJson(
          'groups.topics.create',
          JSON.stringify({ groupId: conv.id, requestId: this.crypto.randomUuid() }),
        );
        const res = JSON.parse(raw) as Record<string, Object>;
        newTopicId = String(res['conversationId'] ?? '');
      }
      if (newTopicId) {
        this.updateConvTopicId(conversationId, newTopicId);
        this.messagesByConv.set(conversationId, []);
        this.notify();
        await Promise.all([this.loadHistory(conversationId), this.loadChatControls(conversationId)]);
        return true;
      }
      return false;
    } catch (err) {
      hilog.warn(0x0000, 'PiBotLink', 'topic.create.failed %{public}s', String(err));
      return false;
    }
  }

  async setWorkplaceFolder(conversationId: string, folderId: string): Promise<boolean> {
    if (!this.session) return false;
    const conv = this.conversations.find((c) => c.id === conversationId);
    if (!conv || conv.kind !== 'bot' || !conv.topicId) return false;
    try {
      await this.session.callJson(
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
    if (!this.session) return false;
    const conv = this.conversations.find((c) => c.id === conversationId);
    if (!conv || conv.kind !== 'bot' || !conv.topicId) return false;
    const controls = this.getChatControls(conversationId);
    try {
      await this.session.callJson(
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
    if (!this.session) return false;
    const conv = this.conversations.find((c) => c.id === conversationId);
    if (!conv || !conv.topicId) return false;
    try {
      await this.session.callJson(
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
    const runId = this.activeRunIdByConv.get(conversationId);
    if (!this.session || !runId) return false;
    try {
      await this.session.callJson('chat.abort', JSON.stringify({ runId }));
      this.activeRunIdByConv.delete(conversationId);
      this.notify();
      return true;
    } catch (err) {
      hilog.warn(0x0000, 'PiBotLink', 'chat.abort.failed %{public}s', String(err));
      return false;
    }
  }

  async compactTopic(conversationId: string): Promise<boolean> {
    if (!this.session) return false;
    const conv = this.conversations.find((c) => c.id === conversationId);
    if (!conv || conv.kind !== 'bot' || !conv.topicId) return false;
    try {
      await this.session.callJson(
        'chat.compact',
        JSON.stringify({
          botId: conv.id,
          conversationId: conv.topicId,
          requestId: this.crypto.randomUuid(),
          fork: false,
        }),
      );
      await this.loadHistory(conversationId);
      return true;
    } catch (err) {
      hilog.warn(0x0000, 'PiBotLink', 'chat.compact.failed %{public}s', String(err));
      return false;
    }
  }

  async retryFromMessage(conversationId: string, messageId: string): Promise<boolean> {
    if (!this.session) return false;
    const conv = this.conversations.find((c) => c.id === conversationId);
    if (!conv || conv.kind !== 'bot' || !conv.topicId) return false;
    try {
      const previewRaw = await this.session.callJson(
        'chat.retryPreview',
        JSON.stringify({ botId: conv.id, conversationId: conv.topicId, messageId }),
      );
      const preview = JSON.parse(previewRaw) as RawRetryPreviewResult;
      if (!preview.hash) return false;
      await this.session.callJson(
        'chat.retryFromMessage',
        JSON.stringify({
          botId: conv.id,
          conversationId: conv.topicId,
          messageId,
          requestId: this.crypto.randomUuid(),
          hash: preview.hash,
          confirmed: true,
        }),
      );
      await this.loadHistory(conversationId);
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
    if (!this.session) return false;
    try {
      const params: QuestionAnswerRpcParams = { messageId, reply: { optionId } };
      await this.session.callJson('execution.question.answer', JSON.stringify(params));
      await this.loadHistory(conversationId);
      return true;
    } catch (err) {
      hilog.warn(0x0000, 'PiBotLink', 'question.answer.failed %{public}s', String(err));
      return false;
    }
  }

  async readFileDiff(conversationId: string, filePath: string): Promise<Array<string>> {
    if (!this.session) return [];
    const conv = this.conversations.find((c) => c.id === conversationId);
    const controls = this.getChatControls(conversationId);
    if (!conv || !controls.changesRunId) return [];
    try {
      const params: ChangesDiffRpcParams = {
        conversationKey: conv.kind === 'bot' ? `dm:${conv.id}` : `group:${conv.id}`,
        topicId: conv.kind === 'bot' ? conv.topicId : undefined,
        path: filePath,
        scope: 'turn',
        runId: controls.changesRunId,
      };
      const raw = await this.session.callJson('changes.diff', JSON.stringify(params));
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

  async refreshRoutineProposals(): Promise<void> {
    if (!this.session || !this.supportsRoutineProposals) return;
    try {
      const raw = await this.session.callJson('routines.proposals', JSON.stringify({}));
      const list = JSON.parse(raw) as Array<RawRoutineProposal>;
      if (Array.isArray(list)) {
        const openItems: Array<RoutineProposalView> = [];
        for (const item of list) {
          if (item.status && item.status !== 'open') continue;
          const bot = this.conversations.find((c) => c.kind === 'bot' && c.id === item.botId);
          const draft = item.payload?.draft;
          const missing = item.payload?.missingFields ?? [];
          const preauth = draft?.preauth ?? [];
          openItems.push({
            id: item.id,
            botId: item.botId,
            botName: bot?.name ?? 'Pi',
            messageId: item.messageId ?? '',
            title: draft?.name ?? draft?.title ?? t('routineTaskFallback'),
            scheduleText: draft?.scheduleText ?? draft?.cron ?? '',
            grantsPermissions: preauth.length > 0,
            needsComputer: missing.length > 0,
            status: item.status ?? 'open',
          });
        }
        this.routineProposals = openItems;
        this.notify();
      }
    } catch (err) {
      hilog.warn(0x0000, 'PiBotLink', 'routines.proposals.failed %{public}s', String(err));
    }
  }

  async resolveRoutineProposal(proposal: RoutineProposalView, accept: boolean): Promise<boolean> {
    if (!this.session) return false;
    if (accept && proposal.needsComputer) return false;
    if (accept && proposal.grantsPermissions) {
      const auth = await this.userAuth.authenticate(t1('authAllowBotPrompt', 'bot', proposal.botName));
      if (!auth.verified) return false;
    }
    try {
      const params: RoutineProposalResolveParams = { proposalId: proposal.id, accept };
      await this.session.callJson('routines.proposal.resolve', JSON.stringify(params));
      this.routineProposals = this.routineProposals.filter((p) => p.id !== proposal.id);
      this.notify();
      return true;
    } catch (err) {
      hilog.warn(0x0000, 'PiBotLink', 'routines.proposal.resolve.failed %{public}s', String(err));
      return false;
    }
  }

  async listGroupEvidence(
    groupId: string,
    workflowRunId: string,
    stepId: string,
  ): Promise<Array<GroupEvidenceItemView>> {
    if (!this.session || !this.supportsGroupEvidence) return [];
    try {
      const params: GroupEvidenceListParams = { groupId, workflowRunId, stepId };
      const raw = await this.session.callJson('remote.groupEvidence.list', JSON.stringify(params));
      const rows = JSON.parse(raw) as Array<RawGroupEvidenceCriterion>;
      if (!Array.isArray(rows)) return [];
      return rows.map((r): GroupEvidenceItemView => {
        const st: 'pass' | 'fail' | 'unverified' =
          r.status === 'pass' ? 'pass' : r.status === 'fail' ? 'fail' : 'unverified';
        const shots = (r.screenshots ?? [])
          .filter((s) => s.available !== false)
          .map((s) => s.id);
        return {
          id: r.id,
          label: r.label ?? r.id,
          status: st,
          screenshotIds: shots,
        };
      });
    } catch (err) {
      hilog.warn(0x0000, 'PiBotLink', 'groupEvidence.list.failed %{public}s', String(err));
      return [];
    }
  }

  async listCheckpoints(conversationId: string): Promise<Array<CheckpointView>> {
    if (!this.session) return [];
    const conv = this.conversations.find((c) => c.id === conversationId);
    if (!conv) return [];
    try {
      const params: CheckpointGetParams = {
        conversationKey: conv.kind === 'bot' ? `dm:${conv.id}` : `group:${conv.id}`,
        topicId: conv.kind === 'bot' ? conv.topicId : undefined,
      };
      const raw = await this.session.callJson('changes.checkpoints.get', JSON.stringify(params));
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

  async measureLinkRtt(): Promise<number> {
    if (!this.session) {
      this.lastRttMs = -1;
      this.notify();
      return -1;
    }
    const t0 = Date.now();
    try {
      const raw = await this.session.callJson('app.about');
      const rtt = Math.max(1, Date.now() - t0);
      this.lastRttMs = rtt;
      try {
        const about = JSON.parse(raw) as AppAboutResult;
        if (about?.version) this.desktopVersion = about.version;
      } catch {
        // Ignore parse error; RTT measurement succeeded.
      }
      this.notify();
      return rtt;
    } catch {
      this.lastRttMs = -1;
      this.notify();
      return -1;
    }
  }

  async fetchApprovalPhoneReview(approvalId: string): Promise<PhoneDraftReviewView | null> {
    if (!this.session || !approvalId) return null;
    try {
      const params: PhoneReviewRpcParams = { id: approvalId };
      const raw = await this.session.callJson('approvals.phoneReview', JSON.stringify(params));
      const res = JSON.parse(raw) as PhoneReviewRpcResult;
      return {
        kind: res.kind ?? 'ready',
        target: res.target ?? '',
        content: res.content ?? '',
        contentDigest: res.contentDigest ?? '',
      };
    } catch {
      return null;
    }
  }

  async readGroupEvidenceThumbnail(
    groupId: string,
    workflowRunId: string,
    stepId: string,
    id: string,
  ): Promise<string | null> {
    if (!this.session) return null;
    try {
      const params: GroupEvidenceThumbParams = { groupId, workflowRunId, stepId, id };
      const raw = await this.session.callJson('remote.groupEvidence.thumbnail', JSON.stringify(params));
      const res = JSON.parse(raw) as RawThumbnailResult;
      if (res.data && res.data.length > 0) {
        const mime = res.mimeType ?? 'image/png';
        return res.data.startsWith('data:') ? res.data : `data:${mime};base64,${res.data}`;
      }
      return null;
    } catch {
      return null;
    }
  }

  async resolveGroupWorkflow(
    groupId: string,
    workflowRunId: string,
    stepId: string,
    action: 'retry' | 'skip' | 'accept',
  ): Promise<boolean> {
    if (!this.session) return false;
    try {
      const params: GroupWorkflowResolveParams = {
        groupId,
        workflowRunId,
        stepId,
        action,
        confirmed: true,
      };
      await this.session.callJson('groups.workflow.resolve', JSON.stringify(params));
      this.refreshHeldPlans();
      return true;
    } catch (err) {
      hilog.warn(0x0000, 'PiBotLink', 'groups.workflow.resolve.failed %{public}s', String(err));
      return false;
    }
  }

  async previewOfficeAttachment(attachmentId: string): Promise<string | null> {
    if (!this.session || !attachmentId) return null;
    try {
      const params: OfficePreviewParams = { attachmentId };
      const raw = await this.session.callJson('office.preview', JSON.stringify(params));
      const res = JSON.parse(raw) as RawOfficePreviewResult;
      const out = res.markdown ?? res.text ?? res.summary ?? '';
      return out.length > 0 ? out : null;
    } catch {
      return null;
    }
  }

  async listBackgroundCommands(botId: string): Promise<Array<BackgroundCommandView>> {
    if (!this.session || !botId) return [];
    try {
      const params: BackgroundCommandsListParams = { botId, limit: 30 };
      const raw = await this.session.callJson('backgroundCommands.list', JSON.stringify(params));
      const rows = JSON.parse(raw) as Array<RawBackgroundCommand>;
      if (!Array.isArray(rows)) return [];
      return rows.map((r): BackgroundCommandView => ({
        id: r.id ?? this.crypto.randomUuid(),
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
    if (!this.session) return [];
    try {
      const params: AuditListParams = { botId, limit: 40 };
      const raw = await this.session.callJson('audit.list', JSON.stringify(params));
      const rows = JSON.parse(raw) as Array<RawAuditEntry>;
      if (!Array.isArray(rows)) return [];
      return rows.map((r): AuditEntryView => ({
        id: r.id ?? this.crypto.randomUuid(),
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
    if (!this.session || !checkpointId) return false;
    try {
      const params: CheckpointRestoreParams = { checkpointId, confirmed: true };
      await this.session.callJson('changes.checkpoints.restore', JSON.stringify(params));
      return true;
    } catch (err) {
      hilog.warn(0x0000, 'PiBotLink', 'checkpoints.restore.failed %{public}s', String(err));
      return false;
    }
  }

  async decideApproval(
    approval: ApprovalView,
    decision: 'allow' | 'allow_remember' | 'deny',
    opts?: ApprovalResolveOptions,
  ): Promise<boolean> {
    if (approval.desktopOnly) return false;
    // Without a live session nothing reaches the computer: keep the card and report failure.
    if (!this.session) return false;
    const allow = decision !== 'deny';
    if (allow && (approval.riskLevel === 'dangerous' || Boolean(approval.specialKind))) {
      const auth = await this.userAuth.authenticate(t1('authAllowBotPrompt', 'bot', approval.botName));
      if (!auth.verified) return false;
    }
    try {
      if (approval.specialKind) {
        const reviewParams: PhoneReviewRpcParams = { id: approval.id };
        const reviewRaw = await this.session.callJson('approvals.phoneReview', JSON.stringify(reviewParams));
        const review = JSON.parse(reviewRaw) as PhoneReviewRpcResult;
        if (review.kind === 'desktop') {
          return false;
        }
        if (approval.specialKind === 'computer') {
          const cp: ComputerGrantResolveParams = {
            approvalId: approval.id,
            decision: allow ? 'allow' : 'deny',
            apps: allow ? (opts?.selectedApps ?? approval.computerApps ?? []) : undefined,
            duration: allow ? (opts?.duration ?? '15m') : undefined,
            foregroundAsk: allow ? (opts?.foregroundAsk ?? true) : undefined,
            allowCoordinates: allow ? false : undefined,
            preauthorize: allow && opts?.preauthorize ? true : undefined,
          };
          await this.session.callJson('computer.grant.resolve', JSON.stringify(cp));
        } else if (approval.specialKind === 'login') {
          const lp: CredentialsLoginResolveParams = {
            approvalId: approval.id,
            decision: allow ? 'allow' : 'deny',
            credentialId: allow ? (opts?.credentialId ?? approval.loginDefaultCredentialId) : undefined,
            remember: allow && decision === 'allow_remember' && !approval.routineRunId,
            preauthorize: allow && decision === 'allow_remember' && Boolean(approval.routineRunId) ? true : undefined,
          };
          await this.session.callJson('credentials.login.resolve', JSON.stringify(lp));
        } else if (approval.specialKind === 'draft') {
          const dp: DraftsResolveParams = {
            approvalId: approval.id,
            action: allow ? 'send' : 'discard',
            reviewedDigest: allow ? (opts?.reviewedDigest || review.contentDigest) : undefined,
          };
          await this.session.callJson('drafts.resolve', JSON.stringify(dp));
        }
      } else {
        const params: ApprovalResolveRpcParams = {
          id: approval.id,
          decision: allow ? 'allow' : 'deny',
          remember: decision === 'allow_remember',
          allowRun: allow && opts?.allowRun ? true : undefined,
          preauthorize: allow && opts?.preauthorize ? true : undefined,
          grantWindowsConsent: allow && opts?.grantWindowsConsent ? true : undefined,
          conversationId: approval.conversationId,
        };
        await this.session.callJson('approvals.resolve', JSON.stringify(params));
      }
    } catch (err) {
      hilog.warn(0x0000, 'PiBotLink', 'approvals.resolve.failed %{public}s', String(err));
      return false;
    }
    this.approvals = this.approvals.filter((a) => a.id !== approval.id);
    this.notify();
    return true;
  }

  private mapRawTodo(row: RawPersonalTodo): TodoView {
    const due = row.dueAt ?? '';
    let datePart = due.length >= 10 ? due.slice(0, 10) : '';
    let timePart: string | undefined = undefined;
    if (due.includes('T')) {
      const dt = new Date(due);
      if (Number.isFinite(dt.getTime())) {
        datePart = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
        timePart = `${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}`;
      } else if (due.length >= 16) {
        timePart = due.slice(11, 16);
      }
    }
    return {
      id: row.id,
      title: row.title ?? '',
      date: datePart,
      time: timePart,
      endDate: row.endAt ?? undefined,
      color: row.color ?? undefined,
      sticker: row.sticker ?? undefined,
      completed: row.status === 'done',
      syncState: 'synced',
      updatedAt: row.updatedAt ?? row.createdAt,
    };
  }

  private buildDueAt(date: string, time?: string): string | null {
    const d = date.trim();
    if (!d) return null;
    const tm = (time ?? '').trim();
    const m = /^(\d{1,2}):(\d{2})$/.exec(tm);
    if (m) {
      const hh = m[1].padStart(2, '0');
      const mm = m[2];
      const offMin = -new Date().getTimezoneOffset();
      const sign = offMin >= 0 ? '+' : '-';
      const absMin = Math.abs(offMin);
      const offH = String(Math.floor(absMin / 60)).padStart(2, '0');
      const offM = String(absMin % 60).padStart(2, '0');
      return `${d}T${hh}:${mm}:00${sign}${offH}:${offM}`;
    }
    return d;
  }

  async refreshTodos(month?: string): Promise<void> {
    if (!this.session) return;
    const now = new Date();
    const targetMonth =
      month ?? `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const byId: Map<string, TodoView> = new Map();
    try {
      const openParams: PersonalTodosListParams = { status: 'open', limit: 100 };
      const openRaw = await this.session.callJson('personalTodos.list', JSON.stringify(openParams));
      const openRows = JSON.parse(openRaw) as Array<RawPersonalTodo>;
      if (Array.isArray(openRows)) {
        for (const r of openRows) {
          byId.set(r.id, this.mapRawTodo(r));
        }
      }
      const doneParams: PersonalTodosListParams = {
        status: 'done',
        from: `${targetMonth}-01`,
        to: `${targetMonth}-31`,
        limit: 100,
      };
      const doneRaw = await this.session.callJson('personalTodos.list', JSON.stringify(doneParams));
      const doneRows = JSON.parse(doneRaw) as Array<RawPersonalTodo>;
      if (Array.isArray(doneRows)) {
        for (const r of doneRows) {
          byId.set(r.id, this.mapRawTodo(r));
        }
      }
      try {
        const undatedRaw = await this.session.callJson('personalTodos.undatedCount');
        const countVal = JSON.parse(undatedRaw) as number;
        if (typeof countVal === 'number') {
          this.todosUndatedCount = countVal;
        }
      } catch {
        // Optional on older desktops.
      }
      // Keep any local pending_sync items that haven't landed yet.
      for (const local of this.todos) {
        if (local.syncState === 'pending_sync' && !byId.has(local.id)) {
          byId.set(local.id, local);
        }
      }
      this.todos = Array.from(byId.values());
      this.todosSyncedAt = new Date().toISOString();
      await this.sqlite.put(KEY_TODOS, JSON.stringify(this.todos));
      hilog.info(
        0x0000,
        'PiBotLink',
        'todos.refreshed count=%{public}d undated=%{public}d',
        this.todos.length,
        this.todosUndatedCount,
      );
      this.notify();
    } catch (err) {
      hilog.warn(0x0000, 'PiBotLink', 'todos.refresh.failed %{public}s', String(err));
    }
  }

  private async enqueueTodoOp(op: QueuedTodoOp): Promise<void> {
    if (op.op === 'delete') {
      const hadUnsyncedCreate = this.todoQueue.some((q) => q.op === 'create' && q.id === op.id);
      this.todoQueue = this.todoQueue.filter((q) => q.id !== op.id);
      if (!hadUnsyncedCreate) {
        this.todoQueue.push(op);
      }
    } else if (op.op === 'update') {
      const existingCreate = this.todoQueue.find((q) => q.op === 'create' && q.id === op.id);
      if (existingCreate) {
        existingCreate.title = op.title;
        existingCreate.dueAt = op.dueAt;
        existingCreate.endAt = op.endAt;
        existingCreate.color = op.color;
        existingCreate.sticker = op.sticker;
      } else {
        this.todoQueue = this.todoQueue.filter((q) => !(q.op === 'update' && q.id === op.id));
        this.todoQueue.push(op);
      }
    } else if (op.op === 'setStatus') {
      this.todoQueue = this.todoQueue.filter((q) => !(q.op === 'setStatus' && q.id === op.id));
      this.todoQueue.push(op);
    } else {
      this.todoQueue.push(op);
    }
    await this.sqlite.put(KEY_TODO_QUEUE, JSON.stringify(this.todoQueue));
  }

  private async drainQueuedTodos(): Promise<void> {
    if (!this.session || this.todoQueue.length === 0) return;
    const session = this.session;
    const remaining: Array<QueuedTodoOp> = [];
    const idMap: Map<string, string> = new Map();
    for (let i = 0; i < this.todoQueue.length; i++) {
      if (this.session !== session) {
        for (let j = i; j < this.todoQueue.length; j++) remaining.push(this.todoQueue[j]);
        break;
      }
      const item = this.todoQueue[i];
      const resolvedId = idMap.get(item.id) ?? item.id;
      try {
        if (item.op === 'create') {
          const params: PersonalTodosCreateParams = {
            requestId: item.id,
            title: item.title ?? '',
            dueAt: item.dueAt ?? null,
            endAt: item.endAt ?? null,
            color: item.color ?? 'apricot',
            sticker: item.sticker ?? null,
          };
          const raw = await session.callJson('personalTodos.create', JSON.stringify(params));
          const created = JSON.parse(raw) as RawPersonalTodo;
          if (created && created.id) {
            idMap.set(item.id, created.id);
            const mapped = this.mapRawTodo(created);
            this.todos = this.todos.map((t) => (t.id === item.id ? mapped : t));
          }
        } else if (item.op === 'update') {
          const params: PersonalTodosUpdateParams = {
            id: resolvedId,
            title: item.title ?? '',
            dueAt: item.dueAt ?? null,
            endAt: item.endAt ?? null,
            color: item.color ?? 'apricot',
            sticker: item.sticker ?? null,
          };
          const raw = await session.callJson('personalTodos.update', JSON.stringify(params));
          const updated = JSON.parse(raw) as RawPersonalTodo;
          if (updated && updated.id) {
            const mapped = this.mapRawTodo(updated);
            this.todos = this.todos.map((t) => (t.id === resolvedId ? mapped : t));
          }
        } else if (item.op === 'setStatus') {
          const params: PersonalTodosStatusParams = {
            id: resolvedId,
            status: item.status ?? 'open',
          };
          await session.callJson('personalTodos.setStatus', JSON.stringify(params));
        } else if (item.op === 'delete') {
          const params: PersonalTodosDeleteParams = { id: resolvedId, confirmed: true };
          await session.callJson('personalTodos.delete', JSON.stringify(params));
        }
      } catch (err) {
        hilog.warn(0x0000, 'PiBotLink', 'todos.drain.failed op=%{public}s err=%{public}s', item.op, String(err));
        remaining.push(item);
      }
    }
    this.todoQueue = remaining;
    await this.sqlite.put(KEY_TODO_QUEUE, JSON.stringify(this.todoQueue));
    await this.sqlite.put(KEY_TODOS, JSON.stringify(this.todos));
    this.notify();
  }

  async addTodo(
    title: string,
    date: string,
    time?: string,
    endDate?: string,
    color?: string,
    sticker?: string,
  ): Promise<void> {
    const trimmed = title.trim();
    if (!trimmed) return;
    const reqId = this.crypto.randomUuid();
    const cleanDate = date.trim();
    const cleanEnd = cleanDate && endDate && endDate.trim() >= cleanDate ? endDate.trim() : '';
    const dueAt = this.buildDueAt(cleanDate, time);
    const endAt = cleanEnd ? cleanEnd : null;
    const finalColor = color || 'apricot';
    const finalSticker = sticker ? sticker : null;
    const item: TodoView = {
      id: reqId,
      title: trimmed,
      date: cleanDate,
      time: cleanDate ? (time?.trim() || undefined) : undefined,
      endDate: cleanEnd || undefined,
      color: finalColor,
      sticker: finalSticker || undefined,
      completed: false,
      syncState: 'pending_sync',
      updatedAt: new Date().toISOString(),
    };
    this.todos = [item, ...this.todos];
    await this.sqlite.put(KEY_TODOS, JSON.stringify(this.todos));
    this.notify();

    if (this.session) {
      const params: PersonalTodosCreateParams = {
        requestId: reqId,
        title: trimmed,
        dueAt,
        endAt,
        color: finalColor,
        sticker: finalSticker,
      };
      try {
        const raw = await this.session.callJson('personalTodos.create', JSON.stringify(params));
        const created = JSON.parse(raw) as RawPersonalTodo;
        if (created && created.id) {
          const synced = this.mapRawTodo(created);
          this.todos = this.todos.map((t) => (t.id === reqId ? synced : t));
          this.todosSyncedAt = new Date().toISOString();
          await this.sqlite.put(KEY_TODOS, JSON.stringify(this.todos));
          this.notify();
          return;
        }
      } catch (err) {
        hilog.warn(0x0000, 'PiBotLink', 'todos.create.failed %{public}s', String(err));
      }
    }
    await this.enqueueTodoOp({
      op: 'create',
      id: reqId,
      title: trimmed,
      dueAt,
      endAt,
      color: finalColor,
      sticker: finalSticker,
    });
  }

  async updateTodo(
    id: string,
    title: string,
    date: string,
    time?: string,
    endDate?: string,
    color?: string,
    sticker?: string,
  ): Promise<void> {
    const trimmed = title.trim();
    if (!trimmed) return;
    const cleanDate = date.trim();
    const cleanEnd = cleanDate && endDate && endDate.trim() >= cleanDate ? endDate.trim() : '';
    const dueAt = this.buildDueAt(cleanDate, time);
    const endAt = cleanEnd ? cleanEnd : null;
    const finalColor = color || 'apricot';
    const finalSticker = sticker ? sticker : null;
    this.todos = this.todos.map((t) =>
      t.id === id
        ? {
            id: t.id,
            title: trimmed,
            date: cleanDate,
            time: cleanDate ? (time?.trim() || undefined) : undefined,
            endDate: cleanEnd || undefined,
            color: color || t.color || 'apricot',
            sticker: sticker !== undefined ? (sticker || undefined) : t.sticker,
            completed: t.completed,
            syncState: this.session ? 'synced' : 'pending_sync',
            updatedAt: new Date().toISOString(),
          }
        : t,
    );
    await this.sqlite.put(KEY_TODOS, JSON.stringify(this.todos));
    this.notify();

    if (this.session) {
      const params: PersonalTodosUpdateParams = {
        id,
        title: trimmed,
        dueAt,
        endAt,
        color: finalColor,
        sticker: finalSticker,
      };
      try {
        const raw = await this.session.callJson('personalTodos.update', JSON.stringify(params));
        const updated = JSON.parse(raw) as RawPersonalTodo;
        if (updated && updated.id) {
          const mapped = this.mapRawTodo(updated);
          this.todos = this.todos.map((t) => (t.id === id ? mapped : t));
          this.todosSyncedAt = new Date().toISOString();
          await this.sqlite.put(KEY_TODOS, JSON.stringify(this.todos));
          this.notify();
          return;
        }
      } catch (err) {
        hilog.warn(0x0000, 'PiBotLink', 'todos.update.failed %{public}s', String(err));
      }
    }
    await this.enqueueTodoOp({
      op: 'update',
      id,
      title: trimmed,
      dueAt,
      endAt,
      color: finalColor,
      sticker: finalSticker,
    });
  }

  async toggleTodo(id: string): Promise<void> {
    const target = this.todos.find((t) => t.id === id);
    if (!target) return;
    const nextCompleted = !target.completed;
    const nextStatus: 'open' | 'done' = nextCompleted ? 'done' : 'open';
    this.todos = this.todos.map((t) =>
      t.id === id
        ? {
            id: t.id,
            title: t.title,
            date: t.date,
            time: t.time,
            endDate: t.endDate,
            color: t.color,
            sticker: t.sticker,
            completed: nextCompleted,
            syncState: this.session ? 'synced' : 'pending_sync',
            updatedAt: new Date().toISOString(),
          }
        : t,
    );
    await this.sqlite.put(KEY_TODOS, JSON.stringify(this.todos));
    this.notify();

    if (this.session) {
      const params: PersonalTodosStatusParams = {
        id,
        status: nextStatus,
      };
      try {
        await this.session.callJson('personalTodos.setStatus', JSON.stringify(params));
        this.todosSyncedAt = new Date().toISOString();
        this.notify();
        return;
      } catch (err) {
        hilog.warn(0x0000, 'PiBotLink', 'todos.setStatus.failed %{public}s', String(err));
      }
    }
    await this.enqueueTodoOp({ op: 'setStatus', id, status: nextStatus });
  }

  async deleteTodo(id: string): Promise<void> {
    this.todos = this.todos.filter((t) => t.id !== id);
    await this.sqlite.put(KEY_TODOS, JSON.stringify(this.todos));
    this.notify();

    if (this.session) {
      const params: PersonalTodosDeleteParams = { id, confirmed: true };
      try {
        await this.session.callJson('personalTodos.delete', JSON.stringify(params));
        this.todosSyncedAt = new Date().toISOString();
        this.notify();
        return;
      } catch (err) {
        hilog.warn(0x0000, 'PiBotLink', 'todos.delete.failed %{public}s', String(err));
      }
    }
    await this.enqueueTodoOp({ op: 'delete', id });
  }

  private mapRoutineStatus(
    raw?: string,
  ): 'queued' | 'running' | 'paused' | 'waiting_approval' | 'completed' | 'failed' | 'stopped' {
    if (raw === 'queued') return 'queued';
    if (raw === 'running') return 'running';
    if (raw === 'waiting') return 'waiting_approval';
    if (raw === 'done' || raw === 'completed') return 'completed';
    if (raw === 'failed' || raw === 'error') return 'failed';
    if (raw === 'stopped' || raw === 'cancelled' || raw === 'aborted') return 'stopped';
    return 'completed';
  }

  async refreshTasks(): Promise<void> {
    if (!this.session) return;
    const fromIso = new Date(Date.now() - 3 * 24 * 3600 * 1000).toISOString();
    try {
      const histParams: RoutinesHistoryParams = { from: fromIso, limit: 100 };
      const histRaw = await this.session.callJson('routines.history', JSON.stringify(histParams));
      const rows = JSON.parse(histRaw) as Array<RawRoutineRun>;
      if (Array.isArray(rows)) {
        this.tasks = rows.map((r): TaskRunView => {
          const st = this.mapRoutineStatus(r.status);
          return {
            id: r.id,
            routineId: r.routineId,
            kind: 'routine',
            title: r.taskName ?? r.routineName ?? r.title ?? '',
            botName: r.bot?.name ?? r.botName ?? 'Pi',
            status: st,
            progressText: r.errorMessage ?? '',
            progressPercent: st === 'completed' ? 100 : st === 'running' ? 60 : 0,
            createdAt: r.startedAt ?? r.scheduledFor ?? r.createdAt ?? new Date().toISOString(),
            finishedAt: r.finishedAt,
          };
        });
      }
    } catch (err) {
      hilog.warn(0x0000, 'PiBotLink', 'routines.history.failed %{public}s', String(err));
    }

    try {
      const sumRaw = await this.session.callJson('routines.summary');
      const summary = JSON.parse(sumRaw) as RawRoutineSummary;
      this.routinesPausedUntil = summary.pausedUntil ?? null;
      this.nextRoutineName = summary.next?.name ?? '';
      this.nextRoutineAt = summary.next?.at ?? '';
    } catch (err) {
      hilog.warn(0x0000, 'PiBotLink', 'routines.summary.failed %{public}s', String(err));
    }

    hilog.info(
      0x0000,
      'PiBotLink',
      'tasks.refreshed runs=%{public}d paused=%{public}s',
      this.tasks.length,
      this.routinesPausedUntil ? 'yes' : 'no',
    );
    this.notify();
  }

  async runRoutineNow(routineId: string): Promise<void> {
    if (!this.session || !routineId) return;
    const params: RoutineRunNowParams = { id: routineId };
    try {
      await this.session.callJson('routines.runNow', JSON.stringify(params));
      await this.refreshTasks();
    } catch (err) {
      hilog.warn(0x0000, 'PiBotLink', 'routines.runNow.failed %{public}s', String(err));
    }
  }

  async pauseAllRoutines(hours: number): Promise<void> {
    if (!this.session) return;
    const until = new Date(Date.now() + hours * 3600 * 1000).toISOString();
    const params: RoutinesPauseAllParams = { until };
    try {
      await this.session.callJson('routines.pauseAll', JSON.stringify(params));
      await this.refreshTasks();
    } catch (err) {
      hilog.warn(0x0000, 'PiBotLink', 'routines.pauseAll.failed %{public}s', String(err));
    }
  }

  async resumeAllRoutines(): Promise<void> {
    if (!this.session) return;
    try {
      await this.session.callJson('routines.resumeAll');
      await this.refreshTasks();
    } catch (err) {
      hilog.warn(0x0000, 'PiBotLink', 'routines.resumeAll.failed %{public}s', String(err));
    }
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

  async refreshOfflineManifest(): Promise<void> {
    if (!this.session) return;
    const session = this.session;
    try {
      let index: Array<OfflineKeyIndexEntry> = [];
      const rawIdx = await this.sqlite.get(KEY_OFFLINE_KEY_INDEX);
      if (rawIdx) {
        try {
          const parsedIdx = JSON.parse(rawIdx) as Array<OfflineKeyIndexEntry>;
          if (Array.isArray(parsedIdx)) index = parsedIdx;
        } catch {
          index = [];
        }
      }
      const params: OfflineManifestRpcParams = {
        ifVersion: this.offlineManifest?.version,
        keys: index,
      };
      const raw = await session.callJson('remote.offline.manifest', JSON.stringify(params));
      const res = JSON.parse(raw) as OfflineManifestRpcResult;
      const manifest = res.manifest ?? this.offlineManifest;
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
          await this.secureStore.set(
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
          this.secureStore.remove(`${SECRET_OFFLINE_KEY_PREFIX}${grantId}`).catch(() => {});
        }
      });
      await this.sqlite.put(KEY_OFFLINE_KEY_INDEX, JSON.stringify(nextIndex));
      await this.sqlite.put(KEY_OFFLINE_MANIFEST, JSON.stringify(manifest));
      this.offlineManifest = manifest;

      // Best-effort fetch system prompts for offline-enabled bots.
      for (const bot of manifest.bots) {
        if (this.session !== session) break;
        if (!bot.offline || !bot.snapshotVersion) continue;
        try {
          const snapRaw = await session.callJson(
            'remote.offline.snapshot',
            JSON.stringify({ botId: bot.id }),
          );
          const snap = JSON.parse(snapRaw) as OfflineSnapshotRpcResult;
          if (snap?.systemPrompt) {
            await this.sqlite.put(`${KEY_OFFLINE_PROMPT_PREFIX}${bot.id}`, snap.systemPrompt);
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
      this.conversations = this.conversations.map((c) =>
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
      this.notify();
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
    if (!this.offlineManifest) return false;
    const bot = this.offlineManifest.bots.find((b) => b.id === botId);
    if (!bot || !bot.offline || !bot.grantId) return false;
    const model = this.offlineManifest.models.find(
      (m) => m.grantId === bot.grantId && m.delivered,
    );
    return Boolean(model);
  }

  private async sendOfflineDirectReply(conversationId: string, userText: string): Promise<void> {
    if (!this.offlineManifest) return;
    const bot = this.offlineManifest.bots.find((b) => b.id === conversationId);
    if (!bot || !bot.grantId) return;
    const model = this.offlineManifest.models.find(
      (m) => m.grantId === bot.grantId && m.delivered,
    );
    if (!model) return;
    const rawCred = await this.secureStore.get(`${SECRET_OFFLINE_KEY_PREFIX}${model.grantId}`);
    if (!rawCred) return;
    let cred: StoredOfflineCred | null = null;
    try {
      cred = JSON.parse(rawCred) as StoredOfflineCred;
    } catch {
      return;
    }
    if (!cred?.key) return;

    const systemPrompt =
      (await this.sqlite.get(`${KEY_OFFLINE_PROMPT_PREFIX}${conversationId}`)) ??
      `You are ${bot.name}. Reply concisely to the user.`;
    const history = this.messagesByConv.get(conversationId) ?? [];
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

    const replyId = this.crypto.randomUuid();
    const conv = this.conversations.find((c) => c.id === conversationId);
    const placeholder: MessageView = {
      id: replyId,
      conversationId,
      role: 'assistant',
      senderName: `${conv?.name ?? bot.name} · ${t('offlineTag')}`,
      text: t('offlineReplying'),
      createdAt: new Date().toISOString(),
      status: 'streaming',
    };
    this.messagesByConv.set(conversationId, [...history, placeholder]);
    this.notify();

    const client = http.createHttp();
    try {
      const cleanBase = model.baseUrl.replace(/\/+$/, '');
      const headers: Record<string, string> = {};
      headers['Content-Type'] = 'application/json';
      headers['Accept'] = 'text/event-stream';
      let url = '';
      let payloadStr = '';
      const maxTok = model.maxTokens && model.maxTokens > 0 ? Math.min(model.maxTokens, 4096) : 2048;

      if (model.api === 'anthropic-messages') {
        url = cleanBase.endsWith('/v1/messages')
          ? cleanBase
          : cleanBase.endsWith('/v1')
            ? `${cleanBase}/messages`
            : `${cleanBase}/v1/messages`;
        headers['x-api-key'] = cred.key;
        headers['anthropic-version'] = '2023-06-01';
        const body: AnthropicMsgReq = {
          model: model.modelId,
          max_tokens: maxTok,
          system: systemPrompt,
          messages: recentMsgs,
          stream: true,
        };
        payloadStr = JSON.stringify(body);
      } else if (model.api === 'openai-responses') {
        url = cleanBase.endsWith('/responses') ? cleanBase : `${cleanBase}/responses`;
        headers['Authorization'] = `Bearer ${cred.key}`;
        const body: OpenAiResponsesReq = {
          model: model.modelId,
          instructions: systemPrompt,
          input: recentMsgs,
          max_output_tokens: maxTok,
          stream: true,
        };
        payloadStr = JSON.stringify(body);
      } else {
        url = cleanBase.endsWith('/chat/completions')
          ? cleanBase
          : `${cleanBase}/chat/completions`;
        headers['Authorization'] = `Bearer ${cred.key}`;
        const fullMsgs: Array<OpenAiChatMsg> = [
          { role: 'system', content: systemPrompt },
          ...recentMsgs,
        ];
        const body: OpenAiChatReq = {
          model: model.modelId,
          messages: fullMsgs,
          max_tokens: maxTok,
          stream: true,
        };
        payloadStr = JSON.stringify(body);
      }
      if (cred.headers) {
        const hKeys = Object.keys(cred.headers);
        for (let i = 0; i < hKeys.length; i++) {
          headers[hKeys[i]] = cred.headers[hKeys[i]];
        }
      }

      let replyText = '';
      let sseBuffer = '';
      const decoder = util.TextDecoder.create('utf-8');
      const appendDelta = (chunk: string): void => {
        if (!chunk) return;
        replyText += chunk;
        const cur = this.messagesByConv.get(conversationId) ?? [];
        this.messagesByConv.set(
          conversationId,
          cur.map((m): MessageView =>
            m.id === replyId
              ? {
                  id: m.id,
                  conversationId: m.conversationId,
                  role: m.role,
                  senderName: m.senderName,
                  text: replyText,
                  createdAt: m.createdAt,
                  status: 'streaming',
                }
              : m,
          ),
        );
        this.notify();
      };

      client.on('dataReceive', (ab: ArrayBuffer) => {
        const str = decoder.decodeToString(new Uint8Array(ab), { stream: true });
        sseBuffer += str;
        const lines = sseBuffer.split('\n');
        sseBuffer = lines.pop() ?? '';
        for (let i = 0; i < lines.length; i++) {
          const line = lines[i].trim();
          if (!line.startsWith('data:')) continue;
          const dataStr = line.slice(5).trim();
          if (!dataStr || dataStr === '[DONE]') continue;
          try {
            const ev = JSON.parse(dataStr) as SseEventData;
            if (model.api === 'anthropic-messages') {
              if (ev.type === 'content_block_delta' && typeof ev.delta === 'object' && ev.delta?.text) {
                appendDelta(ev.delta.text);
              }
            } else if (model.api === 'openai-responses') {
              if (ev.type === 'response.output_text.delta' && typeof ev.delta === 'string') {
                appendDelta(ev.delta);
              }
            } else {
              const c = ev.choices?.[0]?.delta?.content;
              if (typeof c === 'string' && c.length > 0) {
                appendDelta(c);
              }
            }
          } catch {
            // Ignore partial or non-JSON SSE keepalive lines.
          }
        }
      });

      const statusCode = await client.requestInStream(url, {
        method: http.RequestMethod.POST,
        header: headers,
        extraData: payloadStr,
        connectTimeout: 15000,
        readTimeout: 60000,
      });
      if (statusCode < 200 || statusCode >= 300) {
        if (!replyText) {
          replyText = t1('offlineHttpFailed', 'code', statusCode);
        }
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
      const curList = this.messagesByConv.get(conversationId) ?? [];
      const updated = curList.map((m) => (m.id === replyId ? finalMsg : m));
      this.messagesByConv.set(conversationId, updated);
      await this.sqlite.put(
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
      this.notify();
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
      const curList = this.messagesByConv.get(conversationId) ?? [];
      this.messagesByConv.set(
        conversationId,
        curList.map((m) => (m.id === replyId ? failedMsg : m)),
      );
      this.notify();
    } finally {
      client.destroy();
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
    const ledgerId = this.crypto.randomUuid();
    const userClientId = this.crypto.randomUuid();
    const assistantClientId = this.crypto.randomUuid();
    const localTopicId = this.crypto.randomUuid();
    const egressId = this.crypto.randomUuid();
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
    this.offlineLedger = [entry, ...this.offlineLedger].slice(0, 100);
    await this.sqlite.put(KEY_OFFLINE_LEDGER, JSON.stringify(this.offlineLedger));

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
    this.pendingOfflineUploads.push(turn);
    await this.sqlite.put(KEY_OFFLINE_UPLOADS, JSON.stringify(this.pendingOfflineUploads));
  }

  private async uploadPendingOfflineChats(): Promise<void> {
    if (!this.session || this.pendingOfflineUploads.length === 0) return;
    const session = this.session;
    const remaining: Array<PendingOfflineTurn> = [];
    for (let i = 0; i < this.pendingOfflineUploads.length; i++) {
      if (this.session !== session) {
        for (let j = i; j < this.pendingOfflineUploads.length; j++) {
          remaining.push(this.pendingOfflineUploads[j]);
        }
        break;
      }
      const turn = this.pendingOfflineUploads[i];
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
        this.offlineLedger = this.offlineLedger.map((e) =>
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
    this.pendingOfflineUploads = remaining;
    await this.sqlite.put(KEY_OFFLINE_UPLOADS, JSON.stringify(this.pendingOfflineUploads));
    await this.sqlite.put(KEY_OFFLINE_LEDGER, JSON.stringify(this.offlineLedger));
    this.notify();
  }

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
