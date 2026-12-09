// Detects when a user edits a file a Bot previously wrote/delivered in the same conversation,
// without any extra model calls or persistent file-content logging.
import { createHash } from "node:crypto";
import { lstat, readFile, realpath } from "node:fs/promises";
import { basename, join, posix, win32 } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { containsPath } from "@pibot/policy";
import { RunFileChangesRepo } from "@pibot/storage";
import type { BrainRedactor } from "../../core/privacy.ts";
import type { PersonalMemoryPort } from "./port.ts";

const MAX_FILES_TO_CHECK = 12;
const MAX_FILE_BYTES = 128 * 1024;
const MAX_SEEN_EDITS = 500;
const BINARY_PROBE_BYTES = 8 * 1024;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SHA256_RE = /^[0-9a-f]{64}$/;

export interface DetectDeliveredFileEditsInput {
  db: DatabaseSync;
  dataDir: string;
  platform: "darwin" | "linux" | "win32";
  redactor: BrainRedactor;
  memory: PersonalMemoryPort;
  run: {
    runId: string;
    botId: string;
    conversationId: string;
    groupId?: string;
  };
  allowedRoots: readonly string[];
  seenEdits: Map<string, string>;
  signal: AbortSignal;
}

function pathApi(platform: "darwin" | "linux" | "win32") {
  return platform === "win32" ? win32 : posix;
}

/** Normalizes a canonical root path for cross-platform equality (Windows drive letter uppercase/folded). */
function normalizeRootKey(root: string, platform: "darwin" | "linux" | "win32"): string {
  const api = pathApi(platform);
  const normalized = api.normalize(root);
  if (platform === "win32") {
    const trimmed = normalized.replace(/[\\/]+$/, "");
    return (/^[a-zA-Z]:$/.test(trimmed) ? `${trimmed}\\` : trimmed).toLowerCase();
  }
  return normalized.length > 1 ? normalized.replace(/\/+$/, "") : normalized;
}

function isBinaryBuffer(buf: Buffer): boolean {
  const end = Math.min(buf.length, BINARY_PROBE_BYTES);
  for (let i = 0; i < end; i++) {
    if (buf[i] === 0) return true;
  }
  return false;
}

function recordSeenEdit(seenEdits: Map<string, string>, key: string, hash: string) {
  seenEdits.delete(key);
  seenEdits.set(key, hash);
  if (seenEdits.size > MAX_SEEN_EDITS) {
    const oldest = seenEdits.keys().next().value;
    if (oldest !== undefined) seenEdits.delete(oldest);
  }
}

function countPattern(lines: readonly string[], pattern: RegExp): number {
  let count = 0;
  for (const line of lines) {
    if (pattern.test(line)) count++;
  }
  return count;
}

function dominantIndentSpaces(lines: readonly string[]): number | undefined {
  let two = 0;
  let four = 0;
  let tabs = 0;
  for (const line of lines) {
    if (line.startsWith("\t")) tabs++;
    else if (/^ {4}\S/.test(line)) four++;
    else if (/^ {2}\S/.test(line)) two++;
  }
  if (tabs > two && tabs > four && tabs >= 3) return 0;
  if (two > four && two >= 3) return 2;
  if (four > two && four >= 3) return 4;
  return undefined;
}

/**
 * Produces a compact, deterministic, content-free summary of how the user edited a delivered file.
 * Never copies raw file text or secrets into the summary so it stays safe and matches on repeats.
 */
export function summarizeDeliveredFileEdit(beforeText: string, afterText: string): string {
  const beforeNorm = beforeText.replaceAll("\r\n", "\n");
  const afterNorm = afterText.replaceAll("\r\n", "\n");
  const beforeLines = beforeNorm.split("\n");
  const afterLines = afterNorm.split("\n");

  const signals: string[] = [];

  const beforeLen = beforeNorm.trim().length;
  const afterLen = afterNorm.trim().length;
  if (beforeLen >= 80 && afterLen < beforeLen * 0.75) {
    signals.push("shortened output");
  } else if (beforeLen >= 80 && afterLen > beforeLen * 1.35) {
    signals.push("expanded output with more detail");
  }

  const bulletRe = /^\s*(?:[-*+]|\d+\.)\s+\S/;
  const beforeBullets = countPattern(beforeLines, bulletRe);
  const afterBullets = countPattern(afterLines, bulletRe);
  if (afterBullets >= beforeBullets + 2) {
    signals.push("preferred bulleted list structure");
  } else if (beforeBullets >= afterBullets + 2) {
    signals.push("preferred prose over bullet lists");
  }

  const headingRe = /^\s*#{1,6}\s+\S/;
  const beforeHeadings = countPattern(beforeLines, headingRe);
  const afterHeadings = countPattern(afterLines, headingRe);
  if (afterHeadings >= beforeHeadings + 2) {
    signals.push("added section headings");
  } else if (beforeHeadings >= afterHeadings + 2) {
    signals.push("removed section headings");
  }

  const semiRe = /;\s*$/;
  const beforeSemi = countPattern(beforeLines, semiRe);
  const afterSemi = countPattern(afterLines, semiRe);
  if (beforeSemi >= 4 && afterSemi <= Math.floor(beforeSemi * 0.4)) {
    signals.push("removed trailing semicolons");
  } else if (afterSemi >= 4 && beforeSemi <= Math.floor(afterSemi * 0.4)) {
    signals.push("added trailing semicolons");
  }

  const beforeIndent = dominantIndentSpaces(beforeLines);
  const afterIndent = dominantIndentSpaces(afterLines);
  if (beforeIndent !== undefined && afterIndent !== undefined && beforeIndent !== afterIndent) {
    const label = (n: number) => (n === 0 ? "tabs" : `${n}-space indent`);
    signals.push(`changed indentation to ${label(afterIndent)}`);
  }

  if (signals.length > 0) {
    return signals.slice(0, 3).join("; ");
  }

  // Pure whitespace/formatting change vs wording edit.
  if (beforeNorm.replace(/\s+/g, "") === afterNorm.replace(/\s+/g, "")) {
    return "adjusted formatting and whitespace";
  }
  return "edited wording and content structure";
}

