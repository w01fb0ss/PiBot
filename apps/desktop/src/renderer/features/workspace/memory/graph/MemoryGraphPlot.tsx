// biome-ignore-all lint/a11y/useSemanticElements: The interactive SVG elements need explicit roles and keyboard handlers.
import {
  memoryGraphLabel,
  memoryGraphLayout,
  memoryGraphRadius,
  memoryGraphTone,
} from "@pibot/client-core";
import type { MemoryGraphEdge, MemoryGraphNode } from "@pibot/protocol";
import { useT } from "@pibot/renderer-kit";
import { type KeyboardEvent, useEffect, useMemo, useRef, useState } from "react";
import styles from "./memory-graph.module.css";

export function graphTone(node: MemoryGraphNode) {
  return node.memoryType ? memoryGraphTone[node.memoryType] : "blue";
}

function graphKey(event: KeyboardEvent, action: () => void) {
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    action();
  }
}

export function MemoryGraphPlot({
  nodes,
  edges,
  selected,
  select,
  selectConflict,
}: {
  nodes: readonly MemoryGraphNode[];
  edges: readonly MemoryGraphEdge[];
  selected: string | undefined;
  select(node: MemoryGraphNode): void;
  selectConflict(node: MemoryGraphNode, edge: MemoryGraphEdge): void;
}) {
  const t = useT();
  const host = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(900);
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  useEffect(() => {
    const target = host.current;
    if (!target) return;
    const observer = new ResizeObserver(([item]) => {
      if (item) setWidth(Math.max(320, Math.floor(item.contentRect.width)));
    });
    observer.observe(target);
    return () => observer.disconnect();
  }, []);
  const { points, groups, height } = useMemo(
    () => memoryGraphLayout(nodes, width, collapsed),
    [nodes, width, collapsed],
  );
  const direct = useMemo(() => {
    if (!selected) return undefined;
    const result = new Set([selected]);
    for (const edge of edges) {
      if (edge.sourceId === selected) result.add(edge.targetId);
      if (edge.targetId === selected) result.add(edge.sourceId);
    }
    return result;
  }, [selected, edges]);

  return (
    <div ref={host} className={styles.plotScroll}>
      <svg
        className={styles.plot}
        width={width}
        height={height}
        role="group"
        aria-label={t("memoryGraph.title")}
      >
        {groups.map((group) => {
          const folded = collapsed.has(group.id);
          const toggle = () => {
            setCollapsed((before) => {
              const after = new Set(before);
              if (!after.delete(group.id)) after.add(group.id);
              return after;
            });
          };
          return (
            <g key={group.id}>
              <ellipse
                className={styles.community}
                cx={group.x}
                cy={group.y}
                rx={group.rx}
                ry={group.ry}
              />
              <text
                className={styles.communityLabel}
                role="button"
                tabIndex={0}
                aria-expanded={!folded}
                x={group.x}
                y={group.y - group.ry + 17}
                onClick={toggle}
                onKeyDown={(event) => graphKey(event, toggle)}
              >
                {memoryGraphLabel(group.name, Math.max(9, Math.floor(group.rx / 4)))}
                {folded ? ` (+${group.count})` : ""}
              </text>
            </g>
          );
        })}
        {edges.map((edge) => {
          const source = points.get(edge.sourceId);
          const target = points.get(edge.targetId);
          if (!source || !target) return null;
          const opacity = !selected || [edge.sourceId, edge.targetId].includes(selected) ? 1 : 0.17;
          const geometry = { x1: source.x, x2: target.x, y1: source.y, y2: target.y };
          const open = () => selectConflict(source.node, edge);
          return (
            <g key={edge.id} opacity={opacity} className={styles.connection} data-kind={edge.kind}>
              <line {...geometry} className={styles.line} />
              {edge.kind === "conflict" && (
                <line
                  {...geometry}
                  className={styles.edgeHit}
                  role="button"
                  tabIndex={0}
                  aria-label={`${t("memoryGraph.conflict")}. ${source.node.label} / ${target.node.label}`}
                  onClick={open}
                  onKeyDown={(event) => graphKey(event, open)}
                />
              )}
            </g>
          );
        })}
        {[...points.values()].map(({ node, x, y }) => {
          const radius = memoryGraphRadius(node);
          const active = selected === node.id;
          const open = () => select(node);
          return (
            <g
              key={node.id}
              className={styles.node}
              data-tone={graphTone(node)}
              data-reference={node.reference || undefined}
              data-active={active || undefined}
              opacity={direct && !direct.has(node.id) ? 0.3 : 1}
              role="button"
              tabIndex={0}
              aria-label={node.label}
              aria-pressed={active}
              onClick={open}
              onKeyDown={(event) => graphKey(event, open)}
              transform={`translate(${x}, ${y})`}
            >
              <title>
                {node.reference ? `${node.label} · ${t("memoryGraph.reference")}` : node.label}
              </title>
              <circle r={radius} />
              <text y={radius + 14}>{memoryGraphLabel(node.label, 13)}</text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
