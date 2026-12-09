import { createHash, randomBytes } from "node:crypto";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { connect as netConnect } from "node:net";
import type { Duplex } from "node:stream";
import { connect as tlsConnect } from "node:tls";
import { ChannelError } from "./types.ts";

const DEFAULT_CONNECT_TIMEOUT_MS = 15_000;
const WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
const MAX_FRAME_BYTES = 16 * 1024 * 1024;

export interface ChannelSocket {
  readonly isOpen: boolean;
  sendText(data: string): void;
  sendBinary(data: Uint8Array): void;
  close(code?: number, reason?: string): void;
  onMessage(handler: (data: string | Uint8Array) => void): void;
  onClose(handler: (info: { code: number; reason: string }) => void): void;
  onError(handler: () => void): void;
}

export interface OpenWebSocketOptions {
  signal: AbortSignal;
  proxyUrl?: string;
  timeoutMs?: number;
  /**
   * Send the upgrade request ourselves with conventionally capitalised header names. WeCom's
   * Smart Bot server answers Node's all-lowercase handshake (`upgrade: websocket`) with 404,
   * although HTTP header names are case-insensitive.
   */
  handwrittenHandshake?: boolean;
}

function isLoopbackHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return lower === "localhost" || lower === "127.0.0.1" || lower === "::1" || lower === "[::1]";
}

/**
 * Opens a WebSocket using Node's built-in `WebSocket`, falling back to a zero-dependency HTTP
 * CONNECT tunnel when a manual proxy URL is configured for a non-loopback target.
 */
export function openWebSocket(url: string, options: OpenWebSocketOptions): Promise<ChannelSocket> {
  const target = new URL(url);
  if (options.proxyUrl && !isLoopbackHost(target.hostname)) {
    return openProxiedWebSocket(target, options.proxyUrl, options);
  }
  if (options.handwrittenHandshake) return openProxiedWebSocket(target, undefined, options);
  return openNativeWebSocket(url, options);
}

function openNativeWebSocket(url: string, options: OpenWebSocketOptions): Promise<ChannelSocket> {
  return new Promise((resolve, reject) => {
    if (options.signal.aborted) {
      reject(options.signal.reason ?? new ChannelError("internal"));
      return;
    }
    const ws = new WebSocket(url);
    ws.binaryType = "arraybuffer";
    let settled = false;
    const messageHandlers = new Set<(data: string | Uint8Array) => void>();
    const closeHandlers = new Set<(info: { code: number; reason: string }) => void>();
    const errorHandlers = new Set<() => void>();

    const timeout = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanupOpen();
      try {
        ws.close();
      } catch {
        // Socket may already be closing or failed before upgrade.
      }
      reject(new ChannelError("network_unreachable"));
    }, options.timeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS);

    const onAbort = () => {
      if (!settled) {
        settled = true;
        cleanupOpen();
        try {
          ws.close();
        } catch {
          // Best-effort close on caller cancellation.
        }
        reject(options.signal.reason ?? new ChannelError("internal"));
        return;
      }
      try {
        ws.close(1000, "aborted");
      } catch {
        // Socket may already be closed.
      }
    };

    const cleanupOpen = () => {
      clearTimeout(timeout);
      ws.removeEventListener("open", onOpen);
    };

    const onOpen = () => {
      if (settled) return;
      settled = true;
      cleanupOpen();
      resolve(socket);
    };

    const onError = () => {
      if (!settled) {
        settled = true;
        cleanupOpen();
        options.signal.removeEventListener("abort", onAbort);
        reject(new ChannelError("network_unreachable"));
        return;
      }
      for (const fn of errorHandlers) fn();
    };

    const onClose = (event: CloseEvent) => {
      options.signal.removeEventListener("abort", onAbort);
      if (!settled) {
        settled = true;
        cleanupOpen();
        reject(new ChannelError("network_unreachable"));
        return;
      }
      const info = { code: event.code, reason: event.reason };
      for (const fn of closeHandlers) fn(info);
    };

    const onMessage = (event: MessageEvent) => {
      const payload = event.data;
      if (typeof payload === "string") {
        for (const fn of messageHandlers) fn(payload);
        return;
      }
      if (payload instanceof ArrayBuffer) {
        const bytes = new Uint8Array(payload);
        for (const fn of messageHandlers) fn(bytes);
        return;
      }
      if (ArrayBuffer.isView(payload)) {
        const bytes = new Uint8Array(payload.buffer, payload.byteOffset, payload.byteLength);
        for (const fn of messageHandlers) fn(bytes);
        return;
      }
      if (payload instanceof Blob) {
        void payload
          .arrayBuffer()
          .then((buf) => {
            const bytes = new Uint8Array(buf);
            for (const fn of messageHandlers) fn(bytes);
          })
          .catch(() => {
            // Unreadable binary frame; socket close/error handles transport failures.
          });
      }
    };

    const socket: ChannelSocket = {
      get isOpen() {
        return ws.readyState === WebSocket.OPEN;
      },
      sendText(data) {
        if (ws.readyState === WebSocket.OPEN) ws.send(data);
      },
      sendBinary(data) {
        if (ws.readyState !== WebSocket.OPEN) return;
        const copy = new Uint8Array(data.byteLength);
        copy.set(data);
        ws.send(copy);
      },
      close(code, reason) {
        options.signal.removeEventListener("abort", onAbort);
        try {
          if (ws.readyState === WebSocket.CONNECTING || ws.readyState === WebSocket.OPEN) {
            ws.close(code ?? 1000, reason);
          }
        } catch {
          // Ignore close errors when already closing/closed.
        }
      },
      onMessage(handler) {
        messageHandlers.add(handler);
      },
      onClose(handler) {
        closeHandlers.add(handler);
      },
      onError(handler) {
        errorHandlers.add(handler);
      },
    };

    options.signal.addEventListener("abort", onAbort, { once: true });
    ws.addEventListener("open", onOpen);
    ws.addEventListener("error", onError);
    ws.addEventListener("close", onClose);
    ws.addEventListener("message", onMessage);
  });
}

