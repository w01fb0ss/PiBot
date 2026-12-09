import { setImmediate } from "node:timers/promises";
import {
  type MemoryDreamSummary,
  type MemoryFailureReason,
  memoryFailureReason,
  RpcError,
  RpcErrorCodes,
} from "@pibot/protocol-base";
import {
  BotsRepo,
  DEFAULT_SETTINGS,
  type DreamRun,
  MemoryDreamRepo,
  memoryMaintenanceUsage,
  SettingsRepo,
  transaction,
} from "@pibot/storage";
import { DreamDailyBudgetError, draftDreamOwner, dreamConflict } from "./memory-dream-plan.ts";
import { programDreamOwner } from "./memory-dream-program.ts";
import { proposeDreamReflection } from "./memory-dream-reflection.ts";
import { dayStart } from "./memory-extraction-attempt.ts";
import { applyLayerMoves, referenceNotes, staleReferenceNotes } from "./memory-layer-moves.ts";
import { ORGANIZATION_PROPOSALS } from "./memory-organization.ts";
import { organizationErrorDetails } from "./memory-organization-errors.ts";
import type { OrganizationDeps } from "./memory-organization-queue.ts";

const scanMs = 60_000;
const lightIdleSeconds = 600;
const fullIdleSeconds = 3600;
const moreNotesIdleSeconds = 1800;
const moreNotes = 8;
const checkEnabledMs = 500;
const runMs = 300_000;
const userCursor = "!";

class DreamBatchBoundary extends Error {}

