import type { ConnectorStream } from "@pibot/plugins-contract/full";
import type { SecretStore } from "@pibot/storage";
import { z } from "zod";

const requestSchema = z.strictObject({
  jsonrpc: z.literal("2.0"),
  id: z.union([z.string().max(128), z.number().safe()]),
  method: z.literal("pibot/secrets"),
  params: z.strictObject({
    method: z.enum(["get", "set", "delete"]),
    name: z.string().regex(/^[a-z][a-z0-9._-]{0,63}$/),
    value: z.string().min(1).max(8192).optional(),
  }),
});
const valuesSchema = z.record(z.string(), z.string().max(8192));

/** One owner per service serializes all connections sharing an installation. */
export function createPluginSecrets(store: SecretStore, registerSecret?: (value: string) => void) {
  const queues = new Map<string, Promise<unknown>>();
  return (installationId: string, verify: () => void) => async (input: unknown) => {
    const request = requestSchema.parse(input);
    // Register before any asynchronous vault read so a plugin cannot race a set with stderr.
    if (request.params.method === "set") registerSecret?.(request.params.value ?? "");
    const work = (queues.get(installationId) ?? Promise.resolve())
      .catch(() => {})
      .then(async () => {
        verify();
        const scope = `plugin-runtime:${installationId}`;
        const saved = await store.get(scope, "values");
        const values = valuesSchema.parse(saved ? JSON.parse(saved) : {});
        const { method, name, value } = request.params;
        if (method === "get") {
          const result = values[name];
          if (result !== undefined) registerSecret?.(result);
          return result === undefined ? {} : { value: result };
        }
        if (method === "set") {
          if (!value || Buffer.byteLength(value) > 8192) throw new Error("plugin_secret_limit");
          values[name] = value;
        } else delete values[name];
        if (Object.keys(values).length > 32 || Buffer.byteLength(JSON.stringify(values)) > 32768)
          throw new Error("plugin_secret_limit");
        const commit = await store.prepareSet(scope, "values", JSON.stringify(values));
        verify();
        commit();
        return {};
      });
    queues.set(installationId, work);
    void work
      .finally(() => {
        if (queues.get(installationId) === work) queues.delete(installationId);
      })
      .catch(() => {});
    return work;
  };
}

/**
 * Multiplexes private `pibot/*` JSON-RPC calls alongside MCP on a trusted stdio stream:
 * - plugin -> host callbacks (`pibot/secrets`, `pibot/oauth-loopback`, `pibot/enabled-tools`,
 *   `pibot/open-external`, `pibot/audit`) never reach the MCP client
 * - host -> plugin requests (such as `pibot/sign-in`) use distinct `pibot-host-*` ids whose
 *   responses are intercepted before the MCP client sees them.
 */
export function pluginSecretStream(
  stream: ConnectorStream,
  handle: (input: unknown) => Promise<unknown>,
  signal: AbortSignal,
): ConnectorStream & {
  request(method: string, params: unknown, requestSignal: AbortSignal): Promise<unknown>;
} {
  let seq = 0;
  const pending = new Map<
    string,
    { resolve: (value: unknown) => void; reject: (error: Error) => void }
  >();
  const failAll = (reason: string) => {
    for (const [id, entry] of pending) {
      pending.delete(id);
      entry.reject(new Error(reason));
    }
  };
  stream.onClose(() => failAll("plugin_stream_closed"));
  return {
    ...stream,
    write: stream.write.bind(stream),
    close: stream.close.bind(stream),
    onClose: stream.onClose.bind(stream),
    request(method, params, requestSignal) {
      if (requestSignal.aborted) return Promise.reject(new Error("aborted"));
      const id = `pibot-host-${++seq}`;
      return new Promise((resolve, reject) => {
        const onAbort = () => {
          if (!pending.delete(id)) return;
          void stream
            .write(
              JSON.stringify({
                jsonrpc: "2.0",
                method: "notifications/cancelled",
                params: { requestId: id, reason: "aborted" },
              }),
              signal,
            )
            .catch(() => {});
          reject(new Error("aborted"));
        };
        requestSignal.addEventListener("abort", onAbort, { once: true });
        pending.set(id, {
          resolve: (value) => {
            requestSignal.removeEventListener("abort", onAbort);
            resolve(value);
          },
          reject: (error) => {
            requestSignal.removeEventListener("abort", onAbort);
            reject(error);
          },
        });
        void stream
          .write(JSON.stringify({ jsonrpc: "2.0", id, method, params }), requestSignal)
          .catch((error) => {
            const entry = pending.get(id);
            if (!entry) return;
            pending.delete(id);
            entry.reject(error instanceof Error ? error : new Error("plugin_request_failed"));
          });
      });
    },
    onMessage(listener) {
      return stream.onMessage((message) => {
        let parsed: Record<string, unknown>;
        try {
          parsed = JSON.parse(message);
        } catch {
          listener(message);
          return;
        }
        if (
          typeof parsed?.id === "string" &&
          parsed.method === undefined &&
          pending.has(parsed.id)
        ) {
          const entry = pending.get(parsed.id);
          pending.delete(parsed.id);
          if ("error" in parsed && parsed.error && typeof parsed.error === "object") {
            const msg =
              typeof (parsed.error as { message?: unknown }).message === "string"
                ? (parsed.error as { message: string }).message
                : "plugin_request_failed";
            entry?.reject(new Error(msg));
          } else {
            entry?.resolve(parsed.result);
          }
          return;
        }
        if (
          ![
            "pibot/secrets",
            "pibot/oauth-loopback",
            "pibot/enabled-tools",
            "pibot/open-external",
            "pibot/audit",
          ].includes(String(parsed?.method))
        ) {
          listener(message);
          return;
        }
        const id = parsed.id;
        if (typeof id !== "string" && typeof id !== "number") return;
        void handle(parsed)
          .then(
            (result) => stream.write(JSON.stringify({ jsonrpc: "2.0", id, result }), signal),
            () =>
              stream.write(
                JSON.stringify({
                  jsonrpc: "2.0",
                  id,
                  error: { code: -32000, message: "plugin_secrets_unavailable" },
                }),
                signal,
              ),
          )
          .catch(() => {
            /* Closing the connection cancels private replies. */
          });
      });
    },
  };
}
