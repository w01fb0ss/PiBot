import { lstat, realpath, rm } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { resolveSessionFile } from "@pibot/agent";
import type { Logger } from "@pibot/observability";
import { IdSchema } from "@pibot/protocol-base";
import {
  type BotCleanupJob,
  BotCleanupRepo,
  BotsRepo,
  CodeMapRepo,
  resolveAttachmentPath,
  type TopicCleanupJob,
  TopicCleanupRepo,
  transaction,
  WorkplacesRepo,
} from "@pibot/storage";
import { forgetUnusedCodeMapPaths } from "../../runtime/review/code-map-cleanup.ts";

async function exists(path: string) {
  try {
    return await lstat(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}
export async function cleanBotFiles(dataDir: string, job: BotCleanupJob, signal: AbortSignal) {
  signal.throwIfAborted();
  const root = await realpath(dataDir),
    bots = join(root, "bots"),
    bot = join(bots, job.botId);
  for (const path of [bots, bot]) {
    const stat = await exists(path);
    if (stat && (stat.isSymbolicLink() || !stat.isDirectory() || (await realpath(path)) !== path))
      throw new TypeError("Unsafe cleanup root");
  }
  // macOS /tmp aliases /private/tmp; accept either app data-root spelling, never another Bot.
  const storedBot = join(resolve(dataDir), "bots", job.botId);
  const sessions = new Set([join(bot, "sessions"), join(storedBot, "sessions")]),
    attachments = new Set([join(bot, "attachments"), join(storedBot, "attachments")]);
  for (const stored of job.sessionFiles) {
    const file = resolveSessionFile(dataDir, stored);
    if (!sessions.has(resolve(dirname(file))) || !file.endsWith(".jsonl"))
      throw new TypeError("Unsafe session cleanup path");
  }
  // Stored values are relative; jobs queued before that change still hold absolute paths.
  const owned = (stored: string) =>
    attachments.has(resolve(dirname(resolveAttachmentPath(dataDir, stored))));
  for (const item of job.attachments)
    if (item.botId !== job.botId || !owned(item.path) || (item.textPath && !owned(item.textPath)))
      throw new TypeError("Unsafe attachment cleanup path");
  for (const path of job.attachmentPaths)
    if (!owned(path)) throw new TypeError("Unsafe attachment cleanup path");
  // Only this app-owned Bot directory; rm removes child symlinks without following them.
  // Recursive deletion covers home, session JSONL, attachment copies and derived PDF pages.
  signal.throwIfAborted();
  await rm(bot, { recursive: true, force: true, maxRetries: 2 });
}

async function verifyDir(path: string): Promise<boolean> {
  const stat = await exists(path);
  if (!stat) return false;
  if (stat.isSymbolicLink() || !stat.isDirectory() || (await realpath(path)) !== path)
    throw new TypeError("Unsafe cleanup root");
  return true;
}

async function removeOwnedFile(dir: string, name: string, signal: AbortSignal) {
  signal.throwIfAborted();
  const target = join(dir, name);
  const stat = await exists(target);
  if (!stat) return;
  if (!stat.isFile() && !stat.isSymbolicLink()) throw new TypeError("Unsafe topic cleanup path");
  await rm(target, { force: true, maxRetries: 2 });
}

export async function cleanTopicFiles(dataDir: string, job: TopicCleanupJob, signal: AbortSignal) {
  signal.throwIfAborted();
  const botId = IdSchema.parse(job.botId);
  const root = await realpath(dataDir),
    bots = join(root, "bots"),
    bot = join(bots, botId);
  if (!(await verifyDir(bots)) || !(await verifyDir(bot))) return;
  const storedBot = join(resolve(dataDir), "bots", botId);
  const sessionsDir = join(bot, "sessions"),
    attachmentsDir = join(bot, "attachments");
  const sessions = new Set([sessionsDir, join(storedBot, "sessions")]),
    attachments = new Set([attachmentsDir, join(storedBot, "attachments")]);

  const sessionNames: string[] = [];
  for (const stored of job.sessionFiles) {
    const file = resolveSessionFile(dataDir, stored);
    if (!sessions.has(resolve(dirname(file))) || !file.endsWith(".jsonl"))
      throw new TypeError("Unsafe session cleanup path");
    sessionNames.push(basename(file));
  }
  const ownedAttachment = (stored: string) =>
    attachments.has(resolve(dirname(resolveAttachmentPath(dataDir, stored))));
  const attachmentNames: string[] = [];
  for (const item of job.attachments) {
    if (item.botId !== botId) throw new TypeError("Unsafe attachment cleanup path");
    for (const stored of [item.path, item.textPath]) {
      if (!stored) continue;
      const file = resolveAttachmentPath(dataDir, stored);
      if (!attachments.has(resolve(dirname(file))) || !basename(file).startsWith(`${item.id}.`))
        throw new TypeError("Unsafe attachment cleanup path");
      attachmentNames.push(basename(file));
    }
    attachmentNames.push(`${item.id}.thumb`);
    for (let page = 1; page <= 10; page++) attachmentNames.push(`${item.id}.page-${page}.png`);
  }
  for (const path of job.attachmentPaths)
    if (!ownedAttachment(path)) throw new TypeError("Unsafe attachment cleanup path");

  if (sessionNames.length > 0 && (await verifyDir(sessionsDir))) {
    for (const name of new Set(sessionNames)) await removeOwnedFile(sessionsDir, name, signal);
  }
  if (attachmentNames.length > 0 && (await verifyDir(attachmentsDir))) {
    for (const name of new Set(attachmentNames))
      await removeOwnedFile(attachmentsDir, name, signal);
  }
}

export class BotCleanupService {
  private readonly jobs: BotCleanupRepo;
  private readonly topicJobs: TopicCleanupRepo;
  private readonly bots: BotsRepo;
  private readonly workplaces: WorkplacesRepo;
  private readonly codeMaps: CodeMapRepo;
  private readonly shutdown = new AbortController();
  private timer?: ReturnType<typeof setInterval>;
  private pending?: Promise<void>;
  private paused = false;
  async pause() {
    this.paused = true;
    clearInterval(this.timer);
    this.timer = undefined;
    clearTimeout(this.initial);
    this.initial = undefined;
    await this.pending;
  }
  resume() {
    this.paused = false;
    this.start();
  }
  constructor(
    private readonly db: DatabaseSync,
    private readonly dataDir: string,
    private readonly logger: Logger,
  ) {
    this.jobs = new BotCleanupRepo(db);
    this.topicJobs = new TopicCleanupRepo(db);
    this.bots = new BotsRepo(db);
    // Retention deletes Bots unattended, so this path owns its repos instead of the
    // code map service, which is created later during local-service assembly.
    this.workplaces = new WorkplacesRepo(db, dataDir);
    this.codeMaps = new CodeMapRepo(db);
  }
  start() {
    if (this.timer || this.paused || this.shutdown.signal.aborted) return;
    const launch = () => {
      void this.sweep().catch(() => {
        if (!this.shutdown.signal.aborted) this.logger.error("Bot cleanup sweep failed");
      });
    };
    // A scheduled first sweep cannot delay brain ready or the desktop startup watchdog.
    this.timer = setInterval(launch, 3_600_000);
    this.timer.unref();
    this.initial = setTimeout(() => {
      this.initial = undefined;
      launch();
    }, 0);
    this.initial.unref();
  }
  private initial?: ReturnType<typeof setTimeout>;
  sweep(now = new Date()) {
    this.pending ??= this.perform(now).finally(() => {
      this.pending = undefined;
    });
    return this.pending;
  }
  async sweepTopic(topicId: string) {
    const job = this.topicJobs.get(topicId);
    if (!job || this.shutdown.signal.aborted) return;
    const signal = AbortSignal.any([this.shutdown.signal, AbortSignal.timeout(5_000)]);
    try {
      await cleanTopicFiles(this.dataDir, job, signal);
      this.topicJobs.complete(job.topicId);
    } catch {
      if (this.shutdown.signal.aborted) return;
      // Durable job stays in settings and is retried on startup and hourly sweeps.
      this.logger.warn(
        JSON.stringify({
          module: "bots",
          event: "topic_cleanup_deferred",
          botId: job.botId,
          topicId: job.topicId,
        }),
      );
    }
  }
  private async perform(now: Date) {
    const signal = AbortSignal.any([this.shutdown.signal, AbortSignal.timeout(20_000)]);
    const cutoff = new Date(now.getTime() - 30 * 86400000).toISOString();
    let before: string | undefined;
    for (;;) {
      signal.throwIfAborted();
      const page = this.bots.archivedBefore(cutoff, { before, limit: 50 });
      for (const bot of page) {
        signal.throwIfAborted();
        try {
          const folderPaths = this.workplaces.pathsForBot(bot.id);
          transaction(this.db, () => {
            const manifest = this.bots.purgeArchived(bot.id, now);
            if (manifest) this.jobs.enqueue(bot.id, manifest);
          });
          forgetUnusedCodeMapPaths(
            { codeMap: this.codeMaps, workplaces: this.workplaces },
            this.logger,
            folderPaths,
          );
        } catch (error) {
          if (error instanceof TypeError && error.message === "Archived Bot still belongs to group")
            continue;
          throw error;
        }
      }
      if (page.length < 50) break;
      before = page.at(-1)?.id;
      await new Promise<void>((resolve) => setImmediate(resolve));
    }
    before = undefined;
    for (;;) {
      signal.throwIfAborted();
      const page = this.jobs.page(before);
      for (const job of page) {
        signal.throwIfAborted();
        try {
          await cleanBotFiles(this.dataDir, job, signal);
          this.jobs.complete(job.botId);
        } catch {
          if (signal.aborted) throw signal.reason;
          this.logger.warn(`Bot cleanup deferred bot=${job.botId}`);
        }
      }
      if (page.length < 50) break;
      before = page.at(-1)?.botId;
      await new Promise<void>((resolve) => setImmediate(resolve));
    }
    before = undefined;
    for (;;) {
      signal.throwIfAborted();
      const page = this.topicJobs.page(before);
      for (const job of page) {
        signal.throwIfAborted();
        try {
          await cleanTopicFiles(this.dataDir, job, signal);
          this.topicJobs.complete(job.topicId);
        } catch {
          if (signal.aborted) throw signal.reason;
          this.logger.warn(
            JSON.stringify({
              module: "bots",
              event: "topic_cleanup_deferred",
              botId: job.botId,
              topicId: job.topicId,
            }),
          );
        }
      }
      if (page.length < 50) break;
      before = page.at(-1)?.topicId;
      await new Promise<void>((resolve) => setImmediate(resolve));
    }
  }
  async stop() {
    clearInterval(this.timer);
    clearTimeout(this.initial);
    this.shutdown.abort();
    await this.pending?.catch(() => {
      /* Cancelled sweep keeps durable jobs for the next start. */
    });
  }
}
