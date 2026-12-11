import { AvatarLookView } from "./ViewModels";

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
  requestId?: string;
  text?: string;
  state?: string;
  current?: number;
  total?: number;
}

export interface SidebarListEntry {
  conversationKey?: string;
  unread?: boolean;
  pinnedAt?: string | null;
}

export interface SidebarListResponse {
  entries?: Array<SidebarListEntry>;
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

export interface RawPlanDeliverable {
  path?: string;
}

export interface RawPlanTodoItem {
  id?: string;
  title?: string;
  content?: string;
  status?: string;
  deliverables?: Array<RawPlanDeliverable>;
}

export interface RawPlanTodoResult {
  items?: Array<RawPlanTodoItem>;
}


export interface RawRetryPreviewResult {
  hash?: string;
}

export interface SessionUpdateRpcParams {
  foreground: boolean;
  pushToken?: string | null;
  language: 'zh' | 'en';
}

