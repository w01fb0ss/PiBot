import { type MemoryGraphPage, memoryGraphPages } from "@pibot/client-core";
import type { MethodParams, MethodResults } from "@pibot/protocol";
import { useRpc, useRpcEvent } from "@pibot/renderer-kit";
import { useCallback, useEffect, useState } from "react";

export type GraphSelection = Pick<MethodParams["memory.graph.list"], "scope" | "ownerId">;
type GraphData = Pick<MemoryGraphPage, "nodes" | "edges" | "semantic" | "rebuilding">;

export function useMemoryGraph(selection: GraphSelection) {
  const { peer } = useRpc();
  const { scope, ownerId } = selection;
  const [data, setData] = useState<GraphData>();
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [revision, setRevision] = useState(0);
  const [catalog, setCatalog] = useState<MethodResults["memory.catalog"]>([]);
  const refresh = useCallback(() => setRevision((value) => value + 1), []);
  useRpcEvent("memory.changed", refresh);

  useEffect(() => {
    if (!peer) return;
    const controller = new AbortController();
    const signal = controller.signal;
    void (async () => {
      try {
        const rows: MethodResults["memory.catalog"] = [];
        let after: string | undefined;
        do {
          const page = await peer.call("memory.catalog", { after }, { signal });
          rows.push(...page);
          const last = page.at(-1);
          const next = last && page.length === 50 ? `${last.scope}:${last.ownerId}` : undefined;
          if (next === after) break;
          after = next;
        } while (after);
        if (!signal.aborted) setCatalog(rows);
      } catch {
        // The graph remains available as an all-notebooks view if scope names fail to load.
      }
    })();
    return () => controller.abort();
  }, [peer]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: Refresh reloads the same graph after a memory mutation.
  useEffect(() => {
    setData(undefined);
    setFailed(false);
    setLoading(!!peer);
    if (!peer) {
      setFailed(true);
      return;
    }
    const controller = new AbortController();
    const signal = controller.signal;
    void (async () => {
      try {
        const nodes = new Map<string, GraphData["nodes"][number]>();
        const edges = new Map<string, GraphData["edges"][number]>();
        let rebuilding = false;
        for await (const page of memoryGraphPages(
          (params) => peer.call("memory.graph.list", params, { signal }),
          { scope, ownerId },
          signal,
        )) {
          signal.throwIfAborted();
          for (const node of page.nodes) nodes.set(node.id, node);
          for (const edge of page.edges) edges.set(edge.id, edge);
          rebuilding ||= page.rebuilding === true;
          setData({
            nodes: [...nodes.values()],
            edges: [...edges.values()],
            semantic: page.semantic,
            rebuilding,
          });
          await new Promise<void>((resolve) => setTimeout(resolve, 0));
        }
      } catch {
        if (!signal.aborted) setFailed(true);
      } finally {
        if (!signal.aborted) setLoading(false);
      }
    })();
    return () => controller.abort();
  }, [peer, scope, ownerId, revision]);
  useEffect(() => {
    if (!peer || !data?.rebuilding || loading || failed) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const check = async () => {
      const { signal } = controller;
      try {
        const state = await peer.call(
          "memory.graph.list",
          { scope, ownerId, nodesLimit: 0, edgesLimit: 0 },
          { signal },
        );
        if (!signal.aborted) {
          if (state.rebuilding) timer = setTimeout(check, 1000);
          else refresh();
        }
      } catch {
        if (!signal.aborted) setFailed(true);
      }
    };
    timer = setTimeout(check, 500);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [peer, data?.rebuilding, loading, failed, scope, ownerId, refresh]);
  return { data, catalog, loading, failed, refresh, revision };
}
