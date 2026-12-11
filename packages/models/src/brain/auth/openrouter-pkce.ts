import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { registerSecretText } from "@pibot/brain/kit";
import { type LoginStep, LoginStepSchema, RpcError } from "@pibot/models-contract/full";
import type { Redactor } from "@pibot/secrets";
import { z } from "zod";

export const OPENROUTER_PROVIDER = "openrouter" as const;

const OPENROUTER_AUTH_URL = "https://openrouter.ai/auth";
const OPENROUTER_KEYS_URL = "https://openrouter.ai/api/v1/auth/keys";
const CALLBACK_PATH = "/openrouter/callback";
const FLOW_TIMEOUT_MS = 300_000;
const EXCHANGE_TIMEOUT_MS = 20_000;

const KeyExchangeResponseSchema = z.object({
  key: z.string().trim().min(1).max(2048),
});

export interface InteractiveLoginFlow {
  readonly signal: AbortSignal;
  readonly cancelled: boolean;
  readonly step: LoginStep | null;
  input(promptId: string, value: string): void;
  cancel(): void;
  dispose(): void;
}

function createCodeChallenge(verifier: string): string {
  return createHash("sha256").update(verifier).digest("base64url");
}

function sameToken(expected: string, actual: string): boolean {
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(actual, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Text of the page the browser shows after OpenRouter redirects back, in the app's language. */
export interface OpenRouterPageText {
  readonly lang: "zh" | "en";
  readonly connectedTitle: string;
  readonly connectedBody: string;
  readonly failedTitle: string;
  readonly cancelled: string;
  readonly invalid: string;
}

function callbackHtml(lang: string, title: string, body: string): string {
  return `<!doctype html>
<html lang="${lang === "zh" ? "zh-CN" : "en"}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${title}</title>
  <style>
    :root { color-scheme: light dark; }
    body {
      margin: 0;
      min-height: 100vh;
      display: grid;
      place-items: center;
      padding: 24px;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: Canvas;
      color: CanvasText;
    }
    main {
      max-width: 440px;
      padding: 24px 28px;
      border-radius: 16px;
      border: 1px solid color-mix(in srgb, CanvasText 14%, transparent);
      line-height: 1.6;
    }
    h1 { margin: 0 0 10px; font-size: 18px; font-weight: 650; }
    p { margin: 0; font-size: 14px; opacity: 0.85; }
  </style>
</head>
<body>
  <main>
    <h1>${title}</h1>
    <p>${body}</p>
  </main>
</body>
</html>`;
}

function sendHtml(res: ServerResponse, status: number, lang: string, title: string, body: string) {
  res.writeHead(status, {
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(callbackHtml(lang, title, body));
}

function closeServer(server: Server): Promise<void> {
  return new Promise((resolve) => {
    try {
      server.closeAllConnections?.();
      server.close(() => resolve());
    } catch {
      // Server may never have finished listening when cancelled early.
      resolve();
    }
  });
}

function listenOn(server: Server, host: string, port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const onError = (error: Error) => {
      server.off("listening", onListening);
      reject(error);
    };
    const onListening = () => {
      server.off("error", onError);
      const addr = server.address() as AddressInfo | null;
      if (!addr || typeof addr.port !== "number") {
        reject(new Error("loopback_bind_failed"));
        return;
      }
      resolve(addr.port);
    };
    server.once("error", onError);
    server.once("listening", onListening);
    server.listen(port, host);
  });
}

const ENGLISH_PAGE: OpenRouterPageText = {
  lang: "en",
  connectedTitle: "Connected to OpenRouter",
  connectedBody: "Your API key is saved encrypted in Pi Bot. You can close this tab.",
  failedTitle: "Authorization not completed",
  cancelled: "You cancelled the authorization in OpenRouter. You can close this tab.",
  invalid: "Pi Bot could not confirm this authorization. Go back to Pi Bot and connect again.",
};

export type OpenRouterPkceErrorCode = "cancelled" | "timeout" | "network" | "auth_failed";

export class OpenRouterPkceError extends Error {
  constructor(readonly code: OpenRouterPkceErrorCode) {
    super(code);
    this.name = "OpenRouterPkceError";
  }
}

/**
 * Interactive OpenRouter OAuth PKCE flow:
 * 1. Binds an ephemeral loopback callback server (`http://localhost:<port>/openrouter/callback`)
 *    on 127.0.0.1 (and best-effort ::1 on the same port so browser localhost resolution works
 *    consistently across macOS, Windows, and Linux).
 * 2. Opens `https://openrouter.ai/auth` with mandatory S256 PKCE + CSRF `state` + `key_label=Pi Bot`.
 * 3. Accepts either the browser loopback redirect or a manual paste fallback, then exchanges the
 *    one-time code + `code_verifier` at `https://openrouter.ai/api/v1/auth/keys` for a user-owned
 *    OpenRouter API key.
 */
export class OpenRouterPkceFlow implements InteractiveLoginFlow {
  readonly controller = new AbortController();
  readonly signal: AbortSignal;
  cancelled = false;
  step: LoginStep | null = null;
  private readonly codeVerifier: string;
  private readonly codeChallenge: string;
  private readonly state: string;
  private readonly servers: Server[] = [];
  private port?: number;
  private claimed = false;
  private pending?: {
    resolve(code: string): void;
    reject(error: unknown): void;
    cleanup(): void;
  };

  constructor(
    parent: AbortSignal,
    private readonly redactor: Redactor,
    private readonly emit: (step: LoginStep) => void,
    private readonly open: (url: string, signal: AbortSignal) => Promise<void>,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly text: () => OpenRouterPageText = () => ENGLISH_PAGE,
  ) {
    this.signal = AbortSignal.any([
      parent,
      this.controller.signal,
      AbortSignal.timeout(FLOW_TIMEOUT_MS),
    ]);
    this.codeVerifier = randomBytes(32).toString("base64url");
    this.codeChallenge = createCodeChallenge(this.codeVerifier);
    this.state = randomBytes(24).toString("base64url");
    this.redactor.add(this.codeVerifier);
  }

  private publish(step: Omit<LoginStep, "providerId" | "promptId">) {
    this.step = LoginStepSchema.parse({
      providerId: OPENROUTER_PROVIDER,
      promptId: randomUUID(),
      ...step,
    });
    this.emit(this.step);
  }

  private handleRequest = (req: IncomingMessage, res: ServerResponse) => {
    const rawUrl = req.url ?? "/";
    let parsed: URL;
    try {
      parsed = new URL(rawUrl, `http://localhost:${this.port ?? 0}`);
    } catch {
      const page = this.text();
      sendHtml(res, 400, page.lang, page.failedTitle, page.invalid);
      return;
    }
    if (req.method !== "GET" || parsed.pathname !== CALLBACK_PATH) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Not found");
      return;
    }
    const page = this.text();
    const errParam = parsed.searchParams.get("error");
    if (errParam) {
      sendHtml(res, 200, page.lang, page.failedTitle, page.cancelled);
      this.rejectCode(new OpenRouterPkceError("cancelled"));
      return;
    }
    const code = parsed.searchParams.get("code")?.trim() ?? "";
    const returnedState = parsed.searchParams.get("state") ?? "";
    if (!code || !returnedState || !sameToken(this.state, returnedState)) {
      sendHtml(res, 400, page.lang, page.failedTitle, page.invalid);
      return;
    }
    if (this.claimed) {
      sendHtml(res, 200, page.lang, page.connectedTitle, page.connectedBody);
      return;
    }
    this.redactor.add(code);
    sendHtml(res, 200, page.lang, page.connectedTitle, page.connectedBody);
    this.resolveCode(code);
  };

  private resolveCode(code: string) {
    if (this.claimed || !this.pending) return;
    this.claimed = true;
    const pending = this.pending;
    pending.cleanup();
    this.pending = undefined;
    this.step = null;
    pending.resolve(code);
  }

  private rejectCode(error: unknown) {
    if (this.claimed || !this.pending) return;
    this.claimed = true;
    const pending = this.pending;
    pending.cleanup();
    this.pending = undefined;
    this.step = null;
    pending.reject(error);
  }

  input(promptId: string, value: string) {
    this.signal.throwIfAborted();
    if (!this.pending || this.step?.promptId !== promptId) {
      throw new RpcError(-32602, "stale_login_prompt");
    }
    const trimmed = value.trim();
    if (!trimmed) throw new RpcError(-32602, "invalid_oauth_state");
    registerSecretText(trimmed, this.redactor);

    // Accept either the full loopback callback URL or a direct authorization code.
    let code = "";
    if (/^https?:\/\//i.test(trimmed)) {
      let url: URL;
      try {
        url = new URL(trimmed);
      } catch {
        throw new RpcError(-32602, "invalid_oauth_state");
      }
      const validHost =
        url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]";
      const returnedState = url.searchParams.get("state") ?? "";
      if (
        url.protocol !== "http:" ||
        !validHost ||
        (this.port !== undefined && Number(url.port) !== this.port) ||
        url.pathname !== CALLBACK_PATH ||
        url.username ||
        url.password ||
        url.searchParams.has("error") ||
        !sameToken(this.state, returnedState)
      ) {
        throw new RpcError(-32602, "invalid_oauth_state");
      }
      code = url.searchParams.get("code")?.trim() ?? "";
    } else if (!/\s/.test(trimmed) && trimmed.length >= 8 && trimmed.length <= 512) {
      code = trimmed;
    }

    if (!code || this.claimed) throw new RpcError(-32602, "invalid_oauth_state");
    this.redactor.add(code);
    this.resolveCode(code);
  }

  async run(): Promise<string> {
    try {
      const ipv4 = createServer(this.handleRequest);
      this.servers.push(ipv4);
      const port = await listenOn(ipv4, "127.0.0.1", 0);
      this.port = port;

      // Best-effort IPv6 loopback listener on the same port in case the browser resolves
      // `localhost` to `::1` first (common on macOS and Windows).
      const ipv6 = createServer(this.handleRequest);
      try {
        await listenOn(ipv6, "::1", port);
        this.servers.push(ipv6);
      } catch {
        // IPv6 loopback may be disabled or unavailable on the same port; IPv4 stays active.
        await closeServer(ipv6);
      }

      const callbackUrl = `http://localhost:${port}${CALLBACK_PATH}`;
      const authUrl = new URL(OPENROUTER_AUTH_URL);
      authUrl.searchParams.set("callback_url", callbackUrl);
      authUrl.searchParams.set("code_challenge", this.codeChallenge);
      authUrl.searchParams.set("code_challenge_method", "S256");
      authUrl.searchParams.set("key_label", "Pi Bot");
      authUrl.searchParams.set("state", this.state);
      this.redactor.add(authUrl.href);

      const codePromise = new Promise<string>((resolve, reject) => {
        const abort = () => {
          this.rejectCode(new OpenRouterPkceError(this.cancelled ? "cancelled" : "timeout"));
        };
        const cleanup = () => this.signal.removeEventListener("abort", abort);
        this.pending = { resolve, reject, cleanup };
        this.signal.addEventListener("abort", abort, { once: true });
        if (this.signal.aborted) abort();
      });
      // Prevent an unhandledRejection if abort/cancel fires while `this.open()` is still pending.
      codePromise.catch(() => undefined);

      this.publish({ kind: "manual_code" });
      await this.open(authUrl.href, this.signal);
      const code = await codePromise;
      return await this.exchange(code);
    } finally {
      this.pending?.cleanup();
      this.pending = undefined;
      await this.closeServers();
    }
  }

  private async exchange(code: string): Promise<string> {
    const signal = AbortSignal.any([this.signal, AbortSignal.timeout(EXCHANGE_TIMEOUT_MS)]);
    let response: Response;
    try {
      response = await this.fetchImpl(OPENROUTER_KEYS_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          code,
          code_verifier: this.codeVerifier,
          code_challenge_method: "S256",
        }),
        redirect: "error",
        signal,
      });
    } catch {
      if (this.signal.aborted) {
        throw new OpenRouterPkceError(this.cancelled ? "cancelled" : "timeout");
      }
      throw new OpenRouterPkceError("network");
    }

    if (!response.ok) {
      await response.body?.cancel().catch(() => {
        /* Best-effort drain on rejected exchange response. */
      });
      throw new OpenRouterPkceError(response.status >= 500 ? "network" : "auth_failed");
    }

    let raw: unknown;
    try {
      raw = await response.json();
    } catch {
      throw new OpenRouterPkceError("auth_failed");
    }
    const parsed = KeyExchangeResponseSchema.safeParse(raw);
    if (!parsed.success) throw new OpenRouterPkceError("auth_failed");
    this.redactor.add(parsed.data.key);
    return parsed.data.key;
  }

  private async closeServers() {
    const closing = this.servers.splice(0, this.servers.length);
    await Promise.allSettled(closing.map((server) => closeServer(server)));
  }

  cancel() {
    this.cancelled = true;
    this.controller.abort();
  }

  dispose() {
    this.pending?.cleanup();
    this.pending = undefined;
    this.step = null;
    this.controller.abort();
    void this.closeServers();
  }
}
