// Builds, reads and applies the AGENTS.md projection behind project memory.
import { createHash, randomUUID } from "node:crypto";
import { lstatSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { isSensitiveMemoryText } from "@pibot/policy";
import { RpcError } from "@pibot/protocol-base";
import { normalizeProjectPath } from "./memory-project-filter.ts";

const OPEN = "<!-- pibot:notes -->";
const CLOSE = "<!-- /pibot:notes -->";
const TITLE = "## Pi Bot 记下的项目背景";
const MAX_BYTES = 256 * 1024;
const MAX_READBACK_NOTES = 100;
const MAX_NOTE_CHARS = 300;

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

function readAgents(path: string) {
  try {
    // A symlinked AGENTS.md could point outside the project folder; refuse rather than follow.
    const stat = lstatSync(path);
    if (stat.isSymbolicLink() || !stat.isFile())
      throw new RpcError(-32011, "memory_project_target_invalid");
    if (stat.size > MAX_BYTES) throw new RpcError(-32011, "memory_project_target_invalid");
    return readFileSync(path, "utf8");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return "";
    throw error;
  }
}

/** The marked section Pi Bot owns, or none; a damaged pair of markers is never guessed at. */
function section(content: string) {
  const start = content.indexOf(OPEN);
  const end = content.indexOf(CLOSE);
  if (start < 0 && end < 0) return undefined;
  if (
    start < 0 ||
    end < start ||
    content.indexOf(OPEN, start + OPEN.length) >= 0 ||
    content.indexOf(CLOSE, end + CLOSE.length) >= 0
  )
    throw new RpcError(-32011, "memory_project_target_invalid");
  const inner = content.slice(start + OPEN.length, end).split(/\r?\n/);
  return {
    head: content.slice(0, start),
    tail: content.slice(end + CLOSE.length),
    title: inner.find((line) => line.startsWith("## ")) ?? TITLE,
    notes: inner.filter((line) => line.trim() && !line.startsWith("## ")),
  };
}

/**
 * Reads bullet items the user wrote or edited inside the Pi Bot section of AGENTS.md so they
 * can be synced back into SQLite as explicit project notes. Returns undefined if the file does
 * not exist, is a symlink, exceeds the size cap, or has damaged markers.
 */
export function readProjectFileNotes(
  agentsPath: string,
): { hash: string; notes: string[] } | undefined {
  let content: string;
  try {
    content = readAgents(agentsPath);
  } catch {
    // A symlink, oversized file or unreadable AGENTS.md must not break normal prompt building.
    return undefined;
  }
  if (!content) return undefined;
  let own: ReturnType<typeof section>;
  try {
    own = section(content);
  } catch {
    // Damaged markers are never guessed at during passive read-back.
    return undefined;
  }
  if (!own) return undefined;
  const notes: string[] = [];
  for (const rawLine of own.notes) {
    const cleaned = rawLine
      .trim()
      .replace(/^[-*]\s+/, "")
      .trim();
    if (!cleaned || cleaned.includes("\0")) continue;
    const bounded = Array.from(cleaned).slice(0, MAX_NOTE_CHARS).join("").trim();
    if (bounded) notes.push(bounded);
    if (notes.length >= MAX_READBACK_NOTES) break;
  }
  return { hash: sha256(own.notes.join("\n")), notes };
}

/** Verifies an AGENTS.md target stays directly inside the canonical project folder on all 3 OSes. */
export function isProjectAgentsPath(agentsPath: string, projectDir: string): boolean {
  const expected = normalizeProjectPath(join(projectDir, "AGENTS.md"));
  const actual = normalizeProjectPath(agentsPath);
  const actualParent = normalizeProjectPath(dirname(agentsPath));
  const expectedParent = normalizeProjectPath(projectDir);
  if (/^[A-Z]:\//.test(expected)) {
    return (
      actual.toLowerCase() === expected.toLowerCase() &&
      actualParent.toLowerCase() === expectedParent.toLowerCase()
    );
  }
  return actual === expected && actualParent === expectedParent;
}

/**
 * The user's own part of the file. Pending cards are checked against it, so accepting one card
 * (which rewrites only the marked section) does not make the next card from the same topic stale,
 * while any edit the user made elsewhere still does.
 */
function ownContentHash(content: string) {
  const own = section(content);
  return sha256(own ? own.head + own.tail : content);
}

const noteLine = (text: string) => `- ${text.replace(/\s*\r?\n\s*/g, " ").trim()}`;

/** A reviewable diff that adds one note line to the marked section. */
export function projectFileProposal(path: string, text: string) {
  if (isSensitiveMemoryText(text)) throw new RpcError(-32011, "memory_project_target_invalid");
  const before = readAgents(path);
  const own = section(before);
  const line = noteLine(text);
  const diff = [
    "--- AGENTS.md",
    "+++ AGENTS.md",
    ...(own
      ? [
          ` ${OPEN}`,
          ` ${own.title}`,
          ...own.notes.map((note) => ` ${note}`),
          `+${line}`,
          ` ${CLOSE}`,
        ]
      : [`+${OPEN}`, `+${TITLE}`, "+", `+${line}`, `+${CLOSE}`]),
  ].join("\n");
  return { path, diff, hash: ownContentHash(before) };
}

/**
 * Writes the confirmed note into the current marked section. The added lines come from the
 * reviewed diff; markers and headings in it are structure, never content.
 */
export function applyProjectFile(path: string, diff: string, expectedHash: string) {
  const current = readAgents(path);
  // Cards made before the section-only check stored the whole file's hash.
  if (expectedHash !== ownContentHash(current) && expectedHash !== sha256(current))
    throw new RpcError(-32011, "memory_project_file_changed");
  const added = diff
    .split("\n")
    .filter((line) => line.startsWith("+") && !line.startsWith("+++"))
    .map((line) => line.slice(1))
    .filter((line) => line.trim() && line !== OPEN && line !== CLOSE && !line.startsWith("## "));
  // Never project sensitive text into a shared project file that may be committed or published.
  if (added.some((line) => isSensitiveMemoryText(line)))
    throw new RpcError(-32011, "memory_project_target_invalid");
  const own = section(current);
  const notes = own?.notes ?? [];
  const merged = [...notes, ...added.filter((line) => !notes.includes(line))];
  const eol = current.includes("\r\n") ? "\r\n" : "\n";
  const block = [OPEN, own?.title ?? TITLE, "", ...merged, CLOSE].join(eol);
  const next = own
    ? `${own.head}${block}${own.tail}`
    : `${current}${current && !current.endsWith("\n") ? eol : ""}${block}${eol}`;
  if (Buffer.byteLength(next) > MAX_BYTES)
    throw new RpcError(-32011, "memory_project_target_invalid");
  const temp = `${path}.${randomUUID()}.tmp`;
  // AGENTS.md is shared project text, not a secret: keep the user's own permissions.
  writeFileSync(temp, next, { mode: current ? statSync(path).mode & 0o777 : 0o644 });
  renameSync(temp, path);
}
