import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as waitForIO } from "node:timers/promises";
import type { AgentRuntime, AgentRuntimeDeps, BotSession, OpenSessionOptions } from "@pibot/agent";
import { AgentError, PI_VERSION } from "@pibot/agent";
import {
  BaseInboxItemSchema,
  type ConnectorTool,
  createEventEnvelopeSchema,
  createPeer,
  type ImageModelInfo,
  KernelEvents,
  KernelMethods,
  type Port,
} from "@pibot/protocol-base";
import { BotSessionsRepo, BotsRepo, DispatchModelRoutesRepo, GroupTasksRepo } from "@pibot/storage";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { credentialsCapability } from "../../credentials/src/brain/index.ts";
import {
  CredentialEvents,
  CredentialMethods,
  GoogleCompatEvents,
  GoogleCompatMethods,
  UserSecretEvents,
  UserSecretMethods,
} from "../../credentials-contract/src/index.ts";
import { memoryCapability } from "../../memory/src/brain/index.ts";
import { providersCapability } from "../../models/src/brain/index.ts";
import { ModelProviderEvents, ModelProviderMethods } from "../../models-contract/src/index.ts";
import { createOrchestrationFactory } from "../../orchestration/src/index.ts";
import { workspacesCapability } from "../../workspaces/src/brain/index.ts";
import {
  ChangesEvents,
  ChangesMethods,
  FileCheckpointMethods,
  ManagedWorktreeMethods,
} from "../../workspaces-contract/src/index.ts";
import { type BrainHost, startBrain } from "./index.ts";
import { runModelOverride } from "./runtime/models/run-model.ts";
import { ConnectorToolError } from "./runtime/tools/connectors/connector-tools.ts";
import type { ConnectorsPort } from "./runtime/tools/connectors/port.ts";
import type { SkillsPort } from "./runtime/tools/skills/port.ts";

const factory = vi.hoisted(() => vi.fn());
const TestEvents = {
  ...KernelEvents,
  ...ModelProviderEvents,
  ...CredentialEvents,
  ...GoogleCompatEvents,
  ...UserSecretEvents,
  ...ChangesEvents,
} as const;
const TestMethods = {
  ...KernelMethods,
  ...ModelProviderMethods,
  ...CredentialMethods,
  ...GoogleCompatMethods,
  ...UserSecretMethods,
  ...ChangesMethods,
  ...FileCheckpointMethods,
  ...ManagedWorktreeMethods,
  "events.resume": {
    params: KernelMethods["events.resume"].params,
    result: z.array(createEventEnvelopeSchema(TestEvents)),
  },
} as const;
const testComposition = {
  methods: TestMethods,
  events: TestEvents,
  tools: { specs: {}, groups: [] },
  inboxItemSchema: BaseInboxItemSchema,
} as const;
vi.mock("@pibot/agent", async (original) => ({
  ...(await original<typeof import("@pibot/agent")>()),
  createAgentRuntime: factory,
}));

function ports() {
  const listeners = [new Set<(value: unknown) => void>(), new Set<(value: unknown) => void>()];
  const wire: unknown[] = [];
  const pair = [0, 1].map(
    (i): Port => ({
      post(value) {
        wire.push(structuredClone(value));
        queueMicrotask(() => {
          for (const listener of listeners[1 - i] ?? []) listener(value);
        });
      },
      onMessage(listener) {
        listeners[i]?.add(listener);
        return () => {
          listeners[i]?.delete(listener);
        };
      },
    }),
  );
  return { server: pair[0] as Port, client: pair[1] as Port, wire };
}

const model = {
  provider: "openai",
  id: "test",
  name: "Test",
  contextWindow: 8192,
  input: ["text"] as ["text"],
  reasoning: false,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
};
const testKey = "test-private-credential-ABCD";

