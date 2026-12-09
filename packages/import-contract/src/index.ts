// Desktop clients and the import worker share a content-free preview and progress contract.
import {
  IdSchema,
  MemoryCategorySchema,
  type MemoryLayer,
  MemoryLayerSchema,
  MemorySchema,
  type MemoryTier,
  MemoryTierSchema,
} from "@pibot/protocol-base";
import { z } from "zod";

export const ImportSourceSchema = z.enum([
  "fixture",
  "chatgpt",
  "claude",
  "claude-code",
  "codex",
  "cursor",
  "opencode",
  "antigravity",
  "gemini",
]);
export type ImportSource = z.infer<typeof ImportSourceSchema>;

export const LocalImportSourceSchema = z.enum([
  "claude-code",
  "codex",
  "cursor",
  "opencode",
  "antigravity",
]);
export type LocalImportSource = z.infer<typeof LocalImportSourceSchema>;

export const MAX_IMPORT_SELECTION = 50;
/** Memories one review can carry; reference space lets a whole notebook come in at once. */
export const MAX_IMPORT_MEMORIES = 500;

const count = z.number().int().nonnegative().safe();
const memoryScope = z.enum(["user", "bot", "persona"]);
const memoryChoice = z.strictObject({
  id: IdSchema,
  text: MemorySchema.shape.text,
  category: MemoryCategorySchema,
  outcome: z.enum(["add", "duplicate", "conflict"]),
  existingText: MemorySchema.shape.text.optional(),
});
const memoryReview = z.strictObject({
  reviewId: IdSchema,
  items: z.array(memoryChoice).max(100),
  omitted: count,
  personaBefore: z.string().max(100_000).optional(),
});
export type ImportMemoryReview = z.infer<typeof memoryReview>;
export const ImportCountsSchema = z.strictObject({ topics: count, messages: count });
export type ImportCounts = z.infer<typeof ImportCountsSchema>;

export const ExportDetailsSchema = z.strictObject({
  memories: count,
  customInstructions: count,
  projects: count,
  skippedAttachments: count,
  skippedFiles: count,
});
export type ExportDetails = z.infer<typeof ExportDetailsSchema>;

export const ImportProjectKeySchema = z.string().min(1).max(160);
/** One source project (ChatGPT/Claude project, a local tool's working directory) in the batch. */
export const ImportProjectSchema = ImportCountsSchema.extend({
  key: ImportProjectKeySchema,
  /** Empty when the export carries no name (ChatGPT projects). */
  name: z.string().max(200),
  /** Knowledge pieces: Claude project docs and prompt, a selected CLAUDE.md / AGENTS.md / rule. */
  knowledge: count,
});
export type ImportProject = z.infer<typeof ImportProjectSchema>;

const preview = ImportCountsSchema.extend({
  importId: IdSchema,
  source: ImportSourceSchema,
  from: z.iso.datetime().nullable(),
  through: z.iso.datetime().nullable(),
  projectNotes: count.optional(),
  skippedRecords: count.optional(),
  /** Single conversations that exceeded per-record limits and were skipped instead of failing. */
  skippedTooLong: count.optional(),
  exportDetails: ExportDetailsSchema.optional(),
  projects: z.array(ImportProjectSchema).max(200).optional(),
  /** Messages over the per-message limit: imported as a preview with the full text attached. */
  longMessages: count.optional(),
});
export type ImportPreview = z.infer<typeof preview>;

const PROJECT_TARGET = "project:";
/**
 * The project memory of a source project imported in the same batch, named by its project key:
 * the brain resolves that project's work folder when it writes, so no path crosses the boundary.
 */
export const ImportProjectTargetSchema = z
  .string()
  .regex(/^project:[\s\S]{1,160}$/u) as z.ZodType<`project:${string}`>;
/**
 * "user" is 关于你 (every Bot can use it); a Bot id keeps the memory for that Bot only; a project
 * target keeps it for every Bot working in that project's folder.
 */
export const ImportMemoryTargetSchema = z.union([
  z.literal("user"),
  IdSchema,
  ImportProjectTargetSchema,
]);
export type ImportMemoryTarget = z.infer<typeof ImportMemoryTargetSchema>;
export const importProjectTarget = (key: string): `project:${string}` => `${PROJECT_TARGET}${key}`;
/** The project key of a project target, or undefined for 关于你 and Bot targets. */
export const importTargetProject = (target: string) =>
  target.startsWith(PROJECT_TARGET) ? target.slice(PROJECT_TARGET.length) : undefined;