async function readSafeFile(
  filePath: string,
  expectedRoot: string | undefined,
  platform: "darwin" | "linux" | "win32",
  signal: AbortSignal,
): Promise<Buffer | undefined> {
  signal.throwIfAborted();
  const info = await lstat(filePath).catch(() => undefined);
  if (!info || info.isSymbolicLink() || !info.isFile() || info.size > MAX_FILE_BYTES) {
    return undefined;
  }
  if (expectedRoot !== undefined) {
    const resolved = await realpath(filePath).catch(() => undefined);
    if (!resolved || !containsPath(expectedRoot, resolved, platform)) {
      return undefined;
    }
  }
  signal.throwIfAborted();
  const bytes = await readFile(filePath, { signal }).catch(() => undefined);
  if (!bytes || bytes.length > MAX_FILE_BYTES || isBinaryBuffer(bytes)) {
    return undefined;
  }
  return bytes;
}

/**
 * Inspects files written by the immediately preceding run in this conversation/group.
 * If the user modified any delivered file on disk since that run, emits `delivered_file_edited`
 * with a safe, redacted diff summary and run evidence id.
 */
export async function detectDeliveredFileEdits(
  input: DetectDeliveredFileEditsInput,
): Promise<void> {
  const capture = input.memory.captureExecutionEvent;
  if (!capture || input.allowedRoots.length === 0) return;
  input.signal.throwIfAborted();

  const repo = new RunFileChangesRepo(input.db);
  const prevRunId = repo.latestRun({
    botId: input.run.botId,
    conversationId: input.run.conversationId,
    ...(input.run.groupId ? { groupId: input.run.groupId } : {}),
  });
  if (!prevRunId || prevRunId === input.run.runId || !UUID_RE.test(prevRunId)) return;

  const prevBotId = repo.botOf(prevRunId) ?? input.run.botId;
  if (!UUID_RE.test(prevBotId)) return;

  const allowedRootKeys = new Set(
    input.allowedRoots.map((root) => normalizeRootKey(root, input.platform)),
  );
  const api = pathApi(input.platform);
  const snapshotDir = join(input.dataDir, "bots", prevBotId, "changes", prevRunId);
  const files = repo
    .summarize(prevRunId)
    .filter(
      (item) =>
        (item.kind === "add" || item.kind === "modify") &&
        item.afterRef !== null &&
        SHA256_RE.test(item.afterRef),
    )
    .slice(0, MAX_FILES_TO_CHECK);

  for (const file of files) {
    if (input.signal.aborted) return;
    const rootKey = normalizeRootKey(file.root, input.platform);
    if (!allowedRootKeys.has(rootKey)) continue;

    const targetPath = api.resolve(file.root, file.path);
    if (!containsPath(file.root, targetPath, input.platform)) continue;

    const currentBytes = await readSafeFile(targetPath, file.root, input.platform, input.signal);
    if (!currentBytes) continue;

    const currentHash = createHash("sha256").update(currentBytes).digest("hex");
    if (currentHash === file.afterRef) continue;

    const seenKey = `${prevRunId}\0${rootKey}\0${file.path}`;
    if (input.seenEdits.get(seenKey) === currentHash) continue;
    recordSeenEdit(input.seenEdits, seenKey, currentHash);

    const snapshotPath = join(snapshotDir, file.afterRef as string);
    const deliveredBytes = await readSafeFile(
      snapshotPath,
      undefined,
      input.platform,
      input.signal,
    );
    if (!deliveredBytes) continue;

    const summary = input.redactor.redact(
      summarizeDeliveredFileEdit(deliveredBytes.toString("utf8"), currentBytes.toString("utf8")),
    );
    if (!summary) continue;

    const fileName = input.redactor.redact(basename(file.path));
    capture.call(input.memory, {
      kind: "delivered_file_edited",
      botId: prevBotId,
      runId: prevRunId,
      ...(input.run.groupId ? { groupId: input.run.groupId } : {}),
      fileName,
      diffSummary: summary,
    });
  }
}
