import { Methods } from "@pibot/protocol";
import { useRuntime } from "../../../runtime/context.tsx";
import { useCachedValue } from "../../../runtime/use-cached-value.ts";

export function useRunReceipt(runId: string | undefined) {
  const runtime = useRuntime();
  const receipt = useCachedValue(
    runId ? `receipt:${runId}` : undefined,
    Methods["runs.receipt"].result,
    (signal) =>
      runId
        ? runtime.call("runs.receipt", { runId }, signal, 30_000)
        : Promise.reject(new Error("missing run")),
  );
  return receipt.value?.runId === runId ? receipt.value : undefined;
}