function encodeClientFrame(opcode: number, payload: Uint8Array): Buffer {
  const mask = randomBytes(4);
  const len = payload.length;
  let headerLen = 2;
  if (len >= 126 && len < 65536) headerLen = 4;
  else if (len >= 65536) headerLen = 10;
  const frame = Buffer.allocUnsafe(headerLen + 4 + len);
  frame[0] = 0x80 | (opcode & 0x0f);
  if (len < 126) {
    frame[1] = 0x80 | len;
  } else if (len < 65536) {
    frame[1] = 0x80 | 126;
    frame.writeUInt16BE(len, 2);
  } else {
    frame[1] = 0x80 | 127;
    frame.writeBigUInt64BE(BigInt(len), 2);
  }
  mask.copy(frame, headerLen);
  const bodyOffset = headerLen + 4;
  for (let i = 0; i < len; i++) {
    frame[bodyOffset + i] = (payload[i] as number) ^ (mask[i & 3] as number);
  }
  return frame;
}

/** A plain TCP connection to the target, for the hand-written handshake without a proxy. */
function openDirectStream(
  host: string,
  port: number,
  timeoutMs: number,
  signal: AbortSignal,
): Promise<Duplex> {
  return new Promise<Duplex>((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason ?? new ChannelError("internal"));
      return;
    }
    const socket = netConnect({ host, port });
    const fail = (error: unknown) => {
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
      socket.destroy();
      reject(error);
    };
    const onAbort = () => fail(signal.reason ?? new ChannelError("internal"));
    const timer = setTimeout(() => fail(new ChannelError("network_unreachable")), timeoutMs);
    signal.addEventListener("abort", onAbort, { once: true });
    socket.once("error", () => fail(new ChannelError("network_unreachable")));
    socket.once("connect", () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
      socket.removeAllListeners("error");
      resolve(socket);
    });
  });
}

/** Hand-written WebSocket client, over an HTTP CONNECT tunnel or (without a proxy) plain TCP. */
async function openProxiedWebSocket(
  target: URL,
  proxyUrl: string | undefined,
  options: OpenWebSocketOptions,
): Promise<ChannelSocket> {
  const secure = target.protocol === "wss:";
  const port = target.port ? Number(target.port) : secure ? 443 : 80;
  const authority = `${target.hostname}:${port}`;
  const timeoutMs = options.timeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS;

  const rawStream = proxyUrl
    ? await openTunnel(new URL(proxyUrl), authority, timeoutMs, options.signal)
    : await openDirectStream(target.hostname, port, timeoutMs, options.signal);
  return upgradeStream(target, rawStream, secure, timeoutMs, options);
}

