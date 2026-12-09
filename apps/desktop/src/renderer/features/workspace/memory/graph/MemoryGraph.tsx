import {
  memoryGraphEdgeKinds,
  memoryGraphShown,
  memoryGraphTone,
  memoryGraphTypes,
} from "@pibot/client-core";
import type { MemoryGraphEdge, MemoryGraphNode } from "@pibot/protocol";
import { useT } from "@pibot/renderer-kit";
import { Button } from "@pibot/ui";
import { useMemo, useState } from "react";
import { MemoryGraphDetail } from "./MemoryGraphDetail.tsx";
import { MemoryGraphPlot } from "./MemoryGraphPlot.tsx";
import styles from "./memory-graph.module.css";
import { type GraphSelection, useMemoryGraph } from "./use-memory-graph.ts";

const noNodes: MemoryGraphNode[] = [];
const noEdges: MemoryGraphEdge[] = [];

export function MemoryGraph() {
  const t = useT();
  const [scope, setScope] = useState<GraphSelection>({ scope: "all" });
  const [selected, setSelected] = useState<{ node: MemoryGraphNode; edge?: MemoryGraphEdge }>();
  const [disabled, setDisabled] = useState<Set<string>>(() => new Set());
  const { data, catalog, loading, failed, refresh, revision } = useMemoryGraph(scope);
  const nodes = data?.nodes ?? noNodes;
  const edges = data?.edges ?? noEdges;
  const groups = new Set(nodes.flatMap((node) => (node.community ? [node.community.id] : [])));
  // Every resident note is drawn; past the limit only the best-connected reference notes are.
  const drawn = useMemo(() => {
    const filtered = nodes.filter(
      (node) =>
        !disabled.has(node.memoryType ?? "semantic") &&
        !(node.reference && disabled.has("reference")),
    );
    const ids = new Set(filtered.map((node) => node.id));
    return memoryGraphShown(
      filtered,
      edges.filter(
        (edge) => !disabled.has(edge.kind) && ids.has(edge.sourceId) && ids.has(edge.targetId),
      ),
    );
  }, [nodes, edges, disabled]);
  const shownNodes = drawn.nodes;
  const shownEdges = drawn.edges;
  const hasReference = nodes.some((node) => node.reference);
  const toggle = (kind: string) => {
    setDisabled((before) => {
      const after = new Set(before);
      if (!after.delete(kind)) after.add(kind);
      return after;
    });
  };

  return (
    <section className={styles.graph} aria-label={t("memoryGraph.title")}>
      <div className={styles.toolbar}>
        <div className={styles.filters}>
          {memoryGraphTypes.map((type) => (
            <Button
              key={type}
              variant="pill"
              aria-pressed={!disabled.has(type)}
              onClick={() => toggle(type)}
            >
              <span className={styles.dot} data-tone={memoryGraphTone[type]} />
              {t(type === "semantic" ? "memoryGraph.fact" : `memoryGraph.${type}`)}
            </Button>
          ))}
          {hasReference && (
            <Button
              variant="pill"
              aria-pressed={!disabled.has("reference")}
              title={t("memorySettings.referenceHint")}
              onClick={() => toggle("reference")}
            >
              <span className={styles.dot} data-tone="blue" data-reference />
              {t("memoryGraph.reference")}
            </Button>
          )}
        </div>
        <div className={styles.filters}>
          {memoryGraphEdgeKinds.map((kind) => (
            <Button
              key={kind}
              variant="pill"
              aria-pressed={!disabled.has(kind)}
              onClick={() => toggle(kind)}
            >
              <svg
                className={styles.connection}
                data-kind={kind}
                aria-hidden="true"
                width="17"
                height="10"
              >
                <line className={styles.line} x1="0" x2="17" y1="5" y2="5" />
              </svg>
              {t(`memoryGraph.${kind}`)}
            </Button>
          ))}
        </div>
        <div className={styles.scope}>
          <select
            aria-label={t("memoryGraph.aboutYou")}
            value={scope.scope === "all" ? "" : `${scope.scope}:${scope.ownerId}`}
            onChange={(event) => {
              const key = event.currentTarget.value;
              const owner = catalog.find((entry) => `${entry.scope}:${entry.ownerId}` === key);
              setScope(owner ? { scope: owner.scope, ownerId: owner.ownerId } : { scope: "all" });
              setSelected(undefined);
            }}
          >
            <option value="">{t("memoryGraph.all")}</option>
            {catalog
              .filter((entry) => !entry.archived)
              .map((entry) => (
                <option
                  key={`${entry.scope}:${entry.ownerId}`}
                  value={`${entry.scope}:${entry.ownerId}`}
                >
                  {entry.scope === "user" ? t("memoryGraph.aboutYou") : entry.name}
                </option>
              ))}
          </select>
          {t("memoryGraph.count", { notes: nodes.length, groups: groups.size })}
        </div>
      </div>
      <div className={styles.stage} aria-busy={loading || undefined}>
        {loading && !nodes.length && (
          <p className={styles.message} role="status">
            {t("common.loading")}
          </p>
        )}
        {!failed && !loading && nodes.length < 2 && (
          <p className={styles.message}>{t("memoryGraph.empty")}</p>
        )}
        {!loading && nodes.length >= 2 && shownNodes.length === 0 && (
          <p className={styles.message}>{t("memoryGraph.filteredEmpty")}</p>
        )}
        {failed && (
          <p className={styles.message} role="alert">
            {t("memoryGraph.failed")}{" "}
            <Button variant="pill" onClick={refresh}>
              {t("common.retry")}
            </Button>
          </p>
        )}
        {shownNodes.length > 0 && (
          <MemoryGraphPlot
            nodes={shownNodes}
            edges={shownEdges}
            selected={selected?.node.id}
            select={(node) => setSelected({ node })}
            selectConflict={(node, edge) => setSelected({ node, edge })}
          />
        )}
        {selected && (
          <MemoryGraphDetail
            key={selected.node.id}
            node={selected.node}
            initialEdge={selected.edge}
            revision={revision}
            onChange={refresh}
            close={() => setSelected(undefined)}
            select={(node) => setSelected({ node })}
          />
        )}
      </div>
      {drawn.hidden > 0 && (
        <p className={styles.footnote}>
          {t("memoryGraph.referenceHidden", { count: drawn.hidden })}
        </p>
      )}
      {data && !data.semantic && <p className={styles.footnote}>{t("memoryGraph.noSemantic")}</p>}
    </section>
  );
}
