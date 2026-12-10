export interface BotSettingsParams {
  botId: string;
  name?: string;
}

export interface RawBotProfile {
  id?: string;
  name?: string;
  description?: string;
  modelId?: string | null;
  model?: string;
  provider?: string;
  systemPrompt?: string;
  avatarShape?: string;
  avatarColor?: string;
  avatarEyes?: string;
  avatarImage?: string;
}

export interface RawModelEntry {
  id: string;
  name?: string;
  provider?: string;
}

export interface RawSkillEntry {
  id?: string;
  skillId?: string;
  name?: string;
  description?: string;
  enabled?: boolean;
}

export interface RawRoutineEntry {
  id: string;
  name?: string;
  title?: string;
  schedule?: string;
  cron?: string;
  enabled?: boolean;
}

export interface RawMemoryEntry {
  id: string;
  content?: string;
  summary?: string;
}

export interface BotIdParam {
  botId: string;
}

export interface BotScopedListParam {
  botId: string;
  limit: number;
}

export interface ModelsListParam {
  availableOnly: boolean;
}

export interface BotUpdateNameParam {
  botId: string;
  name: string;
}

export interface BotUpdateDescParam {
  botId: string;
  description: string;
}

export interface BotUpdateModelParam {
  botId: string;
  modelId: string;
}

export interface RoutineToggleParam {
  id: string;
  enabled: boolean;
}

export interface RoutineIdParam {
  id: string;
}

export interface MemoryRemoveParam {
  botId: string;
  id: string;
  confirmed: boolean;
}

export interface RawMemoryGraphNode {
  id: string;
  label?: string;
  memoryType?: string | null;
  usedCount?: number;
}

export interface RawMemoryGraphResult {
  nodes?: Array<RawMemoryGraphNode>;
  edges?: Array<Object>;
}

export interface MemoryGraphListParam {
  scope: string;
  ownerId: string;
  nodesLimit: number;
  edgesLimit: number;
}

export interface RawGrantEntry {
  id: string;
  category?: string;
  toolName?: string;
  scope?: string;
  summary?: string;
  label?: string;
}

export interface GrantRevokeParam {
  id: string;
}

export interface RawPermissionsResult {
  levels?: Record<string, string>;
}

export interface PermissionRowItem {
  category: string;
  level: string;
}

export interface PermissionsSetParam {
  botId: string;
  levels: Record<string, string>;
}

export interface RawConnectorEntry {
  id: string;
  name?: string;
  enabled?: boolean;
  status?: string;
}

export interface MemoryGraphDetailParam {
  scope: string;
  ownerId: string;
  id: string;
}

export interface RawMemoryGraphDetail {
  memory?: RawMemoryEntry;
  related?: Array<RawMemoryGraphNode>;
}

export type BotSheet =
  | 'none'
  | 'rename'
  | 'desc'
  | 'model'
  | 'skills'
  | 'routines'
  | 'memory'
  | 'memory_graph'
  | 'graph_detail'
  | 'permissions'
  | 'connectors'
  | 'grants';
