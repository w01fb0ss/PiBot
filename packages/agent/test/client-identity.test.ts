import fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  Api,
  Model,
  Provider,
  SimpleStreamOptions,
  StreamOptions,
} from "@earendil-works/pi-ai";
import { createAssistantMessageEventStream, normalizeContext } from "@earendil-works/pi-ai";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { createAgentRuntime } from "../src/index.ts";
import { identifyProvider } from "../src/models/client-identity.ts";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function makeModel(overrides: Partial<Model<Api>> = {}): Model<Api> {
  return {
    id: "test-model",
    name: "Test Model",
    api: "openai-completions",
    provider: "opencode-go",
    baseUrl: "https://opencode.ai/zen/go/v1",
    reasoning: false,
    input: ["text"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 128_000,
    maxTokens: 8_192,
    ...overrides,
  };
}

function stubProvider() {
  let lastStreamOptions: StreamOptions | undefined;
  let lastSimpleOptions: SimpleStreamOptions | undefined;
  const base: Provider = {
    id: "opencode-go",
    name: "OpenCode Go",
    auth: {},
    getModels: () => [],
    getAllModels: () => [],
    stream(_model, _context, options) {
      lastStreamOptions = options;
      return createAssistantMessageEventStream();
    },
    streamSimple(_model, _context, options) {
      lastSimpleOptions = options;
      return createAssistantMessageEventStream();
    },
  };
  return {
    wrapped: identifyProvider(base),
    lastStreamOptions: () => lastStreamOptions,
    lastSimpleOptions: () => lastSimpleOptions,
  };
}

const emptyContext = normalizeContext({ messages: [] });

describe("identifyProvider OpenCode session header", () => {
  it.each([
    { label: "builtin opencode-go", model: makeModel({ provider: "opencode-go" }) },
    {
      label: "builtin opencode",
      model: makeModel({ provider: "opencode", baseUrl: "https://opencode.ai/zen/v1" }),
    },
    {
      label: "custom opencode.ai host",
      model: makeModel({
        provider: "custom-oc",
        baseUrl: "https://OpenCode.AI/inference/go/openai/v1",
      }),
    },
  ])(
    "injects an ephemeral x-opencode-session header on off-session requests ($label)",
    ({ model }) => {
      const { wrapped, lastStreamOptions, lastSimpleOptions } = stubProvider();

      wrapped.stream(model, emptyContext, { headers: { "x-custom": "1" } });
      const streamOpts = lastStreamOptions();
      expect(streamOpts?.sessionId).toBeUndefined();
      expect(streamOpts?.headers?.["x-custom"]).toBe("1");
      expect(streamOpts?.headers?.["x-opencode-session"]).toMatch(UUID_RE);

      wrapped.streamSimple(model, emptyContext, { sessionId: "   " });
      const simpleOpts = lastSimpleOptions();
      expect(simpleOpts?.sessionId).toBe("   ");
      expect(simpleOpts?.headers?.["x-opencode-session"]).toMatch(UUID_RE);
      expect(simpleOpts?.headers?.["x-opencode-session"]).not.toBe(
        streamOpts?.headers?.["x-opencode-session"],
      );
    },
  );

  it("leaves headers alone when sessionId, explicit header, null override, or model header is set", () => {
    const { wrapped, lastSimpleOptions } = stubProvider();
    const model = makeModel();

    wrapped.streamSimple(model, emptyContext, { sessionId: "chat-session-1" });
    expect(lastSimpleOptions()?.headers).toBeUndefined();

    wrapped.streamSimple(model, emptyContext, { headers: { "X-OpenCode-Session": "caller-id" } });
    expect(lastSimpleOptions()?.headers).toEqual({ "X-OpenCode-Session": "caller-id" });

    wrapped.streamSimple(model, emptyContext, { headers: { "x-opencode-session": null } });
    expect(lastSimpleOptions()?.headers).toEqual({ "x-opencode-session": null });

    wrapped.streamSimple(
      makeModel({ headers: { "X-OpenCode-Session": "model-id" } }),
      emptyContext,
      {},
    );
    expect(lastSimpleOptions()?.headers).toBeUndefined();
  });

  it.each([
    makeModel({ provider: "openai", baseUrl: "https://api.openai.com/v1" }),
    makeModel({
      provider: "anthropic",
      api: "anthropic-messages",
      baseUrl: "https://api.anthropic.com",
    }),
    makeModel({ provider: "custom", baseUrl: "https://evil-opencode.ai/v1" }),
  ])("does not add x-opencode-session for non-OpenCode provider $provider", (model) => {
    const { wrapped, lastStreamOptions, lastSimpleOptions } = stubProvider();

    wrapped.stream(model, emptyContext, {});
    expect(lastStreamOptions()?.headers).toBeUndefined();

    wrapped.streamSimple(model, emptyContext, {});
    expect(lastSimpleOptions()?.headers).toBeUndefined();
  });
});

describe("testProvider sends x-opencode-session for opencode-go", () => {
  const dataDir = fs.mkdtempSync(join(tmpdir(), "pibot-opencode-test-"));

  afterEach(() => vi.unstubAllGlobals());
  afterAll(() => fs.rmSync(dataDir, { recursive: true, force: true }));

  it("passes live provider probe when OpenCode Go requires x-opencode-session", async () => {
    const seenSessionHeaders: Array<string | null> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const headers = new Headers(
          init?.headers ?? (input instanceof Request ? input.headers : undefined),
        );
        const sessionHeader = headers.get("x-opencode-session");
        seenSessionHeaders.push(sessionHeader);
        if (!sessionHeader) {
          return new Response(
            JSON.stringify({
              type: "error",
              error: { type: "MissingSessionID", message: "Missing x-opencode-session header" },
            }),
            { status: 400, headers: { "content-type": "application/json" } },
          );
        }
        const url =
          typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        if (url.includes("/messages")) {
          const sse = [
            'event: message_start\ndata: {"type":"message_start","message":{"id":"msg_1","type":"message","role":"assistant","content":[],"model":"test","stop_reason":null,"stop_sequence":null,"usage":{"input_tokens":1,"output_tokens":1}}}\n\n',
            'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}\n\n',
            'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Hi"}}\n\n',
            'event: content_block_stop\ndata: {"type":"content_block_stop","index":0}\n\n',
            'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn","stop_sequence":null},"usage":{"output_tokens":1}}\n\n',
            'event: message_stop\ndata: {"type":"message_stop"}\n\n',
          ].join("");
          return new Response(sse, {
            status: 200,
            headers: { "content-type": "text/event-stream" },
          });
        }
        const sse = [
          'data: {"id":"chatcmpl_1","object":"chat.completion.chunk","created":1,"model":"test","choices":[{"index":0,"delta":{"role":"assistant","content":"Hi"},"finish_reason":null}]}\n\n',
          'data: {"id":"chatcmpl_1","object":"chat.completion.chunk","created":1,"model":"test","choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}\n\n',
          "data: [DONE]\n\n",
        ].join("");
        return new Response(sse, { status: 200, headers: { "content-type": "text/event-stream" } });
      }),
    );

    const runtime = createAgentRuntime({
      dataDir,
      hasApiKey: (id) => id === "opencode-go",
      getApiKey: async (id) => (id === "opencode-go" ? "test-opencode-key" : undefined),
      customProviders: () => [],
    });

    const result = await runtime.testProvider("opencode-go");
    expect(result).toMatchObject({ ok: true });
    expect(seenSessionHeaders).toHaveLength(1);
    expect(seenSessionHeaders[0]).toMatch(UUID_RE);
  });
});
