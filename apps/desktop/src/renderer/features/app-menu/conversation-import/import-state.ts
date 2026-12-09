import { AGENT_LOGOS } from "@pibot/external-agents-contract/logos";
import type { TranslationKey } from "@pibot/i18n";
import {
  type ImportLayerSpace,
  type LayerCandidate,
  type MemoryLayer,
  type MethodParams,
  type MethodResults,
  planMemoryLayers,
  REFERENCE_MEMORY_CHARS,
  REFERENCE_MEMORY_ENTRIES,
  RESIDENT_MEMORY_CHARS,
  RESIDENT_MEMORY_ENTRIES,
  RpcError,
  RpcErrorCodes,
} from "@pibot/protocol";

export const consumerSources = ["chatgpt", "claude", "gemini"] as const;
export type ConsumerSource = (typeof consumerSources)[number];
export const codingSources = ["claude-code", "codex", "cursor", "opencode", "antigravity"] as const;
export const sources = [...consumerSources, ...codingSources] as const;
export type Source = (typeof sources)[number];
export type LocalSource = (typeof codingSources)[number];
export function isConsumerSource(source: Source): source is ConsumerSource {
  return source === "chatgpt" || source === "claude" || source === "gemini";
}
export const marks: Record<Source, string> = {
  chatgpt: "C",
  claude: "A",
  "claude-code": "CC",
  codex: "Cx",
  cursor: "Cu",
  opencode: "OC",
  antigravity: "Ag",
  gemini: "G",
};
export const sourceLogos: Partial<Record<Source, string>> = {
  "claude-code": AGENT_LOGOS.claude,
  codex: AGENT_LOGOS.codex,
  cursor: AGENT_LOGOS.cursor,
  opencode: AGENT_LOGOS.opencode,
  antigravity: AGENT_LOGOS.antigravity,
};
export const localSources = new Set<Source>([
  "claude-code",
  "codex",
  "cursor",
  "opencode",
  "antigravity",
]);
export function isLocalSource(source: Source): source is LocalSource {
  return localSources.has(source);
}
export const MAX_CONVERSATION_SELECTION = 50;

export type ConversationList = MethodResults["import.listConversations"];
export type ListedConversation = ConversationList["items"][number];

export type Preview = NonNullable<MethodResults["import.preview"]>;
export type Status = MethodResults["import.status"];
export function importedTopicAction(status: Status) {
  if (status.state !== "completed" || status.cleanup || !status.importedTopics?.length)
    return undefined;
  return status.topics === 1 ? "conversationImport.openTopic" : "conversationImport.viewTopics";
}

export type Plan = MethodResults["import.reviewPlan"];
export type PlanMemory = Plan["memories"][number];
export type ProjectDiff = MethodResults["import.reviewProject"];
export type Quote = NonNullable<MethodResults["import.estimateDistillation"]>;
export type Review = MethodResults["import.reviewMemories"];
export type FolderTarget = MethodParams["import.reviewProject"]["folder"];
/** "user" is 关于你; anything else is a Bot id. */
export type Destination = "user" | string;

export const reviewOptions = { timeoutMs: 95_000 };
export const selectionPreviewOptions = { timeoutMs: 185_000 };
export const backgroundOptions = { timeoutMs: 115_000 };

export const sameFolder = (left: FolderTarget, right: FolderTarget) =>
  left.kind === right.kind &&
  (left.kind !== "folder" || (right.kind === "folder" && left.folderId === right.folderId));

/** One source project's choices; `diff` is the AGENTS.md change reviewed for `folder`. */
export type ProjectChoice = {
  on: boolean;
  botId: string;
  folder: FolderTarget;
  diff?: ProjectDiff;
  diffFor?: FolderTarget;
  diffFailed?: boolean;
  /** The user read the diff and pressed "看过了，写入". */
  confirmed: boolean;
  needsReview?: boolean;
  open: boolean;
};

export type MemoryChoice = { on?: boolean; target?: Destination; layer?: MemoryLayer };
export type MemoryPlacement = MemoryLayer | "skipped";

