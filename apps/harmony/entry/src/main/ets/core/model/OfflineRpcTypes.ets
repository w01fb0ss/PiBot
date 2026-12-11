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
