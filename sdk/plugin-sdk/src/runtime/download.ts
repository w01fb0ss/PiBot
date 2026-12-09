// Proxy-aware, public-network HTTPS downloader for pinned plugin runtime archives.
import { createHash } from "node:crypto";
import { lookup } from "node:dns/promises";
import { request as httpRequest, type IncomingMessage } from "node:http";
import { request as httpsRequest } from "node:https";
import { isIP } from "node:net";
import { connect as tlsConnect } from "node:tls";

type LookupCallback = (
  error: NodeJS.ErrnoException | null,
  address: string | { address: string; family: number }[],
  family?: number,
) => void;

export type PinnedDownloadFailure = "download_failed" | "checksum_mismatch";

export class PinnedDownloadError extends Error {
  constructor(readonly reason: PinnedDownloadFailure) {
    super(reason);
  }
}

/** True only for globally routable unicast addresses; rejects loopback, RFC1918, link-local and ULA. */
export function isPublicIp(address: string): boolean {
  const ip = address.toLowerCase();
  const mapped = ip.startsWith("::ffff:") ? ip.slice(7) : ip;
  const kind = isIP(mapped);
  if (kind === 4) {
    const parts = mapped.split(".").map(Number);
    if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255))
      return false;
    const [a = 0, b = 0] = parts;
    if (a === 0 || a === 10 || a === 127) return false;
    if (a === 100 && b >= 64 && b <= 127) return false;
    if (a === 169 && b === 254) return false;
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 192 && b === 168) return false;
    if (a === 198 && (b === 18 || b === 19)) return false;
    if (a >= 224) return false;
    return true;
  }
  if (kind === 6) {
    if (ip === "::" || ip === "::1") return false;
    const first = Number.parseInt(ip.split(":")[0] || "0", 16);
    if ((first & 0xfe00) === 0xfc00) return false; // fc00::/7 ULA
    if ((first & 0xffc0) === 0xfe80) return false; // fe80::/10 link-local
    if ((first & 0xff00) === 0xff00) return false; // ff00::/8 multicast
    return true;
  }
  return false;
}

/** 198.18.0.0/15: the benchmarking range proxy apps hand out as placeholder DNS answers. */
function isProxyFakeIp(address: string): boolean {
  const ip = address.toLowerCase();
  const mapped = ip.startsWith("::ffff:") ? ip.slice(7) : ip;
  if (isIP(mapped) !== 4) return false;
  const [a, b] = mapped.split(".").map(Number);
  return a === 198 && (b === 18 || b === 19);
}

function envValue(env: NodeJS.ProcessEnv, name: string): string | undefined {
  return env[name] ?? env[name.toLowerCase()];
}

function bypassesProxy(hostname: string, noProxy: string | undefined): boolean {
  if (!noProxy) return false;
  const host = hostname.toLowerCase();
  for (const raw of noProxy.split(",")) {
    const entry = raw.trim().toLowerCase().replace(/:\d+$/, "");
    if (!entry) continue;
    if (entry === "*") return true;
    const clean = entry.startsWith(".") ? entry.slice(1) : entry;
    if (host === clean || host.endsWith(`.${clean}`)) return true;
  }
  return false;
}

export function resolveProxyUrl(
  hostname: string,
  env: NodeJS.ProcessEnv = process.env,
): URL | undefined {
  if (bypassesProxy(hostname, envValue(env, "NO_PROXY"))) return undefined;
  const raw =
    envValue(env, "HTTPS_PROXY") ?? envValue(env, "HTTP_PROXY") ?? envValue(env, "ALL_PROXY");
  if (!raw?.trim()) return undefined;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return undefined;
    return parsed;
  } catch {
    return undefined;
  }
}

function openConnectTunnel(
  proxy: URL,
  targetHost: string,
  targetPort: number,
  signal: AbortSignal,
): Promise<ReturnType<typeof tlsConnect>> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const headers: Record<string, string> = { Host: `${targetHost}:${targetPort}` };
    if (proxy.username || proxy.password) {
      const token = Buffer.from(
        `${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}`,
      ).toString("base64");
      headers["Proxy-Authorization"] = `Basic ${token}`;
    }
    const requester = proxy.protocol === "https:" ? httpsRequest : httpRequest;
    const req = requester({
      host: proxy.hostname,
      port: proxy.port ? Number(proxy.port) : proxy.protocol === "https:" ? 443 : 80,
      method: "CONNECT",
      path: `${targetHost}:${targetPort}`,
      headers,
      signal,
    });
    req.once("connect", (res, socket) => {
      if (res.statusCode !== 200) {
        socket.destroy();
        reject(new PinnedDownloadError("download_failed"));
        return;
      }
      const tlsSocket = tlsConnect({
        socket,
        servername: targetHost,
        rejectUnauthorized: true,
      });
      tlsSocket.once("error", () => reject(new PinnedDownloadError("download_failed")));
      tlsSocket.once("secureConnect", () => resolve(tlsSocket));
    });
    req.once("error", () => reject(new PinnedDownloadError("download_failed")));
    req.end();
  });
}

