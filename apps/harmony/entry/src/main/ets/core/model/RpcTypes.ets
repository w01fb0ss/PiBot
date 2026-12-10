/**
 * Wire shapes for desktop RPC params/results and local persistence used by PiBotStore.
 */
export interface BotListEntry {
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

export interface GroupMemberEntry {
  botId: string;
  position?: number;
}

export interface GroupListEntry {
  id: string;
  name?: string;
  conversationId?: string;
  defaultTopicId?: string;
  members?: Array<GroupMemberEntry>;
  updatedAt?: string;
  createdAt?: string;
}

export interface ChatEventPayload {
  botId?: string;
  groupId?: string;
  conversationId?: string;
  conversationKey?: string;
  messageId?: string;
  runId?: string;
  text?: string;
}

export interface SidebarListEntry {
  conversationKey?: string;
  unread?: boolean;
  pinnedAt?: string | null;
}

export interface SidebarListResponse {
  entries?: Array<SidebarListEntry>;
}

export interface RawApprovalFact {
  kind?: string;
  label?: string;
  value?: string;
}

export interface RawApprovalStep {
  code?: string;
  reason?: string;
  text?: string;
}

export interface RawApprovalLocalized {
  title?: string;
  summary?: string;
}

export interface RawComputerGrantInfo {
  apps?: Array<string>;
}

export interface RawLoginAccount {
  id?: string;
  label?: string;
}

export interface RawLoginApprovalInfo {
  accounts?: Array<RawLoginAccount>;
}

export interface RawPendingApproval {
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

export interface ApprovalsPendingParams {
  limit: number;
}

export interface ApprovalResolveRpcParams {
  id: string;
  decision: 'allow' | 'deny';
  remember: boolean;
  allowRun?: boolean;
  preauthorize?: boolean;
  grantWindowsConsent?: boolean;
  conversationId?: string;
}

export interface PhoneReviewRpcParams {
  id: string;
}

export interface PhoneReviewRpcResult {
  kind?: string;
  target?: string;
  content?: string;
  contentDigest?: string;
}

export interface GroupEvidenceThumbParams {
  groupId: string;
  workflowRunId: string;
  stepId: string;
  id: string;
}

export interface RawThumbnailResult {
  mimeType?: string;
  data?: string;
}

export interface GroupWorkflowResolveParams {
  groupId: string;
  workflowRunId: string;
  stepId: string;
  action: 'retry' | 'skip' | 'reassign' | 'accept';
  confirmed: boolean;
}

export interface BackgroundCommandsListParams {
  botId: string;
  limit: number;
}

export interface RawBackgroundCommand {
  id?: string;
  command?: string;
  status?: string;
  startedAt?: string;
  exitCode?: number;
}

export interface AuditListParams {
  botId?: string;
  limit: number;
}

export interface RawAuditEntry {
  id?: string;
  kind?: string;
  event?: string;
  summary?: string;
  toolName?: string;
  outcome?: string;
  at?: string;
  createdAt?: string;
}

export interface OfficePreviewParams {
  attachmentId: string;
}

export interface RawOfficePreviewResult {
  text?: string;
  summary?: string;
  markdown?: string;
}

export interface ComputerGrantResolveParams {
  approvalId: string;
  decision: 'allow' | 'deny';
  apps?: Array<string>;
  duration?: string;
  foregroundAsk?: boolean;
  allowCoordinates?: boolean;
  preauthorize?: boolean;
}

export interface CredentialsLoginResolveParams {
  approvalId: string;
  decision: 'allow' | 'deny';
  credentialId?: string;
  remember?: boolean;
  preauthorize?: boolean;
}

export interface DraftsResolveParams {
  approvalId: string;
  action: 'send' | 'discard';
  reviewedDigest?: string;
}

export interface RawRoutineProposalDraft {
  name?: string;
  title?: string;
  scheduleText?: string;
  cron?: string;
  preauth?: Array<Object>;
}

export interface RawRoutineProposalPayload {
  draft?: RawRoutineProposalDraft;
  missingFields?: Array<string>;
}

export interface RawRoutineProposal {
  id: string;
  botId: string;
  messageId?: string;
  status?: string;
  payload?: RawRoutineProposalPayload;
}

export interface RoutineProposalResolveParams {
  proposalId: string;
  accept: boolean;
}

export interface AppAboutResult {
  version?: string;
}

export interface OfflineChangedPayload {
  clear?: boolean;
}

export interface GroupEvidenceListParams {
  groupId: string;
  workflowRunId: string;
  stepId: string;
}

export interface RawGroupEvidenceShot {
  id: string;
  available?: boolean;
}

export interface RawGroupEvidenceCriterion {
  id: string;
  label?: string;
  status?: string;
  screenshots?: Array<RawGroupEvidenceShot>;
}

export interface CheckpointGetParams {
  conversationKey: string;
  topicId?: string;
}

export interface RawCheckpointEntry {
  id?: string;
  label?: string;
  title?: string;
  createdAt?: string;
  fileCount?: number;
  files?: Array<Object>;
}

export interface RawCheckpointGetResult {
  checkpoints?: Array<RawCheckpointEntry>;
}

export interface CheckpointRestoreParams {
  checkpointId: string;
  confirmed: boolean;
}

export interface RawMessagePart {
  type?: string;
  text?: string;
}

export interface RawMessageTool {
  toolCallId?: string;
  tool?: string;
  status?: string;
  summary?: string;
}

export interface RawMessageAttachment {
  id?: string;
  attachmentId?: string;
  name?: string;
  kind?: string;
  mimeType?: string;
}

export interface RawQuestionOption {
  id?: string;
  label?: string;
  description?: string;
}

export interface RawExecutionPause {
  kind?: string;
  question?: string;
  prompt?: string;
  options?: Array<RawQuestionOption>;
}

export interface RawMessageUsage {
  executionPause?: RawExecutionPause;
}

export interface RawMessageEntry {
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

export interface ChatHistoryRpcParams {
  botId?: string;
  groupId?: string;
  topicId?: string;
  before?: string;
  limit: number;
}

export interface ChatSendRpcParams {
  botId?: string;
  groupId?: string;
  topicId?: string;
  text: string;
  clientMessageId: string;
  attachmentIds?: Array<string>;
}

export interface UploadChunkRpcParams {
  uploadId?: string;
  kind: 'image' | 'file';
  name: string;
  mimeType: string;
  total: number;
  offset: number;
  chunk: string;
}

export interface UploadChunkRpcResult {
  uploadId?: string;
  attachmentId?: string;
}

export interface RawTopicEntry {
  id: string;
  title?: string;
  isCurrent?: boolean;
  updatedAt?: string;
}

export interface RawWorkplaceFolder {
  id: string;
  name?: string;
  path?: string;
  association?: string;
}

export interface RawWorkplaceFoldersBox {
  folders?: Array<RawWorkplaceFolder>;
}

export interface RawHomeInfo {
  name?: string;
}

export interface RawWorkplaceGetResult {
  folderId?: string;
  workplace?: RawWorkplaceFoldersBox;
}

export interface RawWorkplacesListResult {
  home?: RawHomeInfo;
  folders?: Array<RawWorkplaceFolder>;
}

export interface ChangesTurnRpcParams {
  conversationKey: string;
  topicId?: string;
}

export interface RawExecutionModeResult {
  mode?: string;
  version?: number;
}

export interface RawYoloResult {
  enabled?: boolean;
}

export interface RawChangesFile {
  path?: string;
  status?: string;
  additions?: number;
  deletions?: number;
}

export interface RawChangesTurnResult {
  runId?: string;
  files?: Array<RawChangesFile>;
}

export interface ChangesDiffRpcParams {
  conversationKey: string;
  topicId?: string;
  path: string;
  scope: string;
  runId: string;
}

export interface RawDiffLine {
  type?: string;
  text?: string;
  content?: string;
}

export interface RawDiffHunk {
  header?: string;
  lines?: Array<RawDiffLine>;
}

export interface RawChangesDiffResult {
  diff?: string;
  patch?: string;
  hunks?: Array<RawDiffHunk>;
}

export interface QuestionAnswerReply {
  optionId: string;
}

export interface QuestionAnswerRpcParams {
  messageId: string;
  reply: QuestionAnswerReply;
}

export interface PreviewReadRpcParams {
  attachmentId: string;
  messageId: string;
  offset: number;
  revision?: string;
}

export interface PreviewReadRpcResult {
  chunk?: string;
  encoding?: string;
  offset?: number;
  total?: number;
  revision?: string;
  kind?: string;
}

export interface QueuedOutboxItem {
  clientMessageId: string;
  conversationId: string;
  kind: 'bot' | 'group';
  topicId?: string;
  text: string;
}

export interface RawPlanTodoItem {
  id?: string;
  title?: string;
  content?: string;
  status?: string;
}

export interface RawPlanTodoResult {
  items?: Array<RawPlanTodoItem>;
}

export interface RawInboxPlanCard {
  id?: string;
  status?: string;
  goal?: string;
  title?: string;
}

export interface RawInboxPlanItem {
  kind?: string;
  groupId?: string;
  groupName?: string;
  card?: RawInboxPlanCard;
}

export interface RawPlanProgressResult {
  workflowRunId?: string;
  status?: string;
  choice?: Object;
  reason?: string;
  done?: number;
  total?: number;
}

export interface RawPlanChooseResult {
  newPlanGoal?: string;
}

export interface RawRunReceiptResult {
  status?: string;
  durationMs?: number;
  toolCount?: number;
  toolsCount?: number;
  filesChanged?: number;
  totalTokens?: number;
  summary?: string;
}

export interface InboxPlanListParam {
  kind: string;
  limit: number;
}

export interface GroupPlanProgressParam {
  groupId: string;
  workflowRunId: string;
}

export interface GroupPlanChooseParam {
  groupId: string;
  workflowRunId: string;
  choice: string;
  confirmed: boolean;
}

export interface RunReceiptParam {
  runId: string;
}

export interface RawRetryPreviewResult {
  hash?: string;
}

export interface SessionUpdateRpcParams {
  foreground: boolean;
  pushToken?: string | null;
  language: 'zh' | 'en';
}

export interface RawPersonalTodo {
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

export interface PersonalTodosListParams {
  status: 'open' | 'done';
  from?: string;
  to?: string;
  limit: number;
}

export interface PersonalTodosCreateParams {
  requestId: string;
  title: string;
  dueAt: string | null;
  endAt?: string | null;
  color?: string | null;
  sticker?: string | null;
}

export interface PersonalTodosUpdateParams {
  id: string;
  title: string;
  dueAt: string | null;
  endAt?: string | null;
  color?: string | null;
  sticker?: string | null;
}

export interface PersonalTodosStatusParams {
  id: string;
  status: 'open' | 'done';
}

export interface PersonalTodosDeleteParams {
  id: string;
  confirmed: boolean;
}

export interface RawRoutineBot {
  name?: string;
}

export interface RawRoutineRun {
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

export interface RawRoutineNext {
  name?: string;
  at?: string;
}

export interface RawRoutineSummary {
  pausedUntil?: string | null;
  next?: RawRoutineNext | null;
}

export interface RoutinesHistoryParams {
  from: string;
  limit: number;
}

export interface RoutineRunNowParams {
  id: string;
}

export interface RoutinesPauseAllParams {
  until: string;
}

export interface RawBrowserTabsResult {
  tabs?: Array<Object>;
  takeover?: boolean;
}

export interface OfflineModelManifestItem {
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

export interface OfflineBotManifestItem {
  id: string;
  name: string;
  kind?: string;
  offline: boolean;
  grantId?: string | null;
  modelId?: string | null;
  snapshotVersion?: string | null;
}

export interface OfflineManifestData {
  version: string;
  language?: string;
  models: Array<OfflineModelManifestItem>;
  bots: Array<OfflineBotManifestItem>;
}

export interface OfflineKeyIndexEntry {
  grantId: string;
  digest: string;
}

export interface OfflineKeyDeliveryItem {
  grantId: string;
  key: string;
  headers?: Record<string, string>;
  digest: string;
}

export interface OfflineManifestRpcParams {
  ifVersion?: string;
  keys: Array<OfflineKeyIndexEntry>;
}

export interface OfflineManifestRpcResult {
  version: string;
  manifest?: OfflineManifestData;
  keys?: Array<OfflineKeyDeliveryItem>;
}

export interface OfflineSnapshotRpcResult {
  botId: string;
  version: string;
  systemPrompt?: string;
  reference?: string;
}

export interface StoredOfflineCred {
  key: string;
  headers?: Record<string, string>;
}

export interface OpenAiChatMsg {
  role: string;
  content: string;
}

export interface OpenAiChatReq {
  model: string;
  messages: Array<OpenAiChatMsg>;
  max_tokens?: number;
  stream?: boolean;
}

export interface OpenAiResponsesReq {
  model: string;
  instructions?: string;
  input: Array<OpenAiChatMsg>;
  max_output_tokens?: number;
  stream?: boolean;
}

export interface AnthropicMsgReq {
  model: string;
  max_tokens: number;
  system?: string;
  messages: Array<OpenAiChatMsg>;
  stream?: boolean;
}

export interface SseDeltaObj {
  text?: string;
  content?: string;
}

export interface SseChoiceObj {
  delta?: SseDeltaObj;
}

export interface SseEventData {
  type?: string;
  delta?: SseDeltaObj | string;
  choices?: Array<SseChoiceObj>;
}

export interface QueuedTodoOp {
  op: 'create' | 'update' | 'setStatus' | 'delete';
  id: string;
  title?: string;
  dueAt?: string | null;
  endAt?: string | null;
  color?: string;
  sticker?: string | null;
  status?: 'open' | 'done';
}

export interface OfflineUploadMsgPayload {
  clientId: string;
  role: 'user' | 'assistant';
  content: string;
  status: 'done' | 'error' | 'aborted';
  createdAt: string;
}

export interface OfflineUploadEgressPayload {
  clientId: string;
  at: string;
  providerId: string;
  modelId: string;
  messageCount: number;
}

export interface PendingOfflineTurn {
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

export interface OfflineUploadRpcParams {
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
