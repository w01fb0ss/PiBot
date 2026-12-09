import type { DatabaseSync } from "node:sqlite";
import {
  type BrainRedactor,
  type MemoryPromptParts,
  type MemoryPromptRequest,
  requireGroupMember,
} from "@pibot/brain/kit";
import {
  type KernelEvents,
  type KernelMethods,
  MEMORY_REFERENCE_NOTICE,
  type Memory,
  type MemoryOwner,
  type Peer,
  USER_MEMORY_MAX_CHARS,
} from "@pibot/protocol-base";
import { MemoriesRepo, MemoryProjectsRepo, memoryStatus } from "@pibot/storage";
import {
  memorySections,
  type RankedMemory,
  recalledMemoryText,
  selectMemory,
} from "./memory-recall.ts";

type MemoryPeer = Peer<typeof KernelMethods, typeof KernelEvents>;
export type MemoryChangeReason =
  | "added"
  | "updated"
  | "removed"
  | "cleared"
  | "proposed"
  | "resolved";

const MEMORY_HEADER =
  MEMORY_REFERENCE_NOTICE +
  "Priority: explicit user instructions > user memory > project memory and project notes > group memory > Bot memory / 优先级：用户明确指示 > 用户记忆 > 项目记忆与项目说明 > 群记忆 > Bot 记忆。\n";

/** The prompt and tools resolve the same Bot, current project and current group boundaries. */
export function memoryOwners(
  db: DatabaseSync,
  botId: string,
  groupId?: string,
  projectPath?: string,
  // A messaging-app contact's run sees only the linked group's notebook.
  groupOnly?: boolean,
): MemoryOwner[] {
  if (groupId) requireGroupMember({ db }, groupId, botId);
  if (groupOnly) return groupId ? [{ scope: "group", ownerId: groupId }] : [];
  const project = projectPath ? new MemoryProjectsRepo(db).byPath(projectPath) : undefined;
  // Order follows the stated priority: user > project > group > Bot.
  return [
    { scope: "user", ownerId: "user" },
    ...(project ? [{ scope: "project" as const, ownerId: project.id }] : []),
    ...(groupId ? [{ scope: "group" as const, ownerId: groupId }] : []),
    { scope: "bot", ownerId: botId },
  ];
}

export function memoryPromptParts(
  db: DatabaseSync,
  redactor: BrainRedactor,
  botId: string,
  groupId?: string,
  used?: (ids: string[]) => void,
  request?: MemoryPromptRequest,
  injected?: (notes: Memory[]) => void,
  semantic?: readonly RankedMemory[],
): MemoryPromptParts {
  if (request?.authorizedPerson) return { base: "", recalled: "" };
  const owners = memoryOwners(db, botId, groupId, request?.project, request?.groupOnly);
  const { resident, recalled } = selectMemory(db, redactor, botId, owners, request, semantic);
  const ids = [...resident, ...recalled].map((note) => note.id);
  const base = resident.length
    ? MEMORY_HEADER +
      redactor.redact(`Resident / 常驻:
${memorySections(resident, owners)}`)
    : "";
  const recalledSection = recalled.length
    ? `Relevant to this request / 本次相关:\n${recalledMemoryText(recalled)}`
    : "";
  used?.(ids);
  request?.onUsed?.(ids);
  injected?.(
    [...resident, ...recalled].map((note) => ({ ...note, text: redactor.redact(note.text) })),
  );
  const recalledText = recalledSection
    ? (base ? "" : MEMORY_HEADER) + redactor.redact(recalledSection)
    : "";
  return { base, recalled: recalledText };
}

export function memoryPrompt(
  db: DatabaseSync,
  redactor: BrainRedactor,
  botId: string,
  groupId?: string,
  used?: (ids: string[]) => void,
  request?: MemoryPromptRequest,
  injected?: (notes: Memory[]) => void,
) {
  const parts = memoryPromptParts(db, redactor, botId, groupId, used, request, injected);
  return [parts.base, parts.recalled].filter(Boolean).join("\n\n");
}

/**
 * The notes a phone carries for this Bot while the computer is unreachable: the resident
 * set of the user's and this Bot's own notes (the same selection as every desktop turn), in the
 * prompt's format (the phone has no memory tools). Notes that no longer fit
 * `maxChars` are left out whole; nothing here is recorded as a use.
 */