const planMemory = z.strictObject({
  id: IdSchema,
  text: MemorySchema.shape.text,
  /** Preferences and personal facts default to 关于你, ways of working to the responsible Bot. */
  kind: z.enum(["preference", "method"]),
  project: ImportProjectKeySchema.optional(),
  /** Where the program rules put it before space is counted; the review can switch it. */
  layer: MemoryLayerSchema.optional(),
  /** Fill order for resident space (hard rules, then preferences, then ways of working). */
  tier: MemoryTierSchema.optional(),
  /** Higher is newer; the same order the import uses to keep the newest when space runs out. */
  order: z.number().int().nonnegative().optional(),
  /** Destinations that already know this memory; any other destination would add it. */
  known: z
    .array(
      z.strictObject({
        target: ImportMemoryTargetSchema,
        outcome: z.enum(["duplicate", "conflict"]),
        existingText: MemorySchema.shape.text.optional(),
      }),
    )
    .max(201),
});
const display = z.string().min(1).max(4096);
/** Where a project's work folder comes from; the brain resolves paths, the UI never sends one. */
export const ImportFolderTargetSchema = z.discriminatedUnion("kind", [
  /** A work folder a Bot already uses, or one just picked with workplaces.pick. */
  z.strictObject({ kind: z.literal("folder"), folderId: IdSchema }),
  /** ~/Documents/<project name>, created by the import when missing. */
  z.strictObject({ kind: z.literal("new") }),
  /** The local tool's own working directory for that project. */
  z.strictObject({ kind: z.literal("source") }),
  /** No work folder: the topics stay in the Bot's own folder and no AGENTS.md is written. */
  z.strictObject({ kind: z.literal("home") }),
]);
export type ImportFolderTarget = z.infer<typeof ImportFolderTargetSchema>;
const layerSpace = z.strictObject({
  entries: count,
  chars: count,
});
export type ImportLayerSpace = {
  resident: z.infer<typeof layerSpace>;
  reference: z.infer<typeof layerSpace>;
};
const plan = z.strictObject({
  reviewId: IdSchema,
  memories: z.array(planMemory).max(MAX_IMPORT_MEMORIES),
  /** Room left in each destination at review time; the import counts again when it writes. */
  space: z
    .array(
      z.strictObject({
        target: ImportMemoryTargetSchema,
        resident: layerSpace,
        reference: layerSpace,
      }),
    )
    .max(201)
    .optional(),
  omitted: count,
  /** A short excerpt of the custom instructions; the role comparison shows the full text. */
  instructions: z.string().max(400).optional(),
  folders: z
    .array(z.strictObject({ id: IdSchema, botId: IdSchema, name: z.string().min(1), display }))
    .max(100),
  projects: z
    .array(
      z.strictObject({
        key: ImportProjectKeySchema,
        /** ~/Documents/<name> as the user reads it (home abbreviated, platform separators). */
        newDisplay: display,
        newExists: z.boolean(),
        /** The local tool's working directory no longer exists. */
        sourceMissing: z.literal(true).optional(),
        source: display.optional(),
        /** An existing work folder whose name matches the project. */
        match: IdSchema.optional(),
      }),
    )
    .max(200),
});
export type ImportPlan = z.infer<typeof plan>;

export const MAX_IMPORT_TOPIC_REFERENCES = 50;

export const DistillationFailureReasonSchema = z.enum([
  "timeout",
  "network",
  "auth",
  "quota",
  "rate_limited",
  "overloaded",
  "no_model",
  "provider",
  "memory_quota",
  "internal",
]);
export type DistillationFailureReason = z.infer<typeof DistillationFailureReasonSchema>;

export const ImportStatusSchema = ImportCountsSchema.extend({
  importId: IdSchema,
  source: ImportSourceSchema,
  state: z.enum(["running", "completed", "cancelled", "failed", "undoing", "undone"]),
  /** Openable topics, newest activity first. The topics count covers the entire batch. */
  importedTopics: z
    .array(z.strictObject({ topicId: IdSchema, botId: IdSchema }))
    .max(MAX_IMPORT_TOPIC_REFERENCES)
    .optional(),
  cleanup: z.enum(["discarding", "undoing"]).optional(),
  cleanupBlocked: z.literal(true).optional(),
  removed: ImportCountsSchema.extend({
    memories: count.optional(),
    projectFiles: count.optional(),
  }).optional(),
  distillation: z
    .strictObject({
      conversations: count,
      memories: count.optional(),
      state: z.enum(["completed", "budget", "failed"]),
      reason: DistillationFailureReasonSchema.optional(),
    })
    .optional(),
  memories: count.optional(),
  /** Of `memories`, the ones saved as reference notes. */
  referenceMemories: count.optional(),
  /** Reviewed memories that did not fit even the reference space and were not saved. */
  skippedMemories: count.optional(),
  persona: z.literal(true).optional(),
  /** AGENTS.md files the batch wrote. */
  projectFiles: count.optional(),
  /** Folders the batch created. */
  folders: count.optional(),
  /** Hand-edited AGENTS.md files and no longer empty folders that undo kept. */
  keptProjectFiles: count.optional(),
  keptFolders: count.optional(),
  /** Single conversations skipped because they exceeded per-record limits. */
  skippedTooLong: count.optional(),
  reason: z
    .enum([
      "source_changed",
      "source_in_use",
      "format",
      "gemini_html",
      "timeout",
      "target",
      "limit",
      "interrupted",
      "internal",
      "memory_conflict",
      "memory_quota",
      "distillation",
      "project",
      "project_review_changed",
      "unsupported",
    ])
    .nullable(),
});
export type ImportStatus = z.infer<typeof ImportStatusSchema>;

