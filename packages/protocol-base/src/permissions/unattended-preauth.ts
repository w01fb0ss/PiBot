import { z } from "zod";
import {
  AbsolutePathSchema,
  CanonicalTimeSchema,
  WorkspaceSnapshotSchema,
} from "../core/boundaries.ts";
import { IdSchema } from "../core/ids.ts";
import { GrantScopeSchema } from "./grants.ts";
import { CategorySchema } from "./settings.ts";

/** Why an operation in a routine cannot be remembered into routine pre-authorizations. */
export const RoutineNonRememberableReasonSchema = z.enum([
  "privilege_escalation",
  "danger",
  "strict_sandbox",
  "unrestricted_computer",
  "must_ask",
  "workspace_unavailable",
  "isolation_unavailable",
  "policy_denied",
  "unsupported_scope",
]);
export type RoutineNonRememberableReason = z.infer<typeof RoutineNonRememberableReasonSchema>;

/** Hard limits that stay strictly enforced even when per-routine auto-approve is enabled. */
export const RoutineHardLimitCodeSchema = z.enum([
  "privilege_escalation",
  "danger",
  "pibot_self_data",
  "strict_sandbox",
  "unrestricted_computer",
  "external_send_and_spend",
]);
export type RoutineHardLimitCode = z.infer<typeof RoutineHardLimitCodeSchema>;

/** Localized plain-language text pair (zh + en). */
export const LocalizedTextSchema = z.strictObject({
  zh: z.string().min(1).max(400),
  en: z.string().min(1).max(400),
});
export type LocalizedText = z.infer<typeof LocalizedTextSchema>;

/** Policy-owned consent shape for unattended work; no scheduler implementation is required. */
export const RoutinePreauthInputSchema = z
  .strictObject({ category: CategorySchema, scope: GrantScopeSchema })
  .refine(({ category, scope }) => {
    if (category === "web") return ["domain", "login", "submit", "paid_image"].includes(scope.kind);
    if (category === "run_command")
      return (
        scope.kind === "programs" &&
        scope.programs.length <= 200 &&
        AbsolutePathSchema.safeParse(scope.root).success
      );
    if (category === "read_file" || category === "list_dir")
      return scope.kind === "folder" && AbsolutePathSchema.safeParse(scope.path).success;
    if (category === "write_file")
      return scope.kind === "workplace" && AbsolutePathSchema.safeParse(scope.root).success;
    if (category === "computer") return scope.kind === "apps";
    if (category === "connector") return scope.kind === "connector";
    if (category === "send_out") return scope.kind === "send_target";
    return false;
  }, "Unsupported preauthorization scope");

export const RoutinePreauthSchema = z.strictObject({
  id: IdSchema,
  routineId: IdSchema,
  operation: RoutinePreauthInputSchema,
  createdAt: CanonicalTimeSchema,
  revokedAt: CanonicalTimeSchema.nullable(),
  workspaceSnapshot: WorkspaceSnapshotSchema.nullable(),
  /**
   * `runner` is still a display-only invalidation, like `workspace`: the difference is
   * that re-picking the folder cannot fix an offline execution target. Older values stay valid.
   */
  invalidReason: z
    .enum(["permission", "workspace", "runner", "isolation", "validation"])
    .optional(),
  /** Plain-language description of what this entry allows, for listing and per-entry revocation. */
  summary: LocalizedTextSchema.optional(),
});

/** One step in a routine run whose approval went unanswered / timed out. */
export const RoutineBlockedStepSchema = z.strictObject({
  id: IdSchema,
  approvalId: IdSchema,
  toolCallId: z.string().min(1).max(200),
  tool: z.string().min(1).max(120),
  category: z.union([CategorySchema, z.literal("memory")]),
  title: LocalizedTextSchema,
  summary: LocalizedTextSchema,
  operationHash: z.string().regex(/^[a-f0-9]{64}$/),
  canPreauthorize: z.boolean(),
  preauthorizeScope: RoutinePreauthInputSchema.nullable(),
  nonPreauthorizableReason: RoutineNonRememberableReasonSchema.nullable(),
  status: z.enum(["blocked", "rerunning", "resolved"]),
  rerunRoutineRunId: IdSchema.nullable(),
  blockedAt: CanonicalTimeSchema,
  resolvedAt: CanonicalTimeSchema.nullable(),
});
export type RoutineBlockedStep = z.infer<typeof RoutineBlockedStepSchema>;

/** A non-rememberable operation observed during a routine's first run / trial. */
export const RoutineNonRememberableOpSchema = z.strictObject({
  category: z.union([CategorySchema, z.literal("memory")]),
  reason: RoutineNonRememberableReasonSchema,
  summary: LocalizedTextSchema,
});
export type RoutineNonRememberableOp = z.infer<typeof RoutineNonRememberableOpSchema>;

export type RoutinePreauthInput = z.infer<typeof RoutinePreauthInputSchema>;
export type RoutinePreauth = z.infer<typeof RoutinePreauthSchema>;