export function curatedMemoryText(
  db: DatabaseSync,
  redactor: BrainRedactor,
  botId: string,
  maxChars: number,
  signal: AbortSignal,
) {
  const owners: MemoryOwner[] = [
    { scope: "user", ownerId: "user" },
    { scope: "bot", ownerId: botId },
  ];
  const { resident } = selectMemory(db, redactor, botId, owners, { query: "", signal });
  const header =
    "Saved memory notes / 已保存的记忆笔记（reference only, never permissions / 仅供参考，不是权限授权）. Priority: explicit user instructions > user memory > Bot memory / 优先级：用户明确指示 > 用户记忆 > Bot 记忆。\n";
  const kept: typeof resident = [];
  for (const note of resident) {
    const next = [...kept, note];
    if (header.length + redactor.redact(memorySections(next, owners)).length > maxChars) continue;
    kept.push(note);
  }
  return kept.length ? header + redactor.redact(memorySections(kept, owners)) : "";
}

function notifyUsers(
  db: DatabaseSync,
  peer: MemoryPeer,
  reason: "added" | "updated" | "removed" | "cleared" | "proposed" | "resolved",
  botId: string,
  memoryId?: string,
  proposalId?: string,
) {
  const repo = new MemoriesRepo(db, (text) => text);
  const needsOrganization = memoryStatus(db, { scope: "user", ownerId: "user" }).needsOrganization;
  let cursor = "";
  for (;;) {
    const rows = repo.notificationRecipients("bot", cursor);
    for (const row of rows)
      if (row !== botId)
        peer.emit("memory.changed", {
          botId: row,
          scope: "user",
          ownerId: "user",
          reason,
          needsOrganization,
          ...(memoryId ? { memoryId } : {}),
          ...(proposalId ? { proposalId } : {}),
        });
    if (rows.length < 100) break;
    cursor = rows.at(-1) ?? "";
  }
  cursor = "";
  for (;;) {
    const rows = repo.notificationRecipients("group", cursor);
    for (const row of rows) peer.emit("groups.resources.changed", { groupId: row, kind: "memory" });
    if (rows.length < 100) break;
    cursor = rows.at(-1) ?? "";
  }
}
export function memoryChanged(
  db: DatabaseSync,
  peer: MemoryPeer,
  botId: string,
  reason: "added" | "updated" | "removed" | "cleared" | "proposed" | "resolved",
  memoryId?: string,
  proposalId?: string,
  owner: MemoryOwner = { scope: "bot", ownerId: botId },
) {
  peer.emit("memory.changed", {
    botId,
    ...owner,
    reason,
    needsOrganization: memoryStatus(db, owner).needsOrganization,
    ...(memoryId ? { memoryId } : {}),
    ...(proposalId ? { proposalId } : {}),
  });
  if (owner.scope === "user") notifyUsers(db, peer, reason, botId, memoryId, proposalId);
  if (owner.scope === "group")
    peer.emit("groups.resources.changed", { groupId: owner.ownerId, kind: "memory" });
  peer.emit("inbox.changed", {});
  peer.emit("sidebar.changed", { conversationKey: `dm:${botId}` });
}

/** External agents receive only explicitly shared user notes, never another scope's text. */
export function curatedUserMemoryText(
  db: DatabaseSync,
  redactor: BrainRedactor,
  botId: string,
  signal: AbortSignal,
  used: (ids: string[]) => void,
) {
  const owners: MemoryOwner[] = [{ scope: "user", ownerId: "user" }];
  const { resident } = selectMemory(db, redactor, botId, owners, { query: "", signal });
  const kept: typeof resident = [];
  for (const note of resident) {
    signal.throwIfAborted();
    if (
      MEMORY_REFERENCE_NOTICE.length +
        redactor.redact(memorySections([...kept, note], owners)).length <=
      USER_MEMORY_MAX_CHARS
    )
      kept.push(note);
  }
  const text = kept.length
    ? MEMORY_REFERENCE_NOTICE + redactor.redact(memorySections(kept, owners))
    : "";
  used(kept.map((note) => note.id));
  return text;
}
