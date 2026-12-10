// Web-standard globals the shared link code expects but the ArkCompiler JS runtime may lack.
import type { RandomBytes } from "@pibot/link";

// Minimal polyfills for HarmonyOS ArkCompiler JS engine if any Web standard global is absent.
export function ensureGlobals(randomBytes?: RandomBytes): void {
  const g = globalThis as Record<string, unknown>;
  if (typeof g.URL === "undefined") {
    g.URL = class {
      protocol: string;
      username: string;
      password: string;
      hostname: string;
      port: string;
      host: string;
      origin: string;
      pathname: string;
      search: string;
      hash: string;
      href: string;

      constructor(input: string, base?: string) {
        const raw = base
          ? `${base.replace(/\/+$/, "")}/${input.replace(/^\/+/, "")}`
          : String(input);
        const match =
          /^([A-Za-z][A-Za-z0-9+.-]*:)\/\/(?:([^/@:]+)(?::([^/@]*))?@)?(\[[0-9A-Fa-f:.]+\]|[^/?#:]+)(?::([0-9]{1,5}))?(\/[^?#]*)?(\?[^#]*)?(#.*)?$/.exec(
            raw.trim(),
          );
        if (!match) throw new TypeError(`Invalid URL: ${raw}`);
        const [, proto, user, pass, hostName, portStr, path, query, frag] = match;
        if (!proto || !hostName) throw new TypeError(`Invalid URL: ${raw}`);
        if (portStr !== undefined) {
          const portNum = Number(portStr);
          if (!Number.isInteger(portNum) || portNum < 0 || portNum > 65535) {
            throw new TypeError(`Invalid URL port: ${raw}`);
          }
        }
        this.protocol = proto.toLowerCase();
        this.username = user ?? "";
        this.password = pass ?? "";
        this.hostname = hostName.toLowerCase();
        this.port = portStr ?? "";
        this.host = this.port ? `${this.hostname}:${this.port}` : this.hostname;
        this.origin = `${this.protocol}//${this.host}`;
        this.pathname = path || "/";
        this.search = query ?? "";
        this.hash = frag ?? "";
        const auth =
          this.username || this.password
            ? `${this.username}${this.password ? `:${this.password}` : ""}@`
            : "";
        this.href = `${this.protocol}//${auth}${this.host}${this.pathname}${this.search}${this.hash}`;
      }

      toString(): string {
        return this.href;
      }
    };
  }
  if (typeof g.queueMicrotask !== "function") {
    g.queueMicrotask = (fn: () => void) => {
      void Promise.resolve().then(fn);
    };
  }
  if (
    randomBytes &&
    (typeof g.crypto !== "object" ||
      g.crypto === null ||
      typeof (g.crypto as Record<string, unknown>).randomUUID !== "function")
  ) {
    const existing = (typeof g.crypto === "object" && g.crypto !== null ? g.crypto : {}) as Record<
      string,
      unknown
    >;
    const getRandomValues =
      typeof existing.getRandomValues === "function"
        ? existing.getRandomValues
        : <T extends ArrayBufferView>(arr: T): T => {
            const bytes = randomBytes(arr.byteLength);
            new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength).set(bytes);
            return arr;
          };
    const randomUUID = (): string => {
      const b = randomBytes(16);
      b[6] = ((b[6] ?? 0) & 0x0f) | 0x40;
      b[8] = ((b[8] ?? 0) & 0x3f) | 0x80;
      const hex = Array.from(b, (v) => v.toString(16).padStart(2, "0")).join("");
      return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
    };
    g.crypto = { ...existing, getRandomValues, randomUUID };
  }
  if (typeof g.TextEncoder === "undefined") {
    g.TextEncoder = class {
      encode(input = ""): Uint8Array {
        const out: number[] = [];
        for (let i = 0; i < input.length; i++) {
          let cp = input.charCodeAt(i);
          if (cp >= 0xd800 && cp <= 0xdbff && i + 1 < input.length) {
            const lo = input.charCodeAt(++i);
            cp = ((cp - 0xd800) << 10) + (lo - 0xdc00) + 0x10000;
          }
          if (cp < 0x80) out.push(cp);
          else if (cp < 0x800) out.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
          else if (cp < 0x10000)
            out.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
          else
            out.push(
              0xf0 | (cp >> 18),
              0x80 | ((cp >> 12) & 0x3f),
              0x80 | ((cp >> 6) & 0x3f),
              0x80 | (cp & 0x3f),
            );
        }
        return new Uint8Array(out);
      }
    };
  }
  if (typeof g.TextDecoder === "undefined") {
    g.TextDecoder = class {
      decode(bytes?: Uint8Array | ArrayBuffer): string {
        if (!bytes) return "";
        const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
        let out = "";
        for (let i = 0; i < arr.length; ) {
          const b0 = arr[i++] ?? 0;
          if (b0 < 0x80) {
            out += String.fromCharCode(b0);
          } else if (b0 < 0xe0) {
            const b1 = arr[i++] ?? 0;
            out += String.fromCharCode(((b0 & 0x1f) << 6) | (b1 & 0x3f));
          } else if (b0 < 0xf0) {
            const b1 = arr[i++] ?? 0;
            const b2 = arr[i++] ?? 0;
            out += String.fromCharCode(((b0 & 0x0f) << 12) | ((b1 & 0x3f) << 6) | (b2 & 0x3f));
          } else {
            const b1 = arr[i++] ?? 0;
            const b2 = arr[i++] ?? 0;
            const b3 = arr[i++] ?? 0;
            const cp =
              (((b0 & 0x07) << 18) | ((b1 & 0x3f) << 12) | ((b2 & 0x3f) << 6) | (b3 & 0x3f)) -
              0x10000;
            out += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff));
          }
        }
        return out;
      }
    };
  }
  if (typeof g.AbortController === "undefined") {
    class SimpleAbortSignal {
      aborted = false;
      reason: unknown = undefined;
      private listeners = new Set<() => void>();
      addEventListener(_type: string, fn: () => void): void {
        if (this.aborted) fn();
        else this.listeners.add(fn);
      }
      removeEventListener(_type: string, fn: () => void): void {
        this.listeners.delete(fn);
      }
      throwIfAborted(): void {
        if (this.aborted) throw this.reason ?? new Error("aborted");
      }
      _trigger(reason?: unknown): void {
        if (this.aborted) return;
        this.aborted = true;
        this.reason = reason ?? new Error("aborted");
        for (const fn of [...this.listeners]) fn();
        this.listeners.clear();
      }
      static timeout(ms: number): SimpleAbortSignal {
        const sig = new SimpleAbortSignal();
        setTimeout(() => sig._trigger(new Error("timeout")), ms);
        return sig;
      }
      static any(signals: SimpleAbortSignal[]): SimpleAbortSignal {
        const out = new SimpleAbortSignal();
        for (const s of signals) {
          if (s.aborted) {
            out._trigger(s.reason);
            break;
          }
          s.addEventListener("abort", () => out._trigger(s.reason));
        }
        return out;
      }
    }
    g.AbortSignal = SimpleAbortSignal;
    g.AbortController = class {
      signal = new SimpleAbortSignal();
      abort(reason?: unknown): void {
        this.signal._trigger(reason);
      }
    };
  } else if (typeof (AbortSignal as unknown as Record<string, unknown>).any !== "function") {
    (AbortSignal as unknown as Record<string, unknown>).any = (signals: AbortSignal[]) => {
      const ctrl = new AbortController();
      for (const s of signals) {
        if (s.aborted) {
          ctrl.abort(s.reason);
          break;
        }
        s.addEventListener("abort", () => ctrl.abort(s.reason), { once: true });
      }
      return ctrl.signal;
    };
  }
}