function openTunnel(
  proxy: URL,
  authority: string,
  timeoutMs: number,
  signal: AbortSignal,
): Promise<Duplex> {
  const options = { signal };
  return new Promise<Duplex>((resolve, reject) => {
    if (options.signal.aborted) {
      reject(options.signal.reason ?? new ChannelError("internal"));
      return;
    }
    const headers: Record<string, string> = { Host: authority };
    if (proxy.username || proxy.password) {
      const creds = Buffer.from(
        `${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}`,
      ).toString("base64");
      headers["Proxy-Authorization"] = `Basic ${creds}`;
    }
    const reqFn = proxy.protocol === "https:" ? httpsRequest : httpRequest;
    const req = reqFn({
      hostname: proxy.hostname,
      port: proxy.port ? Number(proxy.port) : proxy.protocol === "https:" ? 443 : 80,
      method: "CONNECT",
      path: authority,
      headers,
      timeout: timeoutMs,
    });
    const onAbort = () => {
      req.destroy();
      reject(options.signal.reason ?? new ChannelError("internal"));
    };
    options.signal.addEventListener("abort", onAbort, { once: true });
    req.on("connect", (res, socket) => {
      options.signal.removeEventListener("abort", onAbort);
      if (res.statusCode !== 200) {
        socket.destroy();
        reject(new ChannelError("network_unreachable"));
        return;
      }
      resolve(socket);
    });
    req.on("timeout", () => {
      options.signal.removeEventListener("abort", onAbort);
      req.destroy();
      reject(new ChannelError("network_unreachable"));
    });
    req.on("error", () => {
      options.signal.removeEventListener("abort", onAbort);
      reject(new ChannelError("network_unreachable"));
    });
    req.end();
  });
}