const emptySpace: ImportLayerSpace = {
  resident: { entries: RESIDENT_MEMORY_ENTRIES, chars: RESIDENT_MEMORY_CHARS },
  reference: { entries: REFERENCE_MEMORY_ENTRIES, chars: REFERENCE_MEMORY_CHARS },
};

export function targetSpace(plan: Plan | undefined, target: Destination): ImportLayerSpace {
  const found = plan?.space?.find((entry) => entry.target === target);
  return found ? { resident: found.resident, reference: found.reference } : emptySpace;
}

/**
 * The same placement the import makes when it writes (planMemoryLayers), per destination: what
 * the review shows is what will be saved, unless the notebook changes before confirming.
 */
export function placeMemories(
  plan: Plan | undefined,
  items: readonly { memory: PlanMemory; target: Destination; layer?: MemoryLayer }[],
) {
  const byTarget = new Map<Destination, LayerCandidate[]>();
  for (const { memory, target, layer } of items) {
    const list = byTarget.get(target) ?? [];
    list.push({
      id: memory.id,
      chars: Array.from(memory.text).length,
      layer: layer ?? memory.layer ?? "resident",
      tier: memory.tier ?? "procedural",
      order: memory.order ?? 0,
    });
    byTarget.set(target, list);
  }
  const placement = new Map<string, MemoryPlacement>();
  const overflow = new Set<string>();
  const left = new Map<Destination, ImportLayerSpace>();
  for (const [target, candidates] of byTarget) {
    const space = targetSpace(plan, target);
    const result = planMemoryLayers(candidates, space);
    const room = { resident: { ...space.resident }, reference: { ...space.reference } };
    for (const candidate of candidates) {
      const layer = result.layers.get(candidate.id) ?? "skipped";
      placement.set(candidate.id, layer);
      if (result.overflow.has(candidate.id)) overflow.add(candidate.id);
      if (layer !== "skipped") {
        room[layer].entries--;
        room[layer].chars -= candidate.chars;
      }
    }
    left.set(target, room);
  }
  return { placement, overflow, left };
}

/**
 * Whether a layer's character room deserves a mention next to its count: under a tenth of the
 * limit is left, or the characters would run out before the count at the layer's average note
 * size. Otherwise the count alone says how much fits.
 */
export function charsTight(
  left: ImportLayerSpace["resident"],
  limit: ImportLayerSpace["resident"],
): boolean {
  if (left.entries <= 0) return false;
  return left.chars < limit.chars / 10 || left.chars < left.entries * (limit.chars / limit.entries);
}

export const layerLimits: ImportLayerSpace = emptySpace;

/** One project of this batch whose work folder can hold project memory. */
export type ProjectDestination = { target: Destination; key: string; name: string };

function basename(path: string) {
  return (
    path
      .split(/[\\/]+/u)
      .filter(Boolean)
      .at(-1) ?? path
  );
}

/** The folder a project goes to, by name; the Bot's own folder holds no project memory. */
export function projectFolderName(folder: FolderTarget, plan: Plan, key: string) {
  const target = plan.projects.find((project) => project.key === key);
  if (folder.kind === "home") return undefined;
  if (folder.kind === "folder") {
    const entry = plan.folders.find(({ id }) => id === folder.folderId);
    return entry ? entry.name || basename(entry.display) : undefined;
  }
  if (folder.kind === "source") return target?.source ? basename(target.source) : undefined;
  return target ? basename(target.newDisplay) : undefined;
}

export function known(memory: PlanMemory, target: Destination) {
  return memory.known.find((entry) => entry.target === target);
}

