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