/** One past batch in the import history; batches from before the history have no date. */
export const ImportHistoryItemSchema = ImportStatusSchema.extend({
  createdAt: z.iso.datetime().nullable(),
});
export type ImportHistoryItem = z.infer<typeof ImportHistoryItemSchema>;

export const ListedConversationSchema = z.strictObject({
  /** Opaque validated conversation identifier; never a filesystem path. */
  id: z.string().min(1).max(200),
  title: z.string().max(200),
  updatedAt: z.iso.datetime().nullable(),
  /** Basename or short project label, never an arbitrary full path. */
  project: z.string().max(200).optional(),
  /** True when the underlying conversation file was modified within the last 2 minutes. */
  inProgress: z.boolean().optional(),
});
export type ListedConversation = z.infer<typeof ListedConversationSchema>;

export const CannotExportReasonSchema = z.enum([
  "no_load_session",
  "agent_unavailable",
  "agent_unconfirmed",
  "unsupported",
]);
export type CannotExportReason = z.infer<typeof CannotExportReasonSchema>;

export const ImportConversationListSchema = z.strictObject({
  items: z.array(ListedConversationSchema).max(100),
  total: count,
  next: count.nullable(),
  canExportContent: z.boolean(),
  cannotExportReason: CannotExportReasonSchema.optional(),
  hasMemory: z.boolean(),
  hasProjectRules: z.boolean(),
});
export type ImportConversationList = z.infer<typeof ImportConversationListSchema>;

const importId = z.strictObject({ importId: IdSchema });
const source = z.strictObject({ source: ImportSourceSchema });
const distillationQuote = z.strictObject({
  quoteId: IdSchema,
  modelId: z.string().min(1).max(256),
  modelName: z.string().min(1).max(256),
  provider: z.string().min(1).max(256),
  providerName: z.string().min(1).max(256),
  local: z.boolean(),
  conversationCount: count,
  inputTokens: count,
  outputTokens: count,
  costUsd: z.number().nonnegative().nullable(),
});

export type ImportDistillationQuote = z.infer<typeof distillationQuote>;

