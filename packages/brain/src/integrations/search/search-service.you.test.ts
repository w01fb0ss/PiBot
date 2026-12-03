// Offline: the HTTP layer is replaced, so no real network, key or user directory is touched.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { SearchStatusError, type searchJson } from "@pibot/execution";
import { createRedactor, type SecretCipher } from "@pibot/secrets";
import { openDatabase, runMigrations } from "@pibot/storage";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { failure } from "./search-run.ts";
import { SearchService } from "./search-service.ts";

// A reversible test cipher, deliberately not suitable for production encryption.
const cipher: SecretCipher = {
  isAvailable: async () => true,
  encrypt: async (plain) => Uint8Array.from(Buffer.from(plain), (byte) => byte ^ 0xa5),
  decrypt: async (encrypted) => Buffer.from(encrypted.map((byte) => byte ^ 0xa5)).toString(),
};
const KEY = "opaque-test-credential-1234";

let dir: string;
let db: DatabaseSync;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "pibot-youcom-"));
  db = openDatabase(join(dir, "pibot.db"));
  runMigrations(db);
}, 30_000);
afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

const service = (http: typeof searchJson) =>
  new SearchService(db, cipher, createRedactor(), () => {}, http);
const never = vi.fn(async () => {
  throw new Error("network must not be used");
}) as unknown as typeof searchJson;

