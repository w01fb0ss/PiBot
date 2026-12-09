import { arch, platform, totalmem } from "node:os";
import type { CapabilityContext } from "@pibot/brain/kit";
import { type KernelMethodResults, RpcError, RpcErrorCodes } from "@pibot/protocol-base";
import { AuditRepo, BotsRepo, SettingsRepo, transaction } from "@pibot/storage";
import { createMemoryOllamaHttp } from "./memory-ollama-http.ts";
import { memoryOllamaModel, setMemoryOllamaModel } from "./memory-ollama-preference.ts";

type Status = KernelMethodResults["memory.localModel.status"];

export function registerMemoryLocalModel(ctx: CapabilityContext, http = createMemoryOllamaHttp()) {
  const settings = new SettingsRepo(ctx.db);
  const audit = new AuditRepo(ctx.db, ctx.redactor);
  const main = () => new BotsRepo(ctx.db).getMain()?.id ?? "";
  const compact = totalmem() < 8 * 1024 ** 3 || (platform() === "darwin" && arch() === "x64");
  const recommendation = compact ? "qwen2.5:1.5b" : "qwen3:4b";
  const bytes = compact ? 986000000 : 2500000000;
  const common = { bytes, compact };
  let work: { abort: AbortController; done: Promise<void> } | undefined;
  let progress = 0;
  let failed = false;

  function record(reason: string, model?: string) {
    audit.append({
      botId: main(),
      kind: "memory.changed",
      summary: "Local memory model",
      detail: { actor: "user", reasonCode: reason, ...(model ? { target: model } : {}) },
    });
  }
  function configure(name: string) {
    transaction(ctx.db, () => {
      if (!settings.get().memoryDreamLocalOnly)
        throw new RpcError(RpcErrorCodes.invalidParams, "memory_local_only_disabled");
      setMemoryOllamaModel(ctx.db, name);
      record("memory_ollama_configured", name);
    });
  }
  async function detect(signal: AbortSignal): Promise<Status> {
    if (work) return { state: "downloading", model: recommendation, progress, ...common };
    const { auxiliaryModel, defaultModel } = settings.get();
    const stored = memoryOllamaModel(ctx.db);
    const legacy = [auxiliaryModel, defaultModel]
      .filter((value) => value?.provider === "ollama")
      .flatMap((value) => (value ? [value.id, `${value.id}:latest`] : []));
    const preferred = stored ? [stored, ...legacy] : legacy;
    const inventory = await http.inventory(signal, [...preferred, recommendation]);
    if (inventory.state !== "online") {
      const app = await ctx.host.memoryOllama?.({ action: "detect" }, signal);
      return {
        state: app === "installed" ? "stopped" : "missing",
        model: recommendation,
        ...common,
      };
    }
    const ready = preferred.find((name) => inventory.models.includes(name));
    if (ready) return { state: "ready", model: ready, ...common };
    const available = inventory.models.includes(recommendation)
      ? recommendation
      : inventory.models[0];
    if (available) return { state: "configure", model: available, ...common };
    return { state: failed ? "failed" : "no_model", model: recommendation, ...common };
  }
  const desktop = (origin: string | undefined) => {
    if (origin !== "desktop")
      throw new RpcError(RpcErrorCodes.invalidParams, "memory_local_model_unavailable");
  };
  ctx.rpc.handle("memory.localModel.status", (_, { signal, origin }) => {
    desktop(origin?.origin);
    return detect(signal);
  });
  ctx.rpc.handle("memory.localModel.configure", async (_, { signal, origin }) => {
    desktop(origin?.origin);
    const state = await detect(signal);
    if ((state.state !== "configure" && state.state !== "ready") || !state.model)
      throw new RpcError(RpcErrorCodes.invalidParams, "memory_local_model_unavailable");
    configure(state.model);
    return { ok: true };
  });
  ctx.rpc.handle("memory.localModel.open", async (_, { signal, origin }) => {
    desktop(origin?.origin);
    record("memory_ollama_open");
    if ((await ctx.host.memoryOllama?.({ action: "open" }, signal)) !== "opened")
      throw new RpcError(RpcErrorCodes.invalidParams, "memory_ollama_open_failed");
    return { ok: true };
  });
  ctx.rpc.handle("memory.localModel.help", async (_, { signal, origin }) => {
    desktop(origin?.origin);
    if (!ctx.host.openExternal)
      throw new RpcError(RpcErrorCodes.invalidParams, "memory_ollama_help_unavailable");
    const os = platform() === "darwin" ? "mac" : platform() === "win32" ? "windows" : "linux";
    record("memory_ollama_download_help");
    await ctx.host.openExternal(`https://ollama.com/download/${os}`, signal);
    return { ok: true };
  });
  ctx.rpc.handle("memory.localModel.download", async ({ model }, { signal, origin }) => {
    desktop(origin?.origin);
    const current = await detect(signal);
    if (work) throw new RpcError(RpcErrorCodes.busy, "memory_ollama_download_running");
    if (
      model !== recommendation ||
      !settings.get().memoryDreamLocalOnly ||
      (current.state !== "no_model" && current.state !== "failed")
    )
      throw new RpcError(RpcErrorCodes.invalidParams, "memory_ollama_download_unavailable");
    record("memory_ollama_download_approved", model);
    const abort = new AbortController();
    const download = AbortSignal.any([abort.signal, AbortSignal.timeout(30 * 60_000)]);
    progress = 0;
    failed = false;
    const done = (async () => {
      try {
        await http.pull(model, bytes, download, (ratio) => {
          progress = ratio;
        });
        const inventory = await http.inventory(download, [model]);
        if (inventory.state !== "online" || !inventory.models.includes(model))
          throw new Error("memory_ollama_model_unverified");
        if (settings.get().memoryDreamLocalOnly) configure(model);
        record("memory_ollama_download_finished", model);
      } catch {
        failed = !abort.signal.aborted;
        record(
          failed ? "memory_ollama_download_failed" : "memory_ollama_download_cancelled",
          model,
        );
      }
    })()
      .catch(() => {
        // The model remains unconfigured when storage or the audit log cannot be written.
        failed = true;
        ctx.logger.warn("memory_ollama_storage_unavailable");
      })
      .finally(() => {
        if (work?.abort === abort) work = undefined;
      });
    work = { abort, done };
    return { ok: true };
  });
  ctx.rpc.handle("memory.localModel.cancel", async (_, { origin }) => {
    desktop(origin?.origin);
    work?.abort.abort();
    return { ok: true };
  });
  return async () => {
    work?.abort.abort();
    await work?.done;
  };
}