export const ImportMethods = {
  "import.detect": { params: source, result: z.strictObject({ available: z.boolean() }) },
  "import.listConversations": {
    params: z.strictObject({
      source: LocalImportSourceSchema,
      query: z.string().max(200).optional(),
      cursor: count.optional(),
      limit: z.number().int().min(1).max(100).optional(),
    }),
    result: ImportConversationListSchema,
  },
  "import.preview": {
    params: source.extend({
      filterLabel: z
        .string()
        .trim()
        .min(1)
        .max(80)
        .regex(/^[^\p{Cc}]+$/u)
        .optional(),
    }),
    result: preview.nullable(),
  },
  "import.previewSelection": {
    params: z
      .strictObject({
        source: LocalImportSourceSchema,
        conversationIds: z.array(z.string().min(1).max(200)).max(MAX_IMPORT_SELECTION),
        includeMemory: z.boolean().optional(),
        includeProjectRules: z.boolean().optional(),
      })
      .refine(
        (params) =>
          params.conversationIds.length > 0 ||
          !!params.includeMemory ||
          !!params.includeProjectRules,
        "Select at least one conversation, memory, or project rule",
      ),
    result: preview,
  },
  /** The role comparison uses scope "persona"; memories are reviewed by import.reviewPlan. */
  "import.reviewMemories": {
    params: importId.extend({ botId: IdSchema, scope: memoryScope }),
    result: memoryReview,
  },
  /** Memories with their known destinations, the instructions excerpt and the folder choices. */
  "import.reviewPlan": { params: importId, result: plan },
  "import.estimateDistillation": {
    params: importId.extend({
      botId: IdSchema,
      conversations: z.boolean().optional(),
      projectKeys: z.array(ImportProjectKeySchema).max(200).optional(),
    }),
    result: distillationQuote.nullable(),
  },
  /** The AGENTS.md change one project would make in that folder; nothing is written yet. */
  "import.reviewProject": {
    params: importId.extend({ key: ImportProjectKeySchema, folder: ImportFolderTargetSchema }),
    result: z.strictObject({
      reviewId: IdSchema,
      file: z.literal("AGENTS.md"),
      folder: display,
      /** The file as the user reads it (~/…/AGENTS.md). */
      path: display,
      diff: z.string().max(30_000),
      lines: count,
      /** What the write creates: the file, or the folder and the file. Absent: it appends. */
      create: z.enum(["file", "folder"]).optional(),
    }),
  },
  "import.start": {
    params: importId.extend({
      /** Owner of the chats outside any project, and of the batch record. */
      botId: IdSchema,
      conversations: z.boolean().optional(),
      distillationQuoteId: IdSchema.optional(),
      /** Included source projects; a project left out imports nothing. */
      projects: z
        .array(
          z.strictObject({
            key: ImportProjectKeySchema,
            botId: IdSchema,
            folder: ImportFolderTargetSchema,
            /** Present only after the user confirmed this project's AGENTS.md diff. */
            reviewId: IdSchema.optional(),
          }),
        )
        .max(200)
        .optional(),
      memories: z
        .strictObject({
          reviewId: IdSchema,
          items: z
            .array(
              z.strictObject({
                id: IdSchema,
                target: ImportMemoryTargetSchema,
                /** The layer shown in the review; resident still falls back to reference when full. */
                layer: MemoryLayerSchema.optional(),
              }),
            )
            .max(MAX_IMPORT_MEMORIES),
        })
        .optional(),
      /** The compared role (import.reviewMemories, scope "persona") for that Bot. */
      persona: z.strictObject({ reviewId: IdSchema, botId: IdSchema }).optional(),
    }),
    result: ImportStatusSchema,
  },
  "import.status": { params: importId, result: ImportStatusSchema },
  /** Past batches, newest first; `before` is the `next` cursor of the previous page. */
  "import.history": {
    params: z.strictObject({
      before: count.optional(),
      limit: z.number().int().min(1).max(50).optional(),
    }),
    result: z.strictObject({
      items: z.array(ImportHistoryItemSchema).max(50),
      next: count.nullable(),
    }),
  },
  "import.cancel": { params: importId, result: ImportStatusSchema },
  "import.undo": { params: importId, result: ImportStatusSchema },
} as const;

export const ImportEvents = { "import.progress": ImportStatusSchema } as const;

const tierRank: Record<MemoryTier, number> = {
  constraint: 0,
  preference: 1,
  procedural: 2,
  reference: 3,
};
export type LayerCandidate = {
  id: string;
  /** Characters, counted like the database counts note length. */
  chars: number;
  layer: MemoryLayer;
  tier: MemoryTier;
  order: number;
};
export type LayerPlan = {
  layers: Map<string, MemoryLayer | "skipped">;
  /** Asked for resident but there was no room left. */
  overflow: Set<string>;
};

/**
 * Places candidates for one destination (program rules only, the same in the review and when the
 * import writes): resident requests fill the resident room in tier order, newer then shorter first;
 * what does not fit goes to reference; reference keeps the newest and skips the rest.
 */
export function planMemoryLayers(
  items: readonly LayerCandidate[],
  space: ImportLayerSpace,
): LayerPlan {
  const layers = new Map<string, MemoryLayer | "skipped">();
  const overflow = new Set<string>();
  const resident = { ...space.resident };
  const wanted = items
    .filter((item) => item.layer === "resident")
    .sort(
      (a, b) =>
        tierRank[a.tier] - tierRank[b.tier] ||
        b.order - a.order ||
        a.chars - b.chars ||
        (a.id < b.id ? -1 : 1),
    );
  for (const item of wanted) {
    if (resident.entries > 0 && item.chars <= resident.chars) {
      resident.entries--;
      resident.chars -= item.chars;
      layers.set(item.id, "resident");
    } else overflow.add(item.id);
  }
  const reference = { ...space.reference };
  const rest = items
    .filter((item) => !layers.has(item.id))
    .sort((a, b) => b.order - a.order || (a.id < b.id ? -1 : 1));
  for (const item of rest) {
    if (reference.entries > 0 && item.chars <= reference.chars) {
      reference.entries--;
      reference.chars -= item.chars;
      layers.set(item.id, "reference");
    } else layers.set(item.id, "skipped");
  }
  return { layers, overflow };
}