async function readBoundedResponse(
  res: IncomingMessage,
  expectedBytes: number,
  expectedSha256: string,
  signal: AbortSignal,
  onProgress?: (progress: { receivedBytes: number; totalBytes: number; percent: number }) => void,
): Promise<Buffer> {
  if (res.statusCode !== 200) {
    res.resume();
    throw new PinnedDownloadError("download_failed");
  }
  const hash = createHash("sha256");
  const chunks: Buffer[] = [];
  let bytes = 0;
  let lastPercent = -1;
  onProgress?.({ receivedBytes: 0, totalBytes: expectedBytes, percent: 0 });
  try {
    for await (const chunk of res) {
      signal.throwIfAborted();
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      bytes += buf.length;
      if (bytes > expectedBytes) {
        res.destroy();
        throw new PinnedDownloadError("checksum_mismatch");
      }
      hash.update(buf);
      chunks.push(buf);
      const percent =
        expectedBytes > 0 ? Math.min(100, Math.floor((bytes * 100) / expectedBytes)) : 0;
      if (percent !== lastPercent) {
        lastPercent = percent;
        onProgress?.({ receivedBytes: bytes, totalBytes: expectedBytes, percent });
      }
    }
  } catch (error) {
    if (error instanceof PinnedDownloadError) throw error;
    signal.throwIfAborted();
    throw new PinnedDownloadError("download_failed");
  }
  if (bytes !== expectedBytes || hash.digest("hex") !== expectedSha256)
    throw new PinnedDownloadError("checksum_mismatch");
  return Buffer.concat(chunks, bytes);
}

/** Downloads a pinned archive over HTTPS from one allowed host, honoring proxy settings and public IP checks. */
export async function downloadPinnedArchive(options: {
  url: string;
  allowedHost: string;
  expectedBytes: number;
  expectedSha256: string;
  signal: AbortSignal;
  env?: NodeJS.ProcessEnv;
  onProgress?: (progress: { receivedBytes: number; totalBytes: number; percent: number }) => void;
}): Promise<Buffer> {
  const url = new URL(options.url);
  if (url.protocol !== "https:" || url.hostname !== options.allowedHost)
    throw new PinnedDownloadError("download_failed");
  const port = url.port ? Number(url.port) : 443;
  const proxy = resolveProxyUrl(url.hostname, options.env ?? process.env);

  let tunnel: ReturnType<typeof tlsConnect> | undefined;
  let verifiedAddress: { address: string; family: 4 | 6 } | undefined;
  if (proxy) {
    tunnel = await openConnectTunnel(proxy, url.hostname, port, options.signal);
  } else {
    const resolved = await lookup(url.hostname, { all: true, verbatim: true }).catch(() => []);
    // Clash / Surge in TUN mode answer every name with a 198.18.0.0/15 "fake IP" and forward
    // the connection themselves. The host, TLS name and SHA-256 are pinned, so that answer is
    // accepted here, like the policy layer does; other private answers still stop the download.
    const usable = (address: string) => isPublicIp(address) || isProxyFakeIp(address);
    const publicTarget = resolved.find((entry) => usable(entry.address));
    if (!publicTarget || resolved.some((entry) => !usable(entry.address)))
      throw new PinnedDownloadError("download_failed");
    verifiedAddress = { address: publicTarget.address, family: publicTarget.family === 6 ? 6 : 4 };
  }

  try {
    const response = await new Promise<IncomingMessage>((resolve, reject) => {
      options.signal.throwIfAborted();
      const req = httpsRequest(
        {
          protocol: "https:",
          hostname: url.hostname,
          port,
          path: `${url.pathname}${url.search}`,
          method: "GET",
          signal: options.signal,
          ...(tunnel
            ? { createConnection: () => tunnel as ReturnType<typeof tlsConnect> }
            : verifiedAddress
              ? {
                  // Node's happy-eyeballs connect asks for every address (`all: true`) and
                  // fails on a bare string; answer in the shape it asked for.
                  lookup: ((_host: string, opts: { all?: boolean }, cb: LookupCallback) =>
                    opts.all
                      ? cb(null, [verifiedAddress])
                      : cb(null, verifiedAddress.address, verifiedAddress.family)) as never,
                }
              : {}),
        },
        resolve,
      );
      req.once("error", () => reject(new PinnedDownloadError("download_failed")));
      req.end();
    });
    return await readBoundedResponse(
      response,
      options.expectedBytes,
      options.expectedSha256,
      options.signal,
      options.onProgress,
    );
  } catch (error) {
    tunnel?.destroy();
    if (error instanceof PinnedDownloadError) throw error;
    options.signal.throwIfAborted();
    throw new PinnedDownloadError("download_failed");
  }
}