function localDay(now = new Date()) {
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

function isStorageFull(error: unknown) {
  const e = error as { code?: unknown; errcode?: unknown } | null;
  return (
    e?.code === "ERR_SQLITE_ERROR" && typeof e.errcode === "number" && (e.errcode & 255) === 13
  );
}

interface DreamDeps extends OrganizationDeps {
  activity?(
    signal: AbortSignal,
  ): Promise<{ idleSeconds: number; supply: "ac" | "battery" | "unknown" } | null>;
  interrupt(): boolean;
  finished(id: string): void;
}

export class MemoryDream {
  private readonly repo: MemoryDreamRepo;
  private readonly bots: BotsRepo;
  private readonly automaticSetting;
  private readonly localOnlySetting;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private operation: Promise<MemoryDreamSummary | null> | undefined;
  private readonly closing = new AbortController();
  private owner: AbortController | undefined;
  private stopped = false;
  private lastBotWork = Date.now();

  constructor(private readonly deps: DreamDeps) {
    this.repo = new MemoryDreamRepo(deps.db);
    this.bots = new BotsRepo(deps.db);
    this.automaticSetting = deps.db.prepare(
      "SELECT value FROM settings WHERE key='memoryDreamEnabled'",
    );
    this.localOnlySetting = deps.db.prepare(
      "SELECT value FROM settings WHERE key='memoryDreamLocalOnly'",
    );
  }

  start() {
    this.repo.recover(new Date().toISOString());
    // The former automatic queue no longer runs. Its old streaks should not be shown as failures
    // of a program-only pass, and its receipts remain available in the old maintenance ledger.
    this.deps.db
      .prepare("DELETE FROM background_task_health WHERE task='memory_organization'")
      .run();
    this.repo.pruneFacts();
    this.schedule();
  }

  private schedule() {
    if (this.stopped) return;
    this.timer = setTimeout(() => {
      void this.tick().finally(() => this.schedule());
    }, scanMs);
    this.timer.unref?.();
  }

  enabled() {
    const setting = this.automaticSetting.get();
    return setting ? setting.value === "true" : DEFAULT_SETTINGS.memoryDreamEnabled === true;
  }

  idle() {
    return !this.operation;
  }

  userWork() {
    this.lastBotWork = Date.now();
    this.owner?.abort();
  }

  private async tick() {
    try {
      if (!this.enabled() || this.stopped || !this.idle() || !this.deps.isIdle()) return;
      await this.run(false, this.closing.signal);
    } catch (error) {
      if (
        !this.closing.signal.aborted &&
        !(error instanceof RpcError && error.code === RpcErrorCodes.busy)
      )
        this.warn("memory_dream_schedule_failed", error);
    }
  }

  last() {
    const run = this.repo.last();
    return run ? this.summary(run) : null;
  }

  private summary(run: DreamRun): MemoryDreamSummary {
    const {
      day: _day,
      cursor: _cursor,
      mode: _mode,
      changedSince: _since,
      batchLimited: _batchLimited,
      stage: _stage,
      receipts,
      undone,
      budgetUpdate,
      ...summary
    } = run;
    return {
      ...summary,
      ...(budgetUpdate && { budgetUpdated: true as const }),
      undoable: run.status !== "running" && !undone && receipts.length > 0,
    };
  }

  private canResume(run: DreamRun, manual: boolean) {
    if (run.undone || run.batchLimited) return false;
    if (run.status === "interrupted") return true;
    if (run.status === "failed") return manual;
    if (run.status !== "limited") return false;
    if (run.budgetUpdate === "continue") return manual;
    if (run.budgetUpdate !== "retry") return false;
    const used = memoryMaintenanceUsage(this.deps.db, dayStart());
    const settings = new SettingsRepo(this.deps.db).get();
    return (
      used.costUsd < (settings.memoryExtractionDailyCostUsd ?? 0.5) &&
      used.tokens < (settings.memoryExtractionDailyTokens ?? 2_000_000)
    );
  }

  async run(manual: true, requestSignal: AbortSignal): Promise<MemoryDreamSummary>;
  async run(manual: false, requestSignal: AbortSignal): Promise<MemoryDreamSummary | null>;
  async run(manual: boolean, requestSignal: AbortSignal): Promise<MemoryDreamSummary | null> {
    if (!this.idle() || this.stopped || !this.deps.isIdle())
      throw new RpcError(RpcErrorCodes.busy, "memory_dream_busy");
    const day = localDay();
    const previous = this.repo.last();
    const controller = new AbortController();
    const signal = AbortSignal.any([
      requestSignal,
      this.closing.signal,
      controller.signal,
      AbortSignal.timeout(runMs),
    ]);
    // Stop an in-flight model request when the owner turns off automation or restricts it to
    // local models. Completed program transactions remain valid and resume skips them.
    const allowRemote = this.localOnlySetting.get()?.value !== "true";
    const watch = setInterval(() => {
      if (signal.aborted) return;
      try {
        if (
          (!manual && !this.enabled()) ||
          (allowRemote && this.localOnlySetting.get()?.value === "true")
        )
          controller.abort();
      } catch (error) {
        controller.abort();
        this.warn("memory_dream_setting_read_failed", error);
      }
    }, checkEnabledMs);
    watch.unref?.();
    const holder = this.startRun(manual, day, previous, signal);
    // Store the in-progress admission check too, so another model worker cannot overtake it.
    this.operation = holder;
    void this.operation.catch(() => {
      /* The original promise reports the failure. */
    });
    this.owner = controller;
    try {
      return await holder;
    } catch (error) {
      if (!manual && signal.aborted) return null;
      if (manual && isStorageFull(error))
        throw new RpcError(RpcErrorCodes.internal, "memory_dream_disk_full");
      throw error;
    } finally {
      clearInterval(watch);
      this.operation = undefined;
      this.owner = undefined;
    }
  }

  private canContinue(manual: boolean, signal: AbortSignal) {
    signal.throwIfAborted();
    return this.deps.isIdle() && (manual || this.enabled());
  }

  private async mode(manual: boolean, mode: DreamRun["mode"] | undefined, signal: AbortSignal) {
    if (!this.canContinue(manual, signal)) return undefined;
    if (manual) return mode ?? "full";
    const activity = await this.deps.activity?.(signal);
    if (!this.canContinue(manual, signal)) return undefined;
    const idle = Math.min(
      (Date.now() - this.lastBotWork) / 1000,
      activity?.idleSeconds ?? Infinity,
    );
    if (idle < lightIdleSeconds) return undefined;
    if (mode) return mode;
    const fullAt = this.repo.lastFullAt();
    const needsFull = !fullAt || localDay(new Date(fullAt)) !== localDay();
    if (needsFull && activity?.supply !== "battery" && idle >= moreNotesIdleSeconds) {
      const ready =
        idle >= fullIdleSeconds || this.repo.recentChanges(fullAt, moreNotes) >= moreNotes;
      if (ready && this.repo.workSince(fullAt ?? null, new Date().toISOString())) return "full";
    }
    return "light";
  }

  private async startRun(
    manual: boolean,
    day: string,
    previous: DreamRun | undefined,
    signal: AbortSignal,
  ) {
    const continuation =
      previous?.undone === 0 &&
      (previous.batchLimited || (previous.status === "limited" && !previous.day.startsWith(day)))
        ? previous
        : undefined;
    const resume = previous && this.canResume(previous, manual) ? previous : undefined;
    const mode = await this.mode(manual, (resume ?? continuation)?.mode, signal);
    if (!mode) {
      if (manual) throw new RpcError(RpcErrorCodes.busy, "memory_dream_busy");
      return null;
    }
    const now = new Date().toISOString();
    const changedSince = mode === "light" ? (previous?.startedAt ?? null) : null;
    if (!manual && !resume && !continuation) {
      if (previous?.status === "failed" && previous.day.startsWith(day)) return null;
      if (previous?.status === "limited" && previous.day.startsWith(day)) return null;
      if (mode === "light" && !this.repo.workSince(changedSince, now)) return null;
    }
    if (!this.deps.interrupt()) {
      if (manual) throw new RpcError(RpcErrorCodes.busy, "memory_dream_busy");
      return null;
    }
    const settings = new SettingsRepo(this.deps.db).get();
    const cursor = (resume ?? continuation)?.cursor ?? null;
    const id =
      resume?.id ??
      this.repo.start(
        day,
        now,
        cursor,
        mode,
        continuation?.changedSince ?? changedSince,
        continuation?.stage,
      );
    if (resume) this.repo.resume(id);
    let failureReason: MemoryFailureReason | undefined;
    let batchLimit = false;
    let status: Exclude<DreamRun["status"], "running"> = "done";
    try {
      const current = this.read(id);
      if (!(await this.processOwners(current, manual, signal))) status = "interrupted";
      else if (current.stage === "program" && mode === "full") {
        this.repo.advanceToReflection(id);
        if (!(await this.processOwners(this.read(id), manual, signal))) status = "interrupted";
      }
    } catch (error) {
      if (isStorageFull(error)) {
        status = "interrupted";
        throw error;
      }
      batchLimit = error instanceof DreamBatchBoundary;
      const { error: reason } = organizationErrorDetails(error);
      status = signal.aborted
        ? "interrupted"
        : reason === "budget_exhausted" || batchLimit
          ? "limited"
          : "failed";
      if (status === "failed") {
        failureReason = memoryFailureReason(
          reason,
          new SettingsRepo(this.deps.db).get().memoryDreamLocalOnly === true,
        );
        this.warn("memory_dream_run_failed", error);
      } else if (status === "limited" && error instanceof DreamDailyBudgetError) {
        failureReason = "budget_exhausted";
      }
    } finally {
      const at = new Date().toISOString();
      if (batchLimit) this.repo.finishBatch(id, at);
      else {
        if (
          status === "done" &&
          mode === "full" &&
          settings.memoryDreamLocalOnly &&
          ((!settings.defaultModel && !settings.auxiliaryModel) || !this.deps.draftMemories)
        )
          failureReason = "local_only_no_model";
        this.repo.finish(id, status, at, failureReason);
      }
    }
    const result = this.summary(this.read(id));
    this.repo.prune(new Date(Date.now() - 35 * 86_400_000).toISOString());
    this.repo.pruneFacts();
    this.deps.finished(id);
    return result;
  }

  private async processOwners(run: DreamRun, manual: boolean, signal: AbortSignal) {
    let cursor = run.cursor;
    if (cursor === null) {
      const main = this.bots.getMain();
      const first = main && !main.archivedAt ? main.id : this.bots.activeIds()[0];
      if (first && !(await this.process(run, first, "user", userCursor, manual, signal)))
        return false;
      cursor = userCursor;
    }
    for (;;) {
      const batch = this.bots.activeIds(cursor);
      if (!batch.length) return true;
      for (const botId of batch) {
        if (!(await this.process(this.read(run.id), botId, "bot", botId, manual, signal)))
          return false;
        cursor = botId;
      }
    }
  }

  private read(id: string) {
    const run = this.repo.get(id);
    if (!run) throw new Error("dream_run_unowned");
    return run;
  }

  private async process(
    run: DreamRun,
    botId: string,
    scope: "user" | "bot",
    cursor: string,
    manual: boolean,
    signal: AbortSignal,
  ) {
    // Yield at scope boundaries so a queued chat can pre-empt program-only passes as well.
    await setImmediate();
    if (!this.canContinue(manual, signal)) return false;
    const memory = this.deps.memory;
    const owner = scope === "user" ? "user" : botId;
    // Resident notes are bounded by their cap; the model only ever sees these.
    let notes = memory.list(botId, scope, owner, { limit: 100 }, "resident");
    const factOwner = { scope, ownerId: owner };
    if (run.stage === "program") {
      const now = Date.now();
      const observations = new Map(
        (memory.recallSnapshot(botId, { ids: notes.map((note) => note.id), signal }) ?? []).map(
          (entry) => [entry.memoryId, entry],
        ),
      );
      const moves = applyLayerMoves(this.deps, botId, factOwner, notes, observations, now, signal);
      if (moves.promoted || moves.demoted) {
        notes = memory.list(botId, scope, owner, { limit: 100 }, "resident");
        memory.layerChanged(botId, factOwner);
      }
      // Reference notes join only the program comparison (duplicates and conflicts across layers);
      // stale ones are offered for deletion (again only after another 180 days), never removed.
      const all = [
        ...notes,
        ...referenceNotes(this.deps.db, this.deps.redactor, botId, factOwner, signal),
      ];
      const program = programDreamOwner(this.deps.db, factOwner, all, now, run.changedSince);
      if (run.mode === "full") {
        const offered = new Set(
          program.proposals.flatMap((proposal) => [...proposal.ids, proposal.comparisonId ?? ""]),
        );
        for (const note of staleReferenceNotes(
          this.deps.db,
          this.deps.redactor,
          botId,
          factOwner,
          now,
        )) {
          if (program.proposals.length >= ORGANIZATION_PROPOSALS) break;
          if (!offered.has(note.id)) program.proposals.push({ action: "remove", ids: [note.id] });
        }
      }
      this.applyProgram(run, botId, factOwner, cursor, all, program, signal);
      return true;
    }
    const plan = await draftDreamOwner(this.deps, this.repo, run, botId, factOwner, notes, signal);
    if (plan.dropped)
      this.deps.logger.warn(
        JSON.stringify({
          module: "memory",
          reasonCode: "memory_dream_proposals_dropped",
          count: Math.min(plan.dropped, 100),
        }),
      );
    if (!this.canContinue(manual, signal)) return false;
    const noteById = new Map(notes.map((note) => [note.id, note]));
    return transaction(this.deps.db, () => {
      signal.throwIfAborted();
      if (!manual && !this.enabled()) return false;
      let proposed = 0;
      for (const proposal of plan.suggested) {
        const expected = proposal.ids.map((id) => noteById.get(id));
        if (!memory.dreamCurrent(botId, scope, owner, expected)) continue;
        proposed += memory.applyOrganization(botId, scope, owner, proposal, true);
      }
      for (const note of plan.projects) {
        try {
          if (memory.dreamProject(botId, note)) proposed++;
        } catch (error) {
          if (!dreamConflict(error)) this.warn("memory_dream_project_suggestion_failed", error);
        }
      }
      if (
        plan.reflection &&
        memory.dreamCurrent(
          botId,
          scope,
          owner,
          plan.reflection.ids.map((id) => noteById.get(id)),
        )
      )
        proposed += proposeDreamReflection(this.deps, botId, plan.reflection);
      const result = { receipts: [], merged: 0, retired: 0, proposed, fallback: plan.fallback };
      this.repo.checkpoint(
        run.id,
        cursor,
        result,
        plan.processedFactSequence === undefined
          ? undefined
          : { ...factOwner, through: plan.processedFactSequence },
        plan.programOnly,
      );
      return true;
    });
  }

  private applyProgram(
    run: DreamRun,
    botId: string,
    owner: { scope: "user" | "bot"; ownerId: string },
    cursor: string,
    notes: ReturnType<OrganizationDeps["memory"]["list"]>,
    program: ReturnType<typeof programDreamOwner>,
    signal: AbortSignal,
  ) {
    const currentNotes = new Map(notes.map((note) => [note.id, note]));
    const memory = this.deps.memory;
    const result = transaction(this.deps.db, () => {
      signal.throwIfAborted();
      const receipts: DreamRun["receipts"] = [];
      let remaining = 100 - run.receipts.length;
      let incomplete = program.retires.length > remaining;
      let merged = 0;
      let retired = 0;
      let proposed = 0;
      for (const note of program.retires.slice(0, remaining)) {
        receipts.push(...memory.dreamArchive(botId, [note], "expired"));
        retired++;
      }
      remaining -= receipts.length;
      for (const group of program.merges) {
        if (group.length - 1 > remaining) {
          incomplete = true;
          continue;
        }
        const [survivor, ...copies] = group;
        receipts.push(...memory.dreamArchive(botId, copies, "merged", survivor));
        remaining -= copies.length;
        merged++;
      }
      for (const proposal of program.proposals) {
        const expected = proposal.ids.map((id) => currentNotes.get(id));
        if (!memory.dreamCurrent(botId, owner.scope, owner.ownerId, expected)) continue;
        proposed += memory.applyOrganization(botId, owner.scope, owner.ownerId, proposal, true);
      }
      this.repo.checkpoint(run.id, incomplete ? run.cursor : cursor, {
        receipts,
        merged,
        retired,
        proposed,
      });
      return { changed: receipts.length > 0, incomplete };
    });
    if (result.changed) memory.dreamChanged(botId);
    if (result.incomplete) throw new DreamBatchBoundary();
  }

  changes(id: string, signal: AbortSignal) {
    signal.throwIfAborted();
    const run = this.read(id);
    if (run.status === "running" || run.undone) return [];
    return run.receipts.flatMap(({ botId, proposalId }) => {
      const snapshot = this.deps.memory.dreamChange(botId, proposalId);
      const bot = this.bots.get(botId);
      return snapshot && bot
        ? [
            {
              proposalId,
              botName: this.deps.redactor.redact(bot.name).slice(0, 1000),
              text: this.deps.redactor.redact(snapshot).slice(0, 8000),
            },
          ]
        : [];
    });
  }

  undo(id: string, signal: AbortSignal) {
    if (!this.idle()) throw new RpcError(RpcErrorCodes.busy, "memory_dream_busy");
    const run = this.read(id);
    if (run.status === "running" || run.undone || !run.receipts.length)
      throw new RpcError(RpcErrorCodes.invalidParams, "memory_dream_undo_unavailable");
    signal.throwIfAborted();
    transaction(this.deps.db, () => {
      for (const receipt of [...run.receipts].reverse()) {
        this.deps.memory.dreamUndo(receipt.botId, receipt.proposalId);
      }
      this.repo.markUndone(id);
    });
    for (const botId of new Set(run.receipts.map((receipt) => receipt.botId)))
      this.deps.memory.dreamChanged(botId);
    this.deps.finished(id);
    return { ok: true as const };
  }

  async stop() {
    this.stopped = true;
    clearTimeout(this.timer);
    this.closing.abort();
    await this.operation?.catch(() => {
      /* Startup or the active RPC reports the failure. */
    });
  }

  private warn(reasonCode: string, error: unknown) {
    this.deps.logger.warn(
      JSON.stringify({ module: "memory", reasonCode, ...organizationErrorDetails(error) }),
    );
  }
}
