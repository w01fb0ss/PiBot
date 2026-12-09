import { randomUUID } from "node:crypto";
import type { Run } from "@pibot/protocol-base";
import {
  BotsRepo,
  GroupCyclesRepo,
  GroupHandoffsRepo,
  GroupsRepo,
  GroupTasksRepo,
  GroupWorkflowsRepo,
  MessagesRepo,
  openDatabase,
  PowerEventsRepo,
  RunEventsRepo,
  runMigrations,
} from "@pibot/storage";
import { expect, it, vi } from "vitest";
import type { GroupService } from "./group-service.ts";
import { GroupWorkflowDecisions } from "./group-workflow-decisions.ts";
import { replanTrigger } from "./group-workflow-lineage.ts";
import { GroupWorkflowProgress, progressOf } from "./group-workflow-progress.ts";
import { decisionOf, type WorkflowEngine } from "./group-workflow-snapshot.ts";

it.each([false, true])(
  "keeps a merge conflict after a coordinator interruption (tool use: %s)",
  async (usedTool) => {
    const db = openDatabase(":memory:");
    try {
      runMigrations(db);
      const bots = new BotsRepo(db);
      const bot = bots.ensureMainBot();
      const member = bots.create({ ...bot, name: "Writer", isMain: false });
      const groups = new GroupsRepo(db);
      const tasks = new GroupTasksRepo(db, (text) => text);
      const requestMerge = vi.fn();
      const group = groups.create({ name: "Test group", botIds: [bot.id, member.id] });
      const cycles = new GroupCyclesRepo(db);
      const cycleId = cycles.reset(group.id);
      const repo = new GroupWorkflowsRepo(db);
      const messages = new MessagesRepo(db);
      const source = messages.create({
        conversationId: group.conversationId,
        role: "user",
        content: "Run the plan",
        status: "done",
      });
      const now = Date.now();
      const at = (before: number) => new Date(now - before).toISOString();
      const power = new PowerEventsRepo(db);
      power.append({ id: randomUUID(), kind: "suspend", at: at(3_000) });
      const planId = randomUUID();
      const first = {
        id: randomUUID(),
        botId: bot.id,
        groupId: group.id,
        conversationId: group.conversationId,
        cycleId,
        taskId: null,
        userMessageId: source.id,
        parentRunId: null,
        kind: "wake",
        automatic: true,
        status: "aborted",
        errorCode: "aborted",
        stopReason: "aborted",
        startedAt: at(4_000),
        finishedAt: at(2_000),
        triggerKey: replanTrigger(planId),
      } as Run;
      const events = new RunEventsRepo(db);
      if (usedTool)
        events.append({
          runId: first.id,
          conversationId: group.conversationId,
          kind: "tool.called",
        });
      events.append({ runId: first.id, conversationId: group.conversationId, kind: "run.sealed" });
      const runs = new Map([[first.id, first]]);
      const retryId = randomUUID();
      const insert = vi.fn(({ triggerKey }: { triggerKey: string }) => ({
        id: retryId,
        triggerKey,
      }));
      const publish = vi.fn();
      const shutdown = new AbortController();
      const implementation = {
        active: () => group,
        pausedFor: () => false,
        model: async () => ({}),
        groups,
        cycles,
        runs: {
          get: (id: string) => runs.get(id),
          runsLocally: () => true,
          hasNewUserRunAfter: () => false,
          stopCause: () => ({ code: "aborted" }),
        },
        tasks,
        handoffs: { repo: new GroupHandoffsRepo(db) },
        memberWorktrees: { workspace: () => ({ state: "conflict" }) },
        taskChanged: vi.fn(),
        deps: {
          db,
          local: { shutdown },
          redactor: { redact: (text: string) => text },
          chat: { currentLanguage: () => "en", queue: { capacity: () => {}, insert, publish } },
        },
        workflows: { repo },
        wakes: { record: vi.fn(), schedule: vi.fn() },
        changed: vi.fn(),
      };
      const service = implementation as unknown as GroupService;
      const progress = new GroupWorkflowProgress(service, repo);
      vi.spyOn(progress, "hardLimit").mockReturnValue(undefined);
      const stop = vi.spyOn(progress, "stop").mockImplementation(() => {});
      const decision = new GroupWorkflowDecisions({
        service,
        repo,
        progress,
        closed: false,
        audit: vi.fn(),
        announce: vi.fn(),
        schedule: vi.fn(),
        refreshStatus: vi.fn(),
        requestMerge,
      } as unknown as WorkflowEngine);
      Object.assign(implementation.workflows, { handOver: decision.handOver.bind(decision) });

      const fix = {
        id: "fix",
        title: "Repair",
        owner: { botId: member.id },
        task: "Repair the result",
        deliverables: [{ id: "output", path: "result.md", kind: "md" }],
        acceptance: [{ id: "exists", check: "exists", deliverable: "output" }],
      };
      const next = {
        ...fix,
        id: "verify",
        title: "Verify",
        dependsOn: ["fix"],
        deliverables: [{ ...fix.deliverables[0], path: "verification.md" }],
      };
      const plan = repo.create({
        id: planId,
        groupId: group.id,
        skillId: planId,
        contractVersion: null,
        status: "waiting",
        initiatorBotId: bot.id,
        coordinatorBotId: bot.id,
        cycleId,
        sourceMessageId: source.id,
        budgetRootRunId: null,
        workflow: {
          name: "Repair and verify",
          folder: "/fixture",
          source: { kind: "dynamic", planId, originRunId: source.id },
          contract: { steps: [fix, next] },
          dynamicPlan: { name: "Repair and verify", estimatedCostUsd: 0, steps: [fix, next] },
        },
      });
      const taskId = tasks.create({
        groupId: group.id,
        assigneeBotId: member.id,
        title: "Repair",
        instructions: "Repair the result",
        createdByBotId: bot.id,
        executionMode: "parallel",
      }).id;
      repo.createStep({
        workflowRunId: plan.id,
        stepId: fix.id,
        status: "blocked",
        attempt: 0,
        taskId,
        executionRunId: null,
        deliverables: [{ path: "result.md" }],
        ownerBotId: member.id,
        decisionMessageId: null,
      });
      repo.createStep({
        workflowRunId: plan.id,
        stepId: next.id,
        status: "waiting",
        attempt: 0,
        taskId: null,
        executionRunId: null,
        deliverables: [],
        ownerBotId: member.id,
        decisionMessageId: null,
      });
      progress.save(plan, {
        ...progressOf(plan),
        replans: 2,
        requested: true,
        replanRunId: first.id,
        merges: { fix: { code: "merge_conflict", files: ["result.md"] } },
      });
      const signal = AbortSignal.timeout(5_000);
      const latest = () => repo.get(planId) ?? plan;
      if (!usedTool) {
        await progress.replan(latest(), signal);
        expect(insert).not.toHaveBeenCalled();
        expect(progressOf(latest()).replanRunId).toBe(first.id);
        power.append({ id: randomUUID(), kind: "resume", at: at(500) });
        await progress.replan(latest(), signal);
        expect(publish).toHaveBeenCalledOnce();
        expect(progressOf(latest())).toMatchObject({ replanRunId: retryId, replans: 2 });
        expect(cycles.get(group.id).rounds).toBe(0);
        runs.set(retryId, { ...first, id: retryId, triggerKey: replanTrigger(planId, true) });
      }
      await progress.replan(latest(), signal);
      expect(stop).not.toHaveBeenCalled();
      expect(latest().status).toBe("waiting");
      expect(progressOf(latest())).toMatchObject({ requested: false, replans: 2 });
      expect(progressOf(latest()).replanRunId).toBeUndefined();
      const [held, dependent] = repo.steps(planId);
      expect(held).toMatchObject({
        status: "blocked",
        taskId,
        deliverables: [{ path: "result.md" }],
      });
      expect(dependent).toMatchObject({ status: "waiting" });
      const message = held?.decisionMessageId ? messages.get(held.decisionMessageId) : undefined;
      expect(decisionOf(message?.usage)).toMatchObject({
        reasonCode: "merge_conflict",
        confirmationRequired: false,
      });
      expect(message?.content).toContain("result.md");
      expect(insert).toHaveBeenCalledTimes(usedTool ? 0 : 1);
      const resolution = {
        groupId: group.id,
        workflowRunId: plan.id,
        stepId: fix.id,
        confirmed: true as const,
      };
      expect(() => decision.resolve({ ...resolution, action: "accept" })).toThrow(
        "group_workflow_confirmation_unavailable",
      );
      expect(decision.resolve({ ...resolution, action: "retry" })).toEqual({ ok: true });
      expect(repo.steps(plan.id).find((step) => step.stepId === fix.id)).toMatchObject({
        status: "passed",
        attempt: 0,
        taskId,
        decisionMessageId: held?.decisionMessageId,
      });
      expect(requestMerge).toHaveBeenCalledExactlyOnceWith(plan.id, fix.id);
    } finally {
      db.close();
    }
  },
);