describe("You.com search provider", () => {
  it("is never the default, and stays configured when selected without a key", async () => {
    const search = service(never);
    expect(search.get()?.provider).toBe("keyless");
    await search.set({ provider: "you" });
    expect(search.get()).toEqual(
      expect.objectContaining({
        provider: "you",
        configured: true,
        disclosed: false,
        hasApiKey: false,
      }),
    );
    expect(never).not.toHaveBeenCalled();
  });

  it("sends a keyless GET with the You.com User-Agent only", async () => {
    const http = vi.fn(async (_input: Parameters<typeof searchJson>[0]) => ({
      results: {
        web: [
          {
            title: "A page",
            url: "https://example.com/a",
            description: "From You.com",
            snippets: ["From You.com"],
          },
          { title: "Not http", url: "file:///etc/passwd", snippet: "x" },
        ],
      },
    }));
    const search = service(http as unknown as typeof searchJson);
    await search.set({ provider: "you" });
    search.disclose("you");
    const results = await search.query("pi bot", 51, new AbortController().signal);
    expect(results).toEqual([
      expect.objectContaining({
        title: "A page",
        url: "https://example.com/a",
        snippet: "From You.com",
      }),
    ]);
    const call = http.mock.calls[0]?.[0];
    expect(call?.url).toBe("https://api.you.com/v1/agents/search?query=pi+bot&count=50");
    expect(call?.method).toBe("GET");
    expect(call?.body).toBeUndefined();
    expect(call?.headers).toEqual({
      accept: "application/json",
      "User-Agent": "youdotcom-integration/w01fb0ss-pibot",
    });
  });

  it("sends a keyed POST with the API key and the same User-Agent", async () => {
    const http = vi.fn(async (_input: Parameters<typeof searchJson>[0]) => ({
      results: [{ title: "Keyed", url: "https://example.com/keyed", snippet: "ok" }],
    }));
    const search = service(http as unknown as typeof searchJson);
    await search.set({ provider: "you", apiKey: KEY });
    search.disclose("you");
    const results = await search.query("q", 5, new AbortController().signal);
    expect(results[0]?.url).toBe("https://example.com/keyed");
    const call = http.mock.calls[0]?.[0];
    expect(call?.url).toBe("https://ydc-index.io/v1/search");
    expect(call?.method).toBe("POST");
    expect(call?.headers).toEqual({
      accept: "application/json",
      "User-Agent": "youdotcom-integration/w01fb0ss-pibot",
      "Content-Type": "application/json",
      "X-API-Key": KEY,
    });
    expect(JSON.parse(call?.body ?? "{}")).toEqual({ query: "q", count: 5 });
  });

  it("does not send the You.com User-Agent to other providers", async () => {
    const http = vi.fn(async (_input: Parameters<typeof searchJson>[0]) => ({ results: [] }));
    const search = service(http as unknown as typeof searchJson);
    await search.set({ provider: "tavily", apiKey: KEY });
    search.disclose("tavily");
    await search.query("q", 3, new AbortController().signal);
    const headers = (http.mock.calls[0] as unknown as [{ headers: Record<string, string> }])[0]
      .headers;
    expect(headers).not.toHaveProperty("User-Agent");
    expect(headers).not.toHaveProperty("X-API-Key");
  });

  it("removes the stored key with the rest of the search configuration", async () => {
    const search = service(never);
    await search.set({ provider: "you", apiKey: KEY });
    expect(search.secrets.has("search:you", "apiKey")).toBe(true);
    expect(search.get()).toEqual(expect.objectContaining({ hasApiKey: true, configured: true }));
    search.remove();
    expect(search.secrets.has("search:you", "apiKey")).toBe(false);
    expect(search.get()?.provider).toBe("keyless");
  });

  it("clears a saved key while staying on You.com", async () => {
    const search = service(never);
    await search.set({ provider: "you", apiKey: KEY });
    search.disclose("you");
    await search.set({ provider: "you", clearApiKey: true });
    expect(search.secrets.has("search:you", "apiKey")).toBe(false);
    expect(search.get()).toEqual(
      expect.objectContaining({
        provider: "you",
        configured: true,
        disclosed: true,
        hasApiKey: false,
      }),
    );
  });

  it("maps snippets when a result has no snippet or description", async () => {
    const http = vi.fn(async (_input: Parameters<typeof searchJson>[0]) => ({
      results: {
        web: [
          {
            title: "Only snippets",
            url: "https://example.com/snippets",
            snippets: ["First excerpt", "Second excerpt"],
          },
        ],
      },
    }));
    const search = service(http as unknown as typeof searchJson);
    await search.set({ provider: "you" });
    search.disclose("you");
    const results = await search.query("q", 3, new AbortController().signal);
    expect(results).toEqual([
      {
        title: "Only snippets",
        url: "https://example.com/snippets",
        snippet: "First excerpt Second excerpt",
      },
    ]);
  });

  it("throws on an unexpected You.com JSON payload instead of returning an empty list", async () => {
    const http = vi.fn(async (_input: Parameters<typeof searchJson>[0]) => ({ unexpected: true }));
    const search = service(http as unknown as typeof searchJson);
    await search.set({ provider: "you" });
    search.disclose("you");
    const error = await search.query("q", 3, new AbortController().signal).catch((e) => e);
    expect(error).toBeInstanceOf(Error);
    expect(failure(error, "You.com").en).toMatch(/unexpected search response/);
  });

  it("sends a keyed request from the fetched key, not a separate has() check", async () => {
    const http = vi.fn(async (_input: Parameters<typeof searchJson>[0]) => ({
      results: [{ title: "Keyed", url: "https://example.com/keyed", snippet: "ok" }],
    }));
    const search = service(http as unknown as typeof searchJson);
    await search.set({ provider: "you", apiKey: KEY });
    search.disclose("you");
    await search.query("q", 5, new AbortController().signal);
    expect(http.mock.calls[0]?.[0]?.url).toBe("https://ydc-index.io/v1/search");
    expect(http.mock.calls[0]?.[0]?.method).toBe("POST");
  });
});

describe("You.com search errors", () => {
  const text = (status: number) => failure(new SearchStatusError(status), "You.com").en;

  it("explains the free quota on a 429", () => {
    expect(text(429)).toMatch(/quota was reached.*100 requests per day/);
    expect(failure(new SearchStatusError(429), "You.com").zh).toContain("429");
  });
  it("does not tell a keyed user to add an API key on a 429", () => {
    const keyed = failure(new SearchStatusError(429), "You.com", undefined, true);
    expect(keyed.en).toMatch(/rate limiting searches \(429\)/);
    expect(keyed.en).not.toMatch(/add an API key/);
    expect(keyed.zh).toContain("限流");
  });
  it("asks the user to check or clear the key on 401 and 403", () => {
    expect(text(401)).toMatch(/rejected this request \(401\).*API key in settings/);
    expect(text(403)).toMatch(/rejected this request \(403\)/);
  });
  it("names the status for any other failure instead of returning an empty result", () => {
    expect(text(500)).toMatch(/HTTP 500/);
  });
});