export function startParams({
  preview,
  plan,
  botId,
  conversations,
  projects,
  memories,
  persona,
  quote,
}: {
  preview: Preview;
  plan?: Plan;
  botId: string;
  conversations: boolean;
  projects: Record<string, ProjectChoice>;
  memories: { id: string; target: Destination; layer?: MemoryLayer }[];
  persona?: { reviewId: string; botId: string };
  quote?: Quote;
}): MethodParams["import.start"] | undefined {
  const included = Object.entries(projects).filter(([, choice]) => choice.on);
  if (included.some(([, choice]) => choice.needsReview && !choice.confirmed)) return;
  const hasMemories = !!plan && memories.length > 0;
  if (!botId || (!conversations && !included.length && !hasMemories && !persona)) return;
  return {
    importId: preview.importId,
    botId,
    conversations,
    ...(included.length && {
      projects: included.map(([key, choice]) => ({
        key,
        botId: choice.botId,
        folder: choice.folder,
        ...(choice.confirmed &&
        choice.diff &&
        choice.diff.lines > 0 &&
        choice.diffFor &&
        sameFolder(choice.diffFor, choice.folder)
          ? { reviewId: choice.diff.reviewId }
          : {}),
      })),
    }),
    ...(hasMemories && plan && { memories: { reviewId: plan.reviewId, items: memories } }),
    ...(persona && { persona }),
    ...(quote && { distillationQuoteId: quote.quoteId }),
  };
}

const stage: Record<Status["state"], number> = {
  running: 0,
  completed: 1,
  undoing: 2,
  cancelled: 3,
  failed: 3,
  undone: 3,
};

export function advanceStatus(current: Status, next: Status): Status {
  if (current.importId !== next.importId || stage[next.state] < stage[current.state])
    return current;
  // A late page-write event must not hide the compensation phase of the same running batch.
  if (current.cleanup && !next.cleanup && next.state === "running") return current;
  if (next.state === "running" && !next.cleanup) {
    return {
      ...next,
      topics: Math.max(current.topics, next.topics),
      messages: Math.max(current.messages, next.messages),
    };
  }
  if (next.cleanup || next.state === "undoing") {
    return {
      ...next,
      removed: {
        ...current.removed,
        ...next.removed,
        topics: Math.max(current.removed?.topics ?? 0, next.removed?.topics ?? 0),
        messages: Math.max(current.removed?.messages ?? 0, next.removed?.messages ?? 0),
      },
    };
  }
  return next;
}

export function startError(
  error: unknown,
): Extract<TranslationKey, `conversationImport.error.${string}`> {
  if (error instanceof RpcError && error.code === RpcErrorCodes.timeout)
    return "conversationImport.error.timeout";
  const code = error instanceof RpcError ? error.message : "";
  switch (code) {
    case "import_source_unsupported":
    case "import_desktop_only":
    case "import_memory_source_unsupported":
      return "conversationImport.error.unsupported";
    case "import_preview_busy":
    case "import_busy":
      return "conversationImport.error.busy";
    case "import_topic_busy":
      return "conversationImport.error.topicBusy";
    case "import_preview_timeout":
      return "conversationImport.error.timeout";
    case "import_preview_expired":
    case "import_memory_review_expired":
    case "import_project_review_expired":
    case "import_distillation_quote_expired":
      return "conversationImport.error.expired";
    case "import_format_chatgpt":
    case "import_format_claude":
      return "conversationImport.error.formatExport";
    case "import_format_gemini":
      return "conversationImport.error.formatGemini";
    case "import_gemini_html":
      return "conversationImport.error.gemini_html";
    case "import_format_claude_code":
    case "import_format_codex":
    case "import_format_cursor":
    case "import_format_opencode":
    case "import_format_antigravity":
      return "conversationImport.error.format";
    case "import_source_changed":
      return "conversationImport.error.source_changed";
    case "import_source_in_use":
      return "conversationImport.error.source_in_use";
    case "import_project_review_changed":
      return "conversationImport.error.project_review_changed";
    case "import_limit":
      return "conversationImport.error.limit";
    case "import_target":
      return "conversationImport.error.target";
    case "import_project_unavailable":
      return "conversationImport.error.project";
    case "import_persona_unavailable":
    case "import_persona_limit":
    case "import_memory_selection_invalid":
      return "conversationImport.error.selection";
    default:
      return "conversationImport.error.internal";
  }
}

export function importErrorForSource(
  key: ReturnType<typeof startError>,
  source: Status["source"],
): ReturnType<typeof startError> {
  if (key !== "conversationImport.error.limit") return key;
  switch (source) {
    case "chatgpt":
      return "conversationImport.error.limitChatgpt";
    case "claude":
      return "conversationImport.error.limitClaude";
    case "gemini":
      return "conversationImport.error.limitGemini";
    default:
      return key;
  }
}
