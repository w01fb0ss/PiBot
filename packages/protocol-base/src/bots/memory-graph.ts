import { z } from "zod";
import { IdSchema } from "../core/ids.ts";
import { MemorySchema, MemoryScopeSchema, MemoryTypeSchema } from "./memory.ts";

const key = z.string().min(1).max(180);
const owner = z.union([IdSchema, z.literal("user")]);
const community = z.strictObject({ id: key, name: z.string().min(1).max(160) });

export const MemoryGraphEdgeKindSchema = z.enum([
  "revision",
  "source",
  "co_used",
  "ownership",
  "lexical",
  "semantic",
  "conflict",
]);
export type MemoryGraphEdgeKind = z.infer<typeof MemoryGraphEdgeKindSchema>;

export const MemoryGraphNodeSchema = z.strictObject({
  id: IdSchema,
  scope: MemoryScopeSchema,
  ownerId: owner,
  botId: IdSchema,
  label: z.string().min(1).max(240),
  memoryType: MemoryTypeSchema.nullable(),
  archived: z.boolean(),
  usedCount: z.number().int().nonnegative(),
  lastUsedAt: z.iso.datetime().nullable(),
  community: community.nullable(),
  /** A reference note: recalled when relevant, never resident. Absent on resident notes. */
  reference: z.literal(true).optional(),
});
export type MemoryGraphNode = z.infer<typeof MemoryGraphNodeSchema>;

export const MemoryGraphEdgeSchema = z.strictObject({
  id: key,
  sourceId: IdSchema,
  targetId: IdSchema,
  kind: MemoryGraphEdgeKindSchema,
  weight: z.number().min(0).max(1),
  proposalId: IdSchema.optional(),
});
export type MemoryGraphEdge = z.infer<typeof MemoryGraphEdgeSchema>;

const location = { scope: MemoryScopeSchema, ownerId: owner };
export const MemoryGraphMethods = {
  "memory.graph.list": {
    params: z.strictObject({
      scope: z.enum(["all", ...MemoryScopeSchema.options]).optional(),
      ownerId: owner.optional(),
      nodesAfter: IdSchema.optional(),
      edgesAfter: key.optional(),
      nodesLimit: z.number().int().min(0).max(200).optional(),
      edgesLimit: z.number().int().min(0).max(500).optional(),
      kinds: z.array(MemoryGraphEdgeKindSchema).max(7).optional(),
    }),
    result: z.strictObject({
      nodes: z.array(MemoryGraphNodeSchema).max(200),
      edges: z.array(MemoryGraphEdgeSchema).max(500),
      nextNodesAfter: IdSchema.nullable(),
      nextEdgesAfter: key.nullable(),
      semantic: z.boolean(),
      rebuilding: z.boolean().optional(),
    }),
  },
  "memory.graph.detail": {
    params: z.strictObject({ ...location, id: IdSchema }),
    result: z.strictObject({
      memory: MemorySchema,
      related: z.array(MemoryGraphNodeSchema).max(60),
      edges: z.array(MemoryGraphEdgeSchema).max(100),
      revisions: z.array(MemorySchema).max(20),
      community: community.nullable(),
    }),
  },
  "memory.graph.merge": {
    params: z.strictObject({
      ...location,
      keep: MemorySchema,
      archive: MemorySchema,
      confirmed: z.literal(true),
    }),
    result: z.strictObject({ proposalId: IdSchema }),
  },
  "memory.graph.keep": {
    params: z.strictObject({
      ...location,
      id: IdSchema,
      otherId: IdSchema,
      proposalId: IdSchema,
    }),
    result: z.strictObject({ ok: z.literal(true) }),
  },
  "memory.graph.rename": {
    params: z.strictObject({ ...location, id: key, name: z.string().trim().min(1).max(160) }),
    result: z.strictObject({ ok: z.literal(true) }),
  },
} as const;
