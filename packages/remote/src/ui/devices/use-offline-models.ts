import { type MethodParams, RpcError, RpcErrorCodes } from "@pibot/protocol";
import type { OfflineDeviceView } from "@pibot/remote-contract";
import { isKeychainError, useRpc, useRpcEvent } from "@pibot/renderer-kit";
import { useCallback, useEffect, useRef, useState } from "react";

/** One phone's offline models and Bots on the computer's Devices page. */
export function useOfflineModels(deviceId: string) {
  const { peer } = useRpc();
  const [view, setView] = useState<OfflineDeviceView>();
  const [failed, setFailed] = useState<false | "failed" | "keychain">(false);
  const [saving, setSaving] = useState(false);
  const [saveFailed, setSaveFailed] = useState<false | "failed" | "keychain">(false);
  const lastWrite = useRef<MethodParams["remote.offline.set"] | undefined>(undefined);
  const lifetime = useRef<AbortController>(undefined);
  const read = useRef<{ owner: AbortController; refresh: boolean }>(undefined);
  const timedOut = useRef<AbortController>(undefined);
  const load = useCallback(
    async function load(): Promise<void> {
      const owner = lifetime.current;
      // Change events can arrive during a read; cancelling the local wait would not stop the brain's
      // catalog work, so keep just one request in flight for this page lifetime.
      if (!peer || !owner || owner.signal.aborted || read.current?.owner === owner) return;
      const request = { owner, refresh: false };
      read.current = request;
      const timeout = AbortSignal.timeout(15_000);
      let succeeded = false;
      try {
        const next = await peer.call(
          "remote.offline.get",
          { deviceId },
          {
            signal: AbortSignal.any([owner.signal, timeout]),
          },
        );
        if (owner.signal.aborted) return;
        timedOut.current = undefined;
        setView(next);
        setFailed(false);
        succeeded = true;
      } catch (error) {
        if (!owner.signal.aborted) {
          if (
            timeout.aborted ||
            (error instanceof RpcError && error.code === RpcErrorCodes.timeout)
          )
            timedOut.current = owner;
          setFailed(isKeychainError(error) ? "keychain" : "failed");
        }
      } finally {
        if (read.current === request) {
          read.current = undefined;
          // Preserve changes that arrived during a successful read without overlapping requests.
          if (succeeded && request.refresh) void load();
        }
      }
    },
    [peer, deviceId],
  );
  useEffect(() => {
    const owner = new AbortController();
    lifetime.current = owner;
    lastWrite.current = undefined;
    timedOut.current = undefined;
    setView(undefined);
    void load();
    return () => owner.abort();
  }, [load]);
  // A Bot's model or a provider key changed: what the phone can use may have changed with it.
  // After a timeout, only an explicit retry (or opening another page) should restart the read:
  // late change events from the timed-out work must not keep the brain busy indefinitely.
  const refresh = () => {
    const owner = lifetime.current;
    if (timedOut.current === owner) return;
    if (read.current && read.current.owner === owner) {
      read.current.refresh = true;
      return;
    }
    void load();
  };
  useRpcEvent("bots.changed", refresh);
  useRpcEvent("providers.changed", refresh);
  // One write at a time; the answer is the new view, so nothing is guessed on the page.
  const write = async (params: MethodParams["remote.offline.set"]) => {
    const owner = lifetime.current;
    if (!peer || !owner || saving) return false;
    setSaving(true);
    setSaveFailed(false);
    try {
      const next = await peer.call("remote.offline.set", params, { signal: owner.signal });
      if (!owner.signal.aborted) {
        lastWrite.current = undefined;
        setView(next);
      }
      return true;
    } catch (error) {
      if (!owner.signal.aborted) {
        const keychain = isKeychainError(error);
        lastWrite.current = keychain ? params : undefined;
        setSaveFailed(keychain ? "keychain" : "failed");
        void load();
      }
      return false;
    } finally {
      if (!owner.signal.aborted) setSaving(false);
    }
  };
  return {
    view,
    failed,
    saving,
    saveFailed,
    reload: load,
    retrySave: () => {
      const params = lastWrite.current;
      return params ? write(params) : load();
    },
    setBot: (botId: string, offline: boolean) => write({ deviceId, bot: { botId, offline } }),
  };
}