// Each case boots a whole brain; on slower machines that alone can pass the 5 s default.
describe("T8 brain", { timeout: 20_000 }, () => {
  let dir: string;
  let brain: Awaited<ReturnType<typeof startBrain>>;
  let peer: ReturnType<typeof createPeer<typeof TestMethods, typeof TestEvents>>;
  let wire: unknown[];
  let guardedFetch: typeof globalThis.fetch;
  let deps: AgentRuntimeDeps;
  let runtime: AgentRuntime;
  const estimateContext = vi.fn<NonNullable<AgentRuntime["estimateContext"]>>();
  let prompt: BotSession["prompt"];
  let abort: ReturnType<typeof vi.fn<() => Promise<void>>>;
  let detect: ReturnType<typeof vi.fn<() => Promise<string[]>>>;
  let read: ReturnType<typeof vi.fn<(name: string) => Promise<string | undefined>>>;
  let botId: string;
  let opened: OpenSessionOptions[];
  let finish: ((value: { stopReason: string; usage?: unknown }) => void) | undefined;
  let reject: ((error: unknown) => void) | undefined;
  let delta: ((event: { type: "delta"; text: string }) => void) | undefined;
  let env: NodeJS.ProcessEnv;
  let host: BrainHost;
  let provideConnectors: (port: ConnectorsPort) => void;
  let provideSkills: (commandEntries: NonNullable<SkillsPort["commandEntries"]>) => void;
  let provideImageModel: (model: ImageModelInfo) => void;

  async function configure() {
    await peer.call("providers.setApiKey", { providerId: "openai", apiKey: testKey });
    await peer.call("bots.update", { botId, modelProvider: "openai", modelId: "test" });
  }
  async function waitPrompt() {
    // Workspace identity checks now complete real filesystem IO before opening the SDK.
    for (let turn = 0; turn < 200 && !delta; turn++) await waitForIO(5);
    expect(delta).toBeDefined();
  }
  async function history() {
    return peer.call("chat.history", { botId });
  }

  beforeEach(async () => {
    env = { ...process.env };
    vi.stubGlobal(
      "fetch",
      vi.fn(() => {
        throw new Error("Real network prohibited");
      }),
    );
    guardedFetch = globalThis.fetch;
    dir = await mkdtemp(join(tmpdir(), "pibot-brain-test-"));
    const pair = ports();
    wire = pair.wire;
    opened = [];
    finish = undefined;
    reject = undefined;
    delta = undefined;
    prompt = vi.fn<BotSession["prompt"]>(async (_text, onEvent) => {
      delta = onEvent;
      return new Promise<{ stopReason: string; usage?: unknown }>((resolve, fail) => {
        finish = resolve;
        reject = fail;
      });
    });
    abort = vi.fn(async () => {
      reject?.(new AgentError("aborted"));
    });
    detect = vi.fn(async () => ["OPENAI_API_KEY"]);
    read = vi.fn(async () => testKey);
    runtime = {
      estimateContext: estimateContext.mockReset(),
      generatePersona: vi.fn(async () => {
        throw new AgentError("provider_error");
      }),
      listModels: vi.fn(async ({ availableOnly } = {}) =>
        !availableOnly || deps.hasApiKey("openai") ? [model] : [],
      ),
      testProvider: vi.fn(async () => ({ ok: true, modelCount: 1 })),
      fetchCustomModels: vi.fn(async () => [{ id: "found" }]),
      resolveCustomModels: vi.fn<AgentRuntime["resolveCustomModels"]>(async (models) =>
        models.map((model) => ({
          ...model,
          capabilities: {
            reasoning: model.reasoning ?? false,
            input: model.input ?? ["text"],
            contextWindow: model.contextWindow ?? 32768,
            maxTokens: model.maxTokens ?? 4096,
            thinkingLevels: ["off"],
          },
        })),
      ),
      openSession: vi.fn<AgentRuntime["openSession"]>(async (opts) => {
        opened.push({
          ...opts,
          systemPrompt:
            typeof opts.systemPrompt === "function"
              ? opts.systemPrompt(model, "OpenAI")
              : opts.systemPrompt,
        });
        return {
          sessionFile: opts.sessionFile as string,
          prompt: (...args) => prompt(...args),
          abort,
          canAppend: () => true,
          dispose: vi.fn(),
        };
      }),
    };
    factory.mockImplementation((input: AgentRuntimeDeps) => {
      deps = input;
      return runtime;
    });
    host = {
      secrets: {
        isAvailable: async () => true,
        encrypt: async (value) => Uint8Array.from(Buffer.from(value), (byte) => byte ^ 0xa5),
        decrypt: async (value) => Buffer.from(value.map((byte) => byte ^ 0xa5)).toString(),
      },
      env: { detect, read },
    };
    const dateTimeFormat = vi.spyOn(Intl, "DateTimeFormat").mockReturnValue({
      resolvedOptions: () => ({ locale: "en-US" }),
    } as Intl.DateTimeFormat);
    try {
      brain = await startBrain({
        orchestration: createOrchestrationFactory(),
        capabilities: [
          {
            id: "test-connectors",
            register(ctx) {
              provideConnectors = ctx.connectors.provide;
              provideImageModel = (image) =>
                ctx.images.provide({
                  requireModel: async () => image,
                  name: vi.fn(),
                  assertVisible: vi.fn(),
                  execute: vi.fn(),
                  run: vi.fn(),
                });
              provideSkills = (commandEntries) =>
                ctx.skills.provide({
                  commandEntries,
                  root: () => join(dir, "skills"),
                  promptEntries: async () => [],
                  markUsedAt: () => undefined,
                  create: vi.fn(),
                  exportDocuments: async () => [],
                  exportPackages: async () => [],
                  propose: vi.fn(),
                  inventory: async () => [],
                  replace: vi.fn(),
                  remove: vi.fn(),
                  workflowSkill: vi.fn(),
                  findWorkflow: async () => undefined,
                  planMethodKeys: async () => [],
                  workflowForFiles: async () => undefined,
                });
              return {};
            },
          },
          providersCapability(),
          memoryCapability(),
          credentialsCapability(),
          workspacesCapability(),
        ],
        port: pair.server,
        dataDir: dir,
        version: "0.0.0",
        platform: "darwin",
        host,
        composition: testComposition,
      });
    } finally {
      dateTimeFormat.mockRestore();
    }
    peer = createPeer(pair.client, { methods: TestMethods, events: TestEvents });
    botId = (await peer.call("bots.list", undefined))[0]?.id as string;
  }, 60_000);

  afterEach(async () => {
    finish?.({ stopReason: "stop" });
    await brain?.stop();
    peer?.dispose();
    await rm(dir, { recursive: true, force: true });
    for (const key of Object.keys(process.env)) if (!(key in env)) delete process.env[key];
    Object.assign(process.env, env);
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it.each(["chat", "image"] as const)(
    "persists and audits normalized %s thinking for both topic and task overrides",
    async (category) => {
      await configure();
      const selection = { provider: model.provider, id: model.id };
      vi.mocked(runtime.listModels).mockResolvedValue([
        { ...model, reasoning: true, thinkingLevels: ["off", "high", "xhigh"] },
      ]);
      if (category === "image")
        provideImageModel({
          ...selection,
          name: "Image",
          output: ["image"],
          modes: ["text-to-image"],
          configured: true,
          source: "sdk",
          recipient: "example.test",
        });
      const db = new DatabaseSync(join(dir, "pibot.db"));
      try {
        const bots = new BotsRepo(db);
        const main = bots.get(botId);
        expect(main).toBeDefined();
        if (!main) throw new Error("Missing main Bot");
        const owner = bots.create({
          ...main,
          name: "Assignee",
          isMain: false,
          category,
          ...(category === "image" && { imageMode: "text-to-image" }),
          thinkingLevel: "off",
          thinkingPreference: null,
        });
        const topic = await peer.call("topics.create", { botId: owner.id });
        const external = bots.create({ ...main, name: "External", isMain: false, kind: "agent" });
        const group = await peer.call("groups.create", {
          name: "Scoped models",
          botIds: [botId, owner.id, external.id],
          coordinatorBotId: botId,
        });
        const tasks = new GroupTasksRepo(db, (text) => text);
        const task = tasks.create({
          groupId: group.id,
          assigneeBotId: owner.id,
          createdByBotId: botId,
          title: "Step",
          instructions: "Test",
        });
        const override = { ...selection, thinkingLevel: "max" as const };
        const expected = category === "chat" ? { ...selection, thinkingLevel: "xhigh" } : selection;
        const dm = await peer.call("chat.topicModel.set", { conversationId: topic.id, override });
        const step = await peer.call("groups.taskModel.set", { taskId: task.id, override });
        expect(dm.modelOverride).toEqual(expected);
        expect(step.modelOverride).toEqual(expected);
        expect(runModelOverride(db, owner, { conversationId: topic.id })).toEqual(expected);
        const scope = {
          conversationId: task.threadConversationId,
          groupId: group.id,
          taskId: task.id,
        };
        expect(runModelOverride(db, owner, scope)).toEqual(expected);
        for (const kind of ["topic.model_override", "group.task.model_override"] as const) {
          const [entry] = await peer.call("audit.list", { botId: owner.id, kind });
          expect(entry?.detail).toMatchObject({
            providerId: selection.provider,
            modelId: selection.id,
            reasonCode: "set",
          });
          if (category === "image") expect(entry?.detail).not.toHaveProperty("thinkingLevel");
          else expect(entry?.detail.thinkingLevel).toBe("xhigh");
        }
        expect(bots.get(owner.id)).toEqual(owner);
        const modelOnly = await peer.call("chat.topicModel.set", {
          conversationId: topic.id,
          override: selection,
        });
        expect(modelOnly.modelOverride).toEqual(selection);
        const parent = { ...selection, thinkingLevel: "high" as const };
        await peer.call("chat.topicModel.set", {
          conversationId: group.conversationId,
          override: parent,
        });
        const externalTask = tasks.create({
          groupId: group.id,
          assigneeBotId: external.id,
          createdByBotId: botId,
          title: "External step",
          instructions: "Use the external agent model",
        });
        expect(externalTask.inheritedModelOverride).toBeUndefined();
        expect(tasks.get(externalTask.id)?.inheritedModelOverride).toBeUndefined();
        const sibling = tasks.create({
          groupId: group.id,
          assigneeBotId: owner.id,
          createdByBotId: botId,
          title: "Second step",
          instructions: "Test inheritance",
        });
        const inherited = category === "chat" ? parent : undefined;
        expect(sibling.inheritedModelOverride).toEqual(inherited);
        expect(tasks.get(task.id)?.inheritedModelOverride).toEqual(inherited);
        expect(
          runModelOverride(db, owner, { conversationId: group.conversationId, groupId: group.id }),
        ).toEqual(inherited);
        const cleared = await peer.call("groups.taskModel.set", {
          taskId: task.id,
          override: null,
        });
        expect(cleared.modelOverride).toBeUndefined();
        expect(cleared.inheritedModelOverride).toEqual(inherited);
        expect(runModelOverride(db, owner, scope)).toEqual(inherited);
        await peer.call("chat.topicModel.set", {
          conversationId: task.threadConversationId,
          override: selection,
        });
        for (const conversationId of [group.conversationId, task.threadConversationId])
          expect(runModelOverride(db, owner, { ...scope, conversationId })).toEqual(selection);
        expect(
          (await peer.call("groups.tasks", { groupId: group.id })).find((row) => row.id === task.id)
            ?.inheritedModelOverride,
        ).toEqual(selection);
        await peer.call("groups.taskModel.set", { taskId: task.id, override });
        expect(
          runModelOverride(db, owner, { ...scope, conversationId: group.conversationId }),
        ).toEqual(expected);
      } finally {
        db.close();
      }
    },
  );

  it("opens the session with the topic's thinking level and keeps a same-model context hint silent", async () => {
    await configure();
    vi.mocked(runtime.listModels).mockResolvedValue([
      { ...model, reasoning: true, thinkingLevels: ["off", "high", "max"] },
    ]);
    const topic = await peer.call("topics.create", { botId });
    const selection = { provider: model.provider, id: model.id };
    estimateContext.mockResolvedValue({ tokens: 8100, model: selection });
    const db = new DatabaseSync(join(dir, "pibot.db"));
    try {
      const routes = new DispatchModelRoutesRepo(db);
      routes.set(topic.id, "topic", {
        dispatchId: crypto.randomUUID(),
        botId,
        model: { ...selection, thinkingLevel: "high" },
        needs: {},
      });
      await peer.call("chat.topicModel.set", {
        conversationId: topic.id,
        override: { ...selection, thinkingLevel: "max" },
      });
      expect(routes.get(topic.id)).toBeUndefined();
      new BotSessionsRepo(db).set(botId, topic.id, join(dir, "fixture.jsonl"));
      expect(await peer.call("chat.contextHint", { botId, conversationId: topic.id })).toEqual({
        show: false,
      });
      expect(estimateContext).toHaveBeenCalledOnce();
    } finally {
      db.close();
    }
    await peer.call("chat.send", { botId, topicId: topic.id, text: "Hi" });
    await waitPrompt();
    expect(opened.at(-1)).toMatchObject({ model: selection, thinkingLevel: "max" });
  });

  it("rejects no_model before inserting any messages, using available models", async () => {
    const errors: unknown[] = [];
    peer.on("chat.error", (value) => errors.push(value));
    await expect(peer.call("chat.send", { botId, text: "Hi" })).rejects.toMatchObject({
      message: "no_model",
    });
    expect(errors).toEqual([expect.objectContaining({ code: "no_model" })]);
    expect(await history()).toEqual([]);
    expect(runtime.openSession).not.toHaveBeenCalled();
    expect(runtime.listModels).toHaveBeenCalledWith({ availableOnly: true });
  });

  it("answers plain and skill help locally without an available model", async () => {
    await peer.call("settings.set", { language: "en" });
    provideSkills((owner) =>
      owner === botId ? [{ name: "Release notes", description: "Summarize merged changes" }] : [],
    );
    vi.mocked(runtime.listModels).mockClear();
    const all = await peer.call("chat.send", { botId, text: "/help" });
    const help = await peer.call("chat.send", { botId, text: "/Release notes 帮助" });
    expect(all.localReply?.content).toContain("/Release notes · Summarize merged changes");
    expect(help.localReply).toMatchObject({ status: "done", runId: null });
    expect(help.localReply?.content).toContain("Connections › Skills");
    expect(help.localReply?.content).toContain("Pi Bot may ask");
    expect((await history()).map(({ id }) => id)).toEqual([
      all.userMessageId,
      all.assistantMessageId,
      help.userMessageId,
      help.assistantMessageId,
    ]);
    expect(runtime.listModels).not.toHaveBeenCalled();
    expect(runtime.openSession).not.toHaveBeenCalled();
    expect(prompt).not.toHaveBeenCalled();
    await expect(peer.call("chat.send", { botId, text: "/Unknown help" })).rejects.toMatchObject({
      message: "no_model",
    });
  });

  it("lists only group-available skills and honors a qualified bot name without dispatching a run", async () => {
    await peer.call("settings.set", { language: "zh" });
    const member = await peer.call("bots.create", {
      name: "Helper",
      description: "Local fixture",
      systemPrompt: "Fixture only",
    });
    const group = await peer.call("groups.create", {
      name: "Help test",
      botIds: [botId, member.id],
    });
    provideSkills((owner, scope) =>
      owner === member.id
        ? [{ name: scope === group.id ? "检查文档" : "私有技能", description: "检查格式" }]
        : [],
    );
    const all = await peer.call("chat.send", { groupId: group.id, text: "/帮助" });
    const help = await peer.call("chat.send", {
      groupId: group.id,
      text: "/检查文档 @Helper help",
    });
    expect(all.localReply?.content).toContain("/检查文档 @Helper");
    expect(all.localReply?.content).not.toContain("私有技能");
    expect(help.localReply?.content).toContain("连接 › 技能");
    expect(help).toMatchObject({
      groupId: group.id,
      conversationId: group.conversationId,
      runs: [],
    });
    expect(runtime.openSession).not.toHaveBeenCalled();
    expect(prompt).not.toHaveBeenCalled();
  });

  it("streams, checkpoints at 500 ms, persists usage/stopReason, and reopens one DM session", async () => {
    await configure();
    const deltas: string[] = [];
    peer.on("chat.delta", ({ text }) => deltas.push(text));
    vi.useFakeTimers();
    const sent = await peer.call("chat.send", { botId, text: "Hi" });
    await waitPrompt();
    expect((await history()).map((m) => [m.role, m.status, m.content])).toEqual([
      ["user", "done", "Hi"],
      ["assistant", "streaming", ""],
    ]);
    delta?.({ type: "delta", text: "Hello" });
    await vi.advanceTimersByTimeAsync(499);
    expect((await history())[1]?.content).toBe("");
    await vi.advanceTimersByTimeAsync(1);
    expect((await history())[1]?.content).toBe("Hello");
    finish?.({ stopReason: "stop", usage: { input: 2, output: 3 } });
    await vi.waitFor(async () => expect((await history())[1]?.status).toBe("done"));
    expect(deltas.join("")).toBe("Hello");
    expect((await history())[1]).toMatchObject({
      id: sent.assistantMessageId,
      usage: { input: 2, output: 3, stopReason: "stop" },
    });
    delta = undefined;
    await peer.call("chat.send", { botId, text: "Again" });
    await waitPrompt();
    expect(opened[1]?.sessionFile).toBe(opened[0]?.sessionFile);
    expect(opened[0]?.homeDir).toBe(join(dir, "bots", botId, "home"));
    expect(opened[0]?.systemPrompt).toContain("Commands: ask");
    expect(opened[0]?.systemPrompt).toContain("Files and commands obey workplace boundaries");
  });

  it("offers a selected connection for one turn and rechecks a shortcut call through the connector gate", async () => {
    const connectorId = "00000000-0000-4000-8000-000000000001";
    const schema = {
      type: "object",
      properties: { query: { type: "string" } },
      required: ["query"],
      additionalProperties: false,
    };
    const tool: ConnectorTool = {
      connectorId,
      catalogVersion: 4,
      tool: "list_events",
      description: "List matching events",
      schema,
      enabled: true,
      readOnly: true,
      suggestedReadOnly: true,
      idempotentHint: false,
    };
    let assigned = true;
    const resolveTool = vi.fn(() => {
      throw new ConnectorToolError("connector_unavailable");
    });
    const dispatch = vi.fn();
    provideConnectors({
      commandCandidates: (target) =>
        target.kind === "bot" && target.id === botId
          ? [
              {
                command: { id: connectorId, name: "Team Calendar", kind: "mcp" },
                available: assigned,
              },
              {
                command: { id: "00000000-0000-4000-8000-000000000002", name: "Team", kind: "mcp" },
                available: true,
              },
            ]
          : [],
      discoverToolsForBot: (_bot, input) => ({
        items: input.connectorId ? [{ ...tool, connectorId: input.connectorId }] : [],
        nextCursor: null,
      }),
      resolveTool,
      dispatch,
      get: vi.fn(),
      access: vi.fn(),
      tool: vi.fn(),
      plugin: vi.fn(),
      getConnector: vi.fn(),
      capabilitySuggestions: () => [],
      capabilityConnectors: () => [],
      capabilityTools: () => [],
      dispatchCapability: vi.fn(),
      dispatchDraft: vi.fn(),
    });
    const help = await peer.call("chat.send", { botId, text: "/Team Calendar help" });
    expect(help.localReply?.content).toContain("list\\_events");
    expect(help.localReply?.content).toMatch(/Connections › MCP|连接 › MCP/u);
    expect(dispatch).not.toHaveBeenCalled();
    expect(runtime.openSession).not.toHaveBeenCalled();
    await configure();
    const text = "/Team Calendar find this week's events";
    const sent = await peer.call("chat.send", { botId, text });
    await waitPrompt();
    const ports = opened[0]?.localTools;
    const alias = ports?.definitions.find((definition) =>
      definition.name.startsWith("connection_list_events_"),
    );
    expect(alias?.parameters).toEqual(schema);
    const context = await opened[0]?.context?.prepare(AbortSignal.timeout(5_000));
    expect(context?.execution).toContain('The user selected "Team Calendar".');
    expect(opened[0]?.systemPrompt).not.toContain('The user selected "Team Calendar".');
    expect((await history())[2]?.content).toBe(text);
    await expect(
      peer.call("chat.append", {
        botId,
        topicId: sent.conversationId ?? "",
        runId: sent.runId,
        requestId: "00000000-0000-4000-8000-000000000003",
        mode: "steer",
        text,
      }),
    ).rejects.toMatchObject({ message: "append_unavailable" });
    expect(await history()).toHaveLength(4);
    assigned = false;
    expect(
      await ports?.authorize(
        { id: "revoked", tool: alias?.name ?? "", input: { query: "this week" } },
        AbortSignal.timeout(5_000),
      ),
    ).toMatchObject({ allow: false });
    expect(resolveTool).toHaveBeenCalledWith(
      botId,
      {
        connectorId,
        catalogVersion: 4,
        tool: "list_events",
        args: { query: "this week" },
      },
      undefined,
    );
    expect(dispatch).not.toHaveBeenCalled();

    delta?.({ type: "delta", text: "The connection is unavailable." });
    finish?.({ stopReason: "stop" });
    await vi.waitFor(async () => expect((await history())[3]?.status).toBe("done"));
    const list = await peer.call("chat.send", { botId, text: "/help" });
    expect(list.localReply?.content).not.toContain("/Team Calendar");
    expect(list.localReply?.content).toContain("/Team");
    delta = undefined;
    await peer.call("chat.send", { botId, text });
    await waitPrompt();
    expect(opened[1]?.localTools?.definitions.some((value) => value.name === alias?.name)).toBe(
      false,
    );
    const nextContext = await opened[1]?.context?.prepare(AbortSignal.timeout(5_000));
    expect(nextContext?.execution).not.toContain("The user selected");
  });

  it("abort preserves partial output and releases the Bot", async () => {
    await configure();
    const sent = await peer.call("chat.send", { botId, text: "Hi" });
    await waitPrompt();
    delta?.({ type: "delta", text: "partial" });
    await peer.call("chat.abort", { runId: sent.runId });
    expect(abort).toHaveBeenCalledOnce();
    expect((await history())[1]).toMatchObject({
      content: "partial",
      status: "aborted",
      errorCode: "aborted",
    });
    await expect(peer.call("chat.abort", { runId: sent.runId })).resolves.toEqual({ ok: true });
    delta = undefined;
    await peer.call("chat.send", { botId, text: "Next" });
    await waitPrompt();
  });

  it.each([
    [401, "auth_failed"],
    [403, "auth_failed"],
    [429, "rate_limited"],
    [500, "provider_error"],
  ] as const)("maps status %s without returning raw SDK diagnostics", async (status, code) => {
    await configure();
    await peer.call("chat.send", { botId, text: "Hi" });
    await waitPrompt();
    reject?.({ status, message: `Request failed ${testKey}` });
    await vi.waitFor(async () => expect((await history())[1]?.errorCode).toBe(code));
    expect((await history())[1]?.status).toBe("error");
    expect(
      JSON.stringify(
        wire.filter(
          (v) =>
            (v as { result?: unknown; method?: string }).result !== undefined ||
            (v as { id?: string }).id === undefined,
        ),
      ),
    ).not.toContain(testKey);
    const logs = await readdir(join(dir, "logs"));
    for (const log of logs)
      expect(await readFile(join(dir, "logs", log), "utf8")).not.toContain(testKey);
  });

  it("keeps the upstream reason in the failed chat message and out of log exports", async () => {
    await configure();
    const { runId } = await peer.call("chat.send", { botId, text: "Hi" });
    await waitPrompt();
    const detail = "Unexpected message role.";
    reject?.(new AgentError("provider_error", 200, detail));
    await vi.waitFor(async () =>
      expect((await history())[1]).toMatchObject({
        status: "error",
        errorCode: "provider_error",
        usage: { providerFailure: { status: 200, detail } },
      }),
    );
    const logsDir = join(dir, "logs");
    const logs = await Promise.all(
      (await readdir(logsDir)).map((name) => readFile(join(logsDir, name), "utf8")),
    );
    const logText = logs.join("\n");
    expect(logText).toContain(`Chat ${runId} provider_error status=200`);
    expect(logText).not.toContain(detail);
    const snapshot = await peer.call("diagnostics.snapshot", undefined);
    expect(snapshot.runs).toContainEqual(
      expect.objectContaining({ runId, errorCode: "provider_error" }),
    );
    expect(JSON.stringify(snapshot)).not.toContain(detail);
  });

  it("rejects concurrent sends even during async availability preflight", async () => {
    await configure();
    const original = runtime.listModels;
    let release!: () => void;
    vi.mocked(runtime.listModels).mockImplementationOnce(async (opts) => {
      await new Promise<void>((r) => {
        release = r;
      });
      return original(opts);
    });
    const first = peer.call("chat.send", { botId, text: "One" });
    await vi.waitFor(() => expect(release).toBeDefined());
    await expect(peer.call("chat.send", { botId, text: "Two" })).rejects.toMatchObject({
      code: -32011,
    });
    release();
    await first;
    await waitPrompt();
    const queued = await peer.call("chat.send", { botId, text: "Three" });
    expect(await history()).toHaveLength(4);
    await peer.call("chat.abort", { runId: queued.runId });
  });

  it("broadcasts settings with increasing seq and supports events.resume", async () => {
    const seen: number[] = [];
    peer.on("settings.changed", (_, meta) => seen.push(meta.seq));
    const value = await peer.call("settings.set", { language: "zh", theme: "dark" });
    expect(value).toMatchObject({ language: "zh", theme: "dark" });
    await peer.call("providers.setApiKey", { providerId: "openai", apiKey: testKey });
    await peer.call("settings.set", { theme: "light" });
    const replay = await peer.call("events.resume", { afterSeq: 0 });
    // Startup's video-catalog refresh may add one providers.changed at any point, so check the
    // sequence and the settings events rather than a fixed count.
    expect(replay.map((e) => e.params.seq)).toEqual(replay.map((_, index) => index + 1));
    const settings = replay.filter((e) => e.method === "settings.changed");
    expect(seen).toEqual(settings.map((e) => e.params.seq));
    expect(seen).toHaveLength(2);
    expect((await peer.call("events.resume", { afterSeq: 3 })).slice(0, replay.length - 3)).toEqual(
      replay.slice(3),
    );
    const last = replay.at(-1)?.params.seq ?? 0;
    await peer.call("chat.send", { botId, text: "No model" }).catch(() => {});
    expect(
      (await peer.call("events.resume", { afterSeq: last })).some((e) => e.method === "chat.error"),
    ).toBe(true);
  });

  it("rejects ! keys on the wire and never returns keys; env detection only reads names", async () => {
    await expect(
      peer.call("providers.setApiKey", { providerId: "openai", apiKey: "!command" }),
    ).rejects.toMatchObject({ code: -32602 });
    await configure();
    const catalog = await peer.call("providers.list", undefined);
    expect(read).not.toHaveBeenCalled();
    expect(detect).toHaveBeenCalledOnce();
    expect(catalog.find((p) => p.id === "openai")).toMatchObject({
      configured: true,
      keyHint: "ABCD",
      envVarName: "OPENAI_API_KEY",
      envDetected: true,
    });
    expect(
      catalog.filter((p) => p.id === "anthropic").map((p) => [p.auth, p.available, p.configured]),
    ).toEqual([["apiKey", true, false]]);
    expect(
      catalog.every(
        (p) =>
          p.available ===
          (p.auth !== "oauth" ||
            ["github-copilot", "openai-chatgpt", "chatgpt-codex"].includes(p.id)),
      ),
    ).toBe(true);
    expect(JSON.stringify(catalog)).not.toContain(testKey);
    await peer.call("providers.importFromEnv", { providerId: "openai" });
    expect(read).toHaveBeenCalledExactlyOnceWith("OPENAI_API_KEY");
    expect(await deps.getApiKey("openai")).toBe(testKey);
    await peer.call("providers.remove", { providerId: "openai" });
    expect(await deps.getApiKey("openai")).toBeUndefined();
  });

  it("encrypts all custom headers and keys, restores config in memory and forbids builtin replacement", async () => {
    const header = "secret-proxy-header-XYZ";
    await peer.call("customProviders.upsert", {
      id: "proxy",
      name: "Proxy",
      api: "openai-completions",
      baseUrl: "http://localhost:9000/v1",
      models: [{ id: "local" }],
      apiKey: testKey,
      headers: { Authorization: `Bearer ${testKey}`, "X-Company-Key": header },
    });
    expect(await deps.getApiKey("proxy")).toBe(testKey);
    expect(deps.customProviders()[0]?.headers).toEqual({
      Authorization: `Bearer ${testKey}`,
      "X-Company-Key": header,
    });
    const db = new DatabaseSync(join(dir, "pibot.db"));
    const stored = db.prepare("SELECT config FROM providers WHERE id = 'proxy'").get();
    expect(String(stored?.config)).not.toContain(testKey);
    expect(String(stored?.config)).not.toContain(header);
    expect(String(stored?.config)).not.toContain("headers");
    expect(
      db.prepare("SELECT name FROM secrets WHERE scope = 'provider:proxy'").all(),
    ).toHaveLength(2);
    db.close();
    expect(JSON.stringify(await peer.call("providers.list", undefined))).not.toContain(header);
    await expect(
      peer.call("customProviders.upsert", {
        id: "openai",
        name: "Bad",
        api: "openai-completions",
        baseUrl: "http://localhost",
        models: [{ id: "x" }],
      }),
    ).rejects.toMatchObject({ code: -32602 });
    await peer.call("providers.remove", { providerId: "proxy" });
    expect(deps.customProviders()).toEqual([]);
  });

  it("detects Ollama with fake fetch and registers only upon selection", async () => {
    const fetch = vi.fn(
      async () => new Response(JSON.stringify({ models: [{ name: "qwen3:0.6b" }] })),
    );
    vi.stubGlobal("fetch", fetch);
    const detected = await peer.call("local.detectOllama", undefined);
    expect(detected).toEqual({
      running: true,
      baseUrl: "http://127.0.0.1:11434/v1",
      models: [{ id: "qwen3:0.6b" }],
    });
    expect(fetch).toHaveBeenCalledWith(
      "http://127.0.0.1:11434/api/tags",
      expect.objectContaining({ signal: expect.any(AbortSignal), redirect: "error" }),
    );
    expect(deps.customProviders()).toEqual([]);
    await peer.call("customProviders.upsert", {
      id: "ollama",
      name: "Ollama",
      baseUrl: detected.baseUrl,
      api: "openai-completions",
      models: detected.models,
    });
    expect(deps.customProviders()[0]).toMatchObject({
      id: "ollama",
      baseUrl: detected.baseUrl,
      api: "openai-completions",
      compat: { supportsDeveloperRole: false },
    });
  });

  it("stops Ollama detection at 1.5 seconds, including a nonresponsive fake fetch", async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise(() => {})),
    );
    const pending = peer.call("local.detectOllama", undefined);
    await vi.advanceTimersByTimeAsync(1500);
    await expect(pending).resolves.toMatchObject({ running: false, models: [] });
  });

  it("masks a stored key split over streaming deltas and all returned history", async () => {
    await configure();
    const values: string[] = [];
    peer.on("chat.delta", ({ text }) => values.push(text));
    await peer.call("chat.send", { botId, text: "Hi" });
    await waitPrompt();
    delta?.({ type: "delta", text: testKey.slice(0, 9) });
    delta?.({ type: "delta", text: testKey.slice(9) });
    finish?.({ stopReason: "stop" });
    await vi.waitFor(async () => expect((await history())[1]?.status).toBe("done"));
    expect(values.join("")).not.toContain(testKey);
    expect(JSON.stringify(await history())).not.toContain(testKey);
  });

  it.each(["xhigh", "max"] as const)(
    "restores the Bot's %s preference after switching models",
    async (preference) => {
      vi.mocked(runtime.listModels).mockResolvedValue([
        {
          ...model,
          id: "extended",
          reasoning: true,
          thinkingLevels: ["low", "high", "xhigh", "max"],
        },
        { ...model, id: "limited", reasoning: true, thinkingLevels: ["medium", "high"] },
        { ...model, id: "legacy", reasoning: true },
        model,
      ]);
      const select = (modelId: string) =>
        peer.call("bots.update", { botId, modelProvider: model.provider, modelId });
      await select("extended");
      await peer.call("bots.update", { botId, thinkingLevel: preference });
      for (const [id, level] of [
        ["limited", "high"],
        ["legacy", "high"],
        [model.id, "off"],
        ["extended", preference],
      ] as const) {
        expect(await select(id)).toMatchObject({
          thinkingLevel: level,
          thinkingPreference: preference,
        });
      }
    },
  );

  it("routes the remaining methods and never calls real fetch", async () => {
    expect(await peer.call("app.getInfo", undefined)).toEqual({
      version: "0.0.0",
      platform: "darwin",
      dataDir: dir,
      piVersion: PI_VERSION,
    });
    expect(await peer.call("settings.get", undefined)).toMatchObject({
      language: "system",
      onboardingCompleted: false,
    });
    expect(await peer.call("models.list", {})).toEqual([model]);
    expect(await peer.call("providers.test", { providerId: "openai" })).toEqual({
      ok: true,
      modelCount: 1,
    });
    const config = {
      baseUrl: "http://localhost:9000/v1",
      api: "openai-completions" as const,
      apiKey: testKey,
    };
    expect(await peer.call("customProviders.fetchModels", config)).toEqual({
      models: [{ id: "found" }],
    });
    expect(runtime.fetchCustomModels).toHaveBeenCalledWith(config);
    expect(guardedFetch).not.toHaveBeenCalled();
  });

  it("refuses unavailable encryption and preserves the prior custom provider if encryption fails", async () => {
    const input = {
      id: "proxy",
      name: "Proxy",
      baseUrl: "http://localhost:9000/v1",
      api: "openai-completions" as const,
      apiKey: testKey,
      models: [{ id: "first" }],
    };
    await peer.call("customProviders.upsert", input);
    host.secrets.encrypt = async () => {
      throw new Error(`cipher failed ${testKey}`);
    };
    await expect(
      peer.call("customProviders.upsert", {
        ...input,
        name: "Replacement",
        models: [{ id: "second" }],
      }),
    ).rejects.toMatchObject({ message: "internal" });
    expect(deps.customProviders()[0]?.name).toBe("Proxy");
    expect(await deps.getApiKey("proxy")).toBe(testKey);
    host.secrets.isAvailable = async () => false;
    await expect(
      peer.call("providers.setApiKey", { providerId: "openai", apiKey: testKey }),
    ).rejects.toMatchObject({ code: -32012, message: "secrets_unavailable" });
    const db = new DatabaseSync(join(dir, "pibot.db"));
    expect(
      db.prepare("SELECT id FROM secrets WHERE scope = 'provider:openai'").get(),
    ).toBeUndefined();
    db.close();
  });

  it("persists settings, keys, custom headers and chat across brain restart", async () => {
    await configure();
    await peer.call("settings.set", { language: "zh" });
    await peer.call("customProviders.upsert", {
      id: "proxy",
      name: "Proxy",
      baseUrl: "http://localhost:9000/v1",
      api: "openai-completions",
      models: [{ id: "local" }],
      headers: { Authorization: "Bearer company-private-value" },
    });
    await peer.call("chat.send", { botId, text: "Hi" });
    await waitPrompt();
    expect(opened[0]?.systemPrompt).toContain("命令: 询问");
    delta?.({ type: "delta", text: "saved partial" });
    await brain.stop();
    peer.dispose();
    const pair = ports();
    brain = await startBrain({
      orchestration: createOrchestrationFactory(),
      capabilities: [
        providersCapability(),
        memoryCapability(),
        credentialsCapability(),
        workspacesCapability(),
      ],
      port: pair.server,
      dataDir: dir,
      host,
      version: "0.0.0",
      platform: "darwin",
      composition: testComposition,
    });
    peer = createPeer(pair.client, { methods: TestMethods, events: TestEvents });
    expect((await peer.call("bots.list", undefined))[0]?.id).toBe(botId);
    expect(await peer.call("settings.get", undefined)).toMatchObject({ language: "zh" });
    expect(await deps.getApiKey("openai")).toBe(testKey);
    await peer.call("providers.test", { providerId: "proxy" });
    expect(deps.customProviders()[0]?.headers).toEqual({
      Authorization: "Bearer company-private-value",
    });
    expect((await history())[1]).toMatchObject({ status: "aborted", content: "saved partial" });
    expect(JSON.stringify(await peer.call("providers.list", undefined))).not.toContain(
      "company-private-value",
    );
  });

  it("abort during session opening prevents prompting and retains both inserted messages", async () => {
    await configure();
    let release!: () => void;
    const original = runtime.openSession;
    vi.mocked(runtime.openSession).mockImplementationOnce(async (opts) => {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      return original(opts);
    });
    const run = await peer.call("chat.send", { botId, text: "Hi" });
    for (let turn = 0; turn < 200 && !release; turn++) await waitForIO(5);
    const stopped = peer.call("chat.abort", { runId: run.runId });
    for (let turn = 0; turn < 10; turn++) await Promise.resolve();
    release();
    await stopped;
    expect(prompt).not.toHaveBeenCalled();
    expect((await history())[1]).toMatchObject({ status: "aborted", content: "" });
  });
});
