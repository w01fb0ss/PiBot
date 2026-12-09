// Defines the capability ports consumed by the brain without importing memory.
import type { MemoryDraftQuote } from "@pibot/agent";
import type { Bot, Memory, MemoryProposal, MemoryRecallSnapshot } from "@pibot/protocol-base";

export interface MemoryPromptRequest {
  /** External contacts see the permitted group's notes, without personal, Bot or project notes. */
  groupOnly?: boolean;
  query: string;
  /** Trusted ingress for an authorized contact, confined to the contact's own conversation. */
  authorizedPerson?: boolean;
  /** Trusted active run identity; refreshes count once per run/note pair. */
  runId?: string;
  /** The run lifetime, which outlives a prompt preparation deadline. */
  runSignal?: AbortSignal;
  signal: AbortSignal;
  /** Canonical path of this run's local primary project folder; absent for a Bot's own folder. */
  project?: string;
  /** Receives the ids injected into this prompt so the run's receipt can list them. */
  onUsed?(ids: readonly string[]): void;
}

export interface MemoryPromptParts {
  /** Stable core-about-you snapshot and resident notes (changes rarely). */
  base: string;
  /** Dynamic per-turn notes recalled for the current query (placed after conversation history). */
  recalled: string;
}

/** The narrow memory surface used by L3 run and profile orchestration. */
export interface PersonalMemoryPort {
  active(botId: string): Bot;
  largeScopes?(
    botId: string,
    groupId?: string,
    project?: string,
    signal?: AbortSignal,
  ): readonly Memory["scope"][];
  writeTarget(
    botId: string,
    id: string,
    scope?: Memory["scope"],
    groupId?: string,
    project?: string,
  ): Pick<Memory, "text" | "scope" | "updatedAt"> | undefined;
  prompt(botId: string, request?: MemoryPromptRequest): string;
  /** Split prompt parts so stable resident memory stays prefix-cached across turns. */
  promptParts?(botId: string, request?: MemoryPromptRequest): MemoryPromptParts;
  recallParts?(botId: string, request?: MemoryPromptRequest): Promise<MemoryPromptParts>;
  /** Explicit Agent sharing, user scope only; records the included notes once. */
  sharedUser?(botId: string, signal: AbortSignal): string;
  /**
   * The notes a phone may carry offline for this Bot (user + this Bot's own, the resident
   * set the prompt would show), cut to `maxChars`. Reading them is not a use of the notes.
   */
  curated?(botId: string, request: { maxChars: number; signal: AbortSignal }): string;
  /**
   * A note a phone's offline reply proposed; it only becomes a pending proposal, never an
   * applied note. Undefined when an equal note already exists.
   */
  proposeOffline?(
    botId: string,
    messageId: string,
    input: {
      text: string;
      category: NonNullable<Memory["category"]>;
      why?: string;
      how?: string;
    },
  ): { proposalId: string } | undefined;
  /** Bounded ephemeral observations; implementations must never persist reply/tool text. */
  observeRecall?(runId: string, observation: MemoryRecallObservation): void;
  finishRecall?(runId: string): void;
  /** Cheap per-run outcome counters (applied, positive, negative); never stores content. */
  recordRunFeedback?(
    runId: string,
    outcome: { succeeded: boolean; retried?: boolean; corrected?: boolean },
  ): void;
  /** Programmatic execution-event candidate capture (no extra model calls). */
  captureExecutionEvent?(event: MemoryExecutionEvent): void;
  /** Null counters mean unavailable; consumers must not treat them as zero. */
  recallSnapshot?(botId: string, request: MemoryRecallRequest): MemoryRecallSnapshot[];
  list(botId: string): Memory[];
  proposals(botId: string): MemoryProposal[];
  undoable(botId: string): MemoryProposal[];
}

export type MemoryRecallObservation =
  | { kind: "reply"; text: string }
  | { kind: "replyEnd" }
  | { kind: "tool"; value: unknown };

export type MemoryExecutionEvent =
  | {
      kind: "retry_succeeded";
      botId: string;
      runId?: string;
      auditId?: string;
      groupId?: string;
      failedSummary: string;
      succeededSummary: string;
    }
  | {
      kind: "approval_rejected";
      botId: string;
      runId?: string;
      auditId?: string;
      groupId?: string;
      target: string;
    }
  | {
      kind: "delivered_file_edited";
      botId: string;
      runId?: string;
      auditId?: string;
      groupId?: string;
      fileName?: string;
      diffSummary: string;
    }
  | {
      kind: "group_plan_repaired";
      botId: string;
      runId?: string;
      auditId?: string;
      groupId?: string;
      repairSummary: string;
    }
  | {
      kind: "project_rule_discovered";
      botId: string;
      runId?: string;
      auditId?: string;
      groupId?: string;
      projectPath: string;
      failedCommand?: string;
      rule?: string;
    };

export interface MemoryRecallRequest {
  ids: readonly string[];
  groupId?: string;
  project?: string;
  signal: AbortSignal;
}

/** Group orchestration only consumes the prompt; mutation stays inside the memory capability. */
export interface GroupMemoryPort {
  prompt(groupId: string, botId?: string, request?: MemoryPromptRequest): string;
  /** Split prompt parts so stable resident memory stays prefix-cached across turns. */
  promptParts?(groupId: string, botId?: string, request?: MemoryPromptRequest): MemoryPromptParts;
  recallParts?(
    groupId: string,
    botId?: string,
    request?: MemoryPromptRequest,
  ): Promise<MemoryPromptParts>;
}

/** In-process producers carry trusted IDs; the capability decides whether a topic is eligible. */
export interface MemoryExtractionPort {
  boundary(conversationId: string): void;
  recordRunReceipt(botId: string, replyId: string): void;
  correction(conversationId: string, sourceMessageId: string): void;
  waitForCorrection(
    botId: string,
    destinationConversationId: string | undefined,
    signal: AbortSignal,
  ): Promise<void>;
  pause(): void;
  saveOnExit(): Promise<void>;
  resume(): void;
}

export interface MemoryPort {
  extraction?: MemoryExtractionPort;
  importDistillation?: ImportDistillationPort;
  personal: PersonalMemoryPort;
  group: GroupMemoryPort;
}

export interface ImportDistillationPort {
  estimate(botId: string, signal: AbortSignal): Promise<MemoryDraftQuote | undefined>;
  run(
    request: {
      botId: string;
      quote: MemoryDraftQuote;
      text: string;
      budget: { tokens: number; costUsd: number };
      onUsage(usage: { tokens: number; costUsd?: number }): void;
    },
    signal: AbortSignal,
  ): Promise<Array<{ text: string; category: NonNullable<Memory["category"]> }>>;
}
