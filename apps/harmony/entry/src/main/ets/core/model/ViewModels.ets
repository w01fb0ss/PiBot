/**
 * View models the PiBotStore publishes to pages (plain data, no behaviour).
 */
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
  files?: Array<string>;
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

export interface RecordItemView {
  id: string;
  source: 'audit' | 'routine';
  kind: string;
  category: 'chat' | 'routine' | 'command' | 'connector';
  summary: string;
  outcome: string;
  failed: boolean;
  at: string;
  botId?: string;
  groupId?: string;
  botName?: string;
  runId?: string;
  repeatKey: string;
}

export interface LanguagePackEntryView {
  locale: string;
  name: string;
  importedAt: string;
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
