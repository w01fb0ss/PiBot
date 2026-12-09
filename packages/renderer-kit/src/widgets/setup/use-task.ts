import { useLayoutEffect, useRef, useState } from "react";
import { useRpc } from "../../rpc/context.ts";
import { useT } from "../../settings/context.ts";
import { isKeychainError, isKeychainErrorKey, isKeychainTimeoutError } from "../keychain-error.ts";
import { SetupError } from "./setup-error.ts";

export function useTask(scope?: unknown) {
  const t = useT();
  const { peer } = useRpc();
  const lifetime = useRef({ peer, scope, active: true, locked: false });
  if (lifetime.current.peer !== peer || lifetime.current.scope !== scope)
    lifetime.current = { peer, scope, active: true, locked: false };
  const owner = lifetime.current;
  const current = () => owner.active && lifetime.current === owner;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Parameters<typeof t>[0]>();
  const [blocked, setBlocked] = useState(false);
  const [success, setSuccess] = useState<string>();
  const lastAction = useRef<(() => Promise<void>) | undefined>(undefined);
  useLayoutEffect(() => {
    owner.active = true;
    lastAction.current = undefined;
    setBusy(false);
    setError(undefined);
    setSuccess(undefined);
    setBlocked(false);
    return () => {
      owner.active = false;
      lastAction.current = undefined;
    };
  }, [owner]);
  async function run(action: () => Promise<void>) {
    if (!current() || owner.locked) return;
    owner.locked = true;
    setBusy(true);
    setError(undefined);
    setSuccess(undefined);
    try {
      await action();
      lastAction.current = undefined;
      if (current()) setBlocked(false);
    } catch (failure) {
      if (!current()) return;
      const key =
        failure instanceof SetupError
          ? failure.key
          : isKeychainTimeoutError(failure)
            ? "models.secretStoreTimeout"
            : isKeychainError(failure)
              ? "models.secretStoreTemporary"
              : "setup.failed";
      // Only retain the action for one-click retry when a keychain failure interrupted it;
      // release it immediately on success, another run, or unmount.
      lastAction.current = isKeychainErrorKey(key) ? action : undefined;
      setError(key);
    } finally {
      owner.locked = false;
      if (current()) setBusy(false);
    }
  }
  function retry() {
    const action = lastAction.current;
    if (!action) return;
    setBlocked(false);
    void run(action);
  }
  return {
    busy,
    isBusy: () => owner.locked,
    blocked,
    error: error ? t(error) : undefined,
    /** The untranslated key, for a caller that offers a next step for one kind of failure. */
    errorKey: error,
    success,
    setSuccess: (value: string) => {
      if (current()) setSuccess(value);
    },
    run,
    ...(lastAction.current ? { retry } : {}),
  };
}
