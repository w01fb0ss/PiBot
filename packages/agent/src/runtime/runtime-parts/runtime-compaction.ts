import { lstat, stat } from "node:fs/promises";
import { join } from "node:path";
import { untilAborted } from "../../core/abort.ts";
import { AgentError } from "../../core/errors.ts";
import type { AgentRuntime, ContextEstimate } from "../../core/types.ts";
import type { CompactionState } from "../../extensions/compaction.ts";
import { compactBeforePrompt } from "../../extensions/compaction-preflight.ts";
import { staticResourceLoader } from "../../session/session.ts";
import { storedSessionFile } from "../../session/session-files.ts";
import { historyTokens } from "../context-estimate.ts";
import { piSdkLoaded } from "../pi-sdk.ts";
import { RequestAccounting } from "../request-observer.ts";
import type { RuntimeContext } from "../runtime.ts";
import { sessionPaths } from "./runtime-shared.ts";
export function createCompactionOperations({
  dataDir,
  checkpointCache,
  injectKey,
  summaryModel,
  buildRuntime,
}: RuntimeContext): Pick<AgentRuntime, "compactHistory" | "estimateContext"> {
  // Opening a session parses the whole JSONL synchronously on the brain's thread, and the UI
  // re-asks on every metadata refresh and every finished reply. One result per file version (and
  // one in-flight read per file) keeps that from turning into repeated full parses.
  const estimates = new Map<string, { size: number; mtimeMs: number; value: ContextEstimate }>();
  const estimating = new Map<
    string,
    { wait(signal: AbortSignal): Promise<ContextEstimate | undefined> }
  >();
  return {
    async estimateContext(request) {
      request.signal.throwIfAborted();
      const homeDir = join(dataDir, "bots", request.botId, "home");
      const sessionDir = join(dataDir, "bots", request.botId, "sessions");
      const file = await sessionPaths(dataDir, {
        botId: request.botId,
        sessionFile: request.sessionFile,
        homeDir,
        sessionDir,
        thinkingLevel: "off",
        systemPrompt: "",
      });
      if (!file) return undefined;
      // The estimate only feeds an advisory notice the UI asks for again after every reply. Opening
      // a chat right after start asked for it before the SDK had loaded, forcing the deferred load
      // into the click (12.4 s on a Windows VM, then the RPC timed out at 15 s), so it waits for
      // the SDK to be loaded by something that needs it.
      if (!piSdkLoaded()) return undefined;
      const info = await stat(file).catch((error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return undefined;
        throw error;
      });
      request.signal.throwIfAborted();
      // A remembered filename legitimately has no JSONL until the first model turn, and pi writes
      // a header when it opens such a file; a session with no bytes has no context to warn about.
      if (!info?.isFile() || info.size === 0) return undefined;
      const cached = estimates.get(file);
      if (cached && cached.size === info.size && cached.mtimeMs === info.mtimeMs)
        return cached.value;
      const running = estimating.get(file);
      if (running) return running.wait(request.signal);
      // Cancel each caller's wait independently; the file read is shared by the other callers.
      let waiting = 0;
      const task = (async () => {
        const { pi } = await buildRuntime();
        // Every caller gave up (timed out or left the chat): the synchronous parse would block
        // the loop for nobody.
        if (!waiting) return undefined;
        const manager = pi.SessionManager.open(file, sessionDir, homeDir);
        // The compaction scheduler measures this same projection, so the hint compares against
        // the line at which the agent would really start organizing context.
        const projection = pi.buildSessionProjection(manager.getBranch());
        const lastAssistant = projection.messages.findLast(
          (message) => message.role === "assistant",
        );
        const value: ContextEstimate = {
          tokens: historyTokens(projection.messages),
          model: lastAssistant
            ? { provider: lastAssistant.provider, id: lastAssistant.model }
            : undefined,
        };
        estimates.delete(file);
        estimates.set(file, { size: info.size, mtimeMs: info.mtimeMs, value });
        // One entry per started topic; dropping the oldest bounds the map in a long-lived brain.
        if (estimates.size > 64) estimates.delete(estimates.keys().next().value as string);
        return value;
      })().finally(() => estimating.delete(file));
      const wait = (signal: AbortSignal) => {
        waiting += 1;
        const leave = () => {
          waiting -= 1;
        };
        signal.addEventListener("abort", leave, { once: true });
        return untilAborted(task, signal).finally(() => signal.removeEventListener("abort", leave));
      };
      estimating.set(file, { wait });
      return wait(request.signal);
    },
    async compactHistory(request) {
      const { pi, runtime } = await buildRuntime();
      request.signal.throwIfAborted();
      const model = (await runtime.getAvailable(request.model.provider)).find(
        (entry) => entry.id === request.model.id,
      );
      if (!model) throw new AgentError("no_model");
      await injectKey(runtime, model.provider);
      const homeDir = join(dataDir, "bots", request.botId, "home");
      const sessionDir = join(dataDir, "bots", request.botId, "sessions");
      const file = await sessionPaths(dataDir, {
        ...request,
        homeDir,
        sessionDir,
        thinkingLevel: "off",
        systemPrompt: "",
      });
      if (!file || !(await lstat(file)).isFile()) throw new AgentError("session_unavailable");
      const manager = pi.SessionManager.open(file, sessionDir, homeDir);
      // A new topic gets a new session each time; finished parts are found again by the source's.
      const source = manager.getSessionId();
      if (request.fork) {
        const leaf = manager.getLeafId();
        if (!leaf || !manager.createBranchedSession(leaf))
          throw new AgentError("session_unavailable");
      }
      const accounting = new RequestAccounting();
      const state: CompactionState = {
        signal: request.signal,
        summaryModel: async (signal) =>
          request.compactWithSelectedModel ? model : summaryModel(runtime, model, signal),
        unattended: request.fork,
        redact: request.redact,
        cache: checkpointCache,
        accounting,
        manual: true,
        identity: () => source,
        activity: (event) => {
          if (event.part) request.onPart?.(event.part);
        },
      };
      const { session } = await pi.createAgentSession({
        cwd: homeDir,
        agentDir: join(dataDir, "pi"),
        modelRuntime: runtime,
        model,
        sessionManager: manager,
        settingsManager: pi.SettingsManager.inMemory({
          enableAnalytics: false,
          cacheWarming: "off",
          compaction: { enabled: false },
        }),
        resourceLoader: staticResourceLoader("", pi.createExtensionRuntime()),
        noTools: "all",
      });
      try {
        await compactBeforePrompt(session, state, true);
        request.signal.throwIfAborted();
        const last = manager.getBranch().findLast((entry) => entry.type === "compaction");
        if (last?.type !== "compaction") throw new AgentError("compaction_failed");
        return {
          sessionFile: storedSessionFile(dataDir, manager.getSessionFile() as string),
          summary: request.redact(last.summary),
          mechanical: !!(last.details as { mechanical?: boolean } | undefined)?.mechanical,
        };
      } finally {
        try {
          await accounting.drain();
        } finally {
          try {
            await session.waitForIdle();
          } finally {
            session.dispose();
          }
        }
      }
    },
  };
}