async function upgradeStream(
  target: URL,
  rawStream: Duplex,
  secure: boolean,
  timeoutMs: number,
  options: OpenWebSocketOptions,
): Promise<ChannelSocket> {
  const stream: Duplex = secure
    ? await new Promise<Duplex>((resolve, reject) => {
        const tlsSocket = tlsConnect({ socket: rawStream, servername: target.hostname });
        const onError = () => {
          tlsSocket.destroy();
          reject(new ChannelError("network_unreachable"));
        };
        tlsSocket.once("error", onError);
        tlsSocket.once("secureConnect", () => {
          tlsSocket.removeListener("error", onError);
          resolve(tlsSocket);
        });
      })
    : rawStream;

  const key = randomBytes(16).toString("base64");
  const expectedAccept = createHash("sha1")
    .update(key + WS_GUID)
    .digest("base64");
  const path = `${target.pathname || "/"}${target.search}`;
  const upgradeReq =
    `GET ${path} HTTP/1.1\r\n` +
    `Host: ${target.host}\r\n` +
    `Upgrade: websocket\r\n` +
    `Connection: Upgrade\r\n` +
    `Sec-WebSocket-Key: ${key}\r\n` +
    `Sec-WebSocket-Version: 13\r\n\r\n`;

  const leftover = await new Promise<Buffer>((resolve, reject) => {
    let head = Buffer.alloc(0);
    const timer = setTimeout(() => {
      stream.destroy();
      reject(new ChannelError("network_unreachable"));
    }, timeoutMs);
    const onData = (chunk: Buffer) => {
      head = Buffer.concat([head, chunk]);
      const idx = head.indexOf("\r\n\r\n");
      if (idx === -1) {
        if (head.length > 16_384) {
          clearTimeout(timer);
          stream.destroy();
          reject(new ChannelError("network_unreachable"));
        }
        return;
      }
      clearTimeout(timer);
      stream.removeListener("data", onData);
      stream.removeListener("error", onErr);
      const headerText = head.subarray(0, idx).toString("latin1");
      const statusOk = /^HTTP\/1\.1 101\b/.test(headerText);
      const acceptMatch = /sec-websocket-accept:\s*([^\r\n]+)/i.exec(headerText);
      if (!statusOk || acceptMatch?.[1]?.trim() !== expectedAccept) {
        stream.destroy();
        reject(new ChannelError("network_unreachable"));
        return;
      }
      resolve(head.subarray(idx + 4));
    };
    const onErr = () => {
      clearTimeout(timer);
      reject(new ChannelError("network_unreachable"));
    };
    stream.on("data", onData);
    stream.once("error", onErr);
    stream.write(upgradeReq);
  });

  const messageHandlers = new Set<(data: string | Uint8Array) => void>();
  const closeHandlers = new Set<(info: { code: number; reason: string }) => void>();
  const errorHandlers = new Set<() => void>();
  let open = true;
  let closeInfo = { code: 1006, reason: "" };
  let buffer: Buffer = Buffer.alloc(0);
  let fragOpcode: number | null = null;
  let fragChunks: Buffer[] = [];

  const emitClose = () => {
    if (!open) return;
    open = false;
    options.signal.removeEventListener("abort", onAbort);
    for (const fn of closeHandlers) fn(closeInfo);
  };

  const processData = (chunk: Buffer) => {
    if (chunk.length) buffer = Buffer.concat([buffer, chunk]);
    while (buffer.length >= 2) {
      const b0 = buffer[0] as number;
      const b1 = buffer[1] as number;
      const fin = (b0 & 0x80) !== 0;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let len = b1 & 0x7f;
      let offset = 2;
      if (len === 126) {
        if (buffer.length < 4) return;
        len = buffer.readUInt16BE(2);
        offset = 4;
      } else if (len === 127) {
        if (buffer.length < 10) return;
        const big = buffer.readBigUInt64BE(2);
        if (big > BigInt(MAX_FRAME_BYTES)) {
          stream.destroy();
          return;
        }
        len = Number(big);
        offset = 10;
      }
      if (len > MAX_FRAME_BYTES) {
        stream.destroy();
        return;
      }
      const maskBytes = masked ? 4 : 0;
      if (buffer.length < offset + maskBytes + len) return;
      let payload = buffer.subarray(offset + maskBytes, offset + maskBytes + len);
      if (masked) {
        const mask = buffer.subarray(offset, offset + 4);
        const unmasked = Buffer.allocUnsafe(len);
        for (let i = 0; i < len; i++) {
          unmasked[i] = (payload[i] as number) ^ (mask[i & 3] as number);
        }
        payload = unmasked;
      }
      buffer = buffer.subarray(offset + maskBytes + len);

      if (opcode === 0x9) {
        // Respond to server Ping with Pong.
        if (open) stream.write(encodeClientFrame(0xa, payload));
        continue;
      }
      if (opcode === 0xa) continue;
      if (opcode === 0x8) {
        const code = payload.length >= 2 ? payload.readUInt16BE(0) : 1005;
        const reason = payload.length > 2 ? payload.subarray(2).toString("utf8") : "";
        closeInfo = { code, reason };
        if (open) {
          stream.write(encodeClientFrame(0x8, payload.subarray(0, 2)));
          stream.end();
        }
        emitClose();
        return;
      }

      const activeOp = opcode === 0 ? fragOpcode : opcode;
      if (opcode !== 0 && !fin) {
        fragOpcode = opcode;
        fragChunks = [Buffer.from(payload)];
        continue;
      }
      if (opcode === 0 && !fin) {
        fragChunks.push(Buffer.from(payload));
        continue;
      }
      const full = opcode === 0 ? Buffer.concat([...fragChunks, payload]) : Buffer.from(payload);
      if (opcode === 0) {
        fragOpcode = null;
        fragChunks = [];
      }
      if (activeOp === 0x1) {
        const text = full.toString("utf8");
        for (const fn of messageHandlers) fn(text);
      } else if (activeOp === 0x2) {
        const bytes = new Uint8Array(full.buffer, full.byteOffset, full.byteLength);
        for (const fn of messageHandlers) fn(bytes);
      }
    }
  };

  const onAbort = () => {
    socket.close(1000, "aborted");
  };
  options.signal.addEventListener("abort", onAbort, { once: true });
  stream.on("data", processData);
  stream.on("error", () => {
    for (const fn of errorHandlers) fn();
    emitClose();
  });
  stream.on("close", emitClose);
  if (leftover.length) queueMicrotask(() => processData(leftover));

  const socket: ChannelSocket = {
    get isOpen() {
      return open;
    },
    sendText(data) {
      if (open) stream.write(encodeClientFrame(0x1, Buffer.from(data, "utf8")));
    },
    sendBinary(data) {
      if (open) stream.write(encodeClientFrame(0x2, data));
    },
    close(code = 1000, reason = "") {
      if (!open) return;
      const reasonBuf = Buffer.from(reason, "utf8").subarray(0, 123);
      const body = Buffer.allocUnsafe(2 + reasonBuf.length);
      body.writeUInt16BE(code, 0);
      reasonBuf.copy(body, 2);
      closeInfo = { code, reason };
      stream.write(encodeClientFrame(0x8, body));
      stream.end();
      emitClose();
    },
    onMessage(handler) {
      messageHandlers.add(handler);
    },
    onClose(handler) {
      closeHandlers.add(handler);
    },
    onError(handler) {
      errorHandlers.add(handler);
    },
  };
  return socket;
}
