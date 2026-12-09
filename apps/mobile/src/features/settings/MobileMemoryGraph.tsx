import {
  type MemoryGraphPage,
  memoryGraphLabel,
  memoryGraphLayout,
  memoryGraphPages,
  memoryGraphRadius,
  memoryGraphShown,
  memoryGraphTone,
} from "@pibot/client-core";
import type { MemoryGraphNode } from "@pibot/protocol";
import { useEffect, useMemo, useState } from "react";
import { ScrollView, Text, useWindowDimensions, View } from "react-native";
import Svg, { Circle, Ellipse, G, Line, Text as SvgText } from "react-native-svg";
import { useLinkState, useRuntime, useSharedText, useText } from "../../runtime/context.tsx";
import { avatarColor, useColors } from "../../theme/use-theme.ts";
import { Button } from "../../ui/controls.tsx";
import { useRemoteValue } from "../chat/controls/use-remote-value.ts";
import { Group, Note } from "./fields.tsx";

const collapsed = new Set<string>();

export function MobileMemoryGraph({ scope, ownerId }: { scope: "bot" | "group"; ownerId: string }) {
  const { selectedId } = useLinkState();
  return <GraphPane key={`${selectedId}:${scope}:${ownerId}`} scope={scope} ownerId={ownerId} />;
}

function GraphPane({ scope, ownerId }: { scope: "bot" | "group"; ownerId: string }) {
  const runtime = useRuntime();
  const t = useSharedText();
  const mobileText = useText();
  const colors = useColors();
  const window = useWindowDimensions();
  const [open, setOpen] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [node, setNode] = useState<MemoryGraphNode>();
  const graph = useRemoteValue(
    open ? `memory-graph:${scope}:${ownerId}` : undefined,
    async (signal) => {
      const nodes: MemoryGraphPage["nodes"] = [];
      const edges: MemoryGraphPage["edges"] = [];
      let semantic = false;
      let rebuilding = false;
      for await (const page of memoryGraphPages(
        (params) => runtime.call("memory.graph.list", params, signal),
        { scope, ownerId },
        signal,
      )) {
        nodes.push(...page.nodes);
        edges.push(...page.edges);
        semantic = page.semantic;
        rebuilding ||= page.rebuilding === true;
      }
      return { nodes, edges, semantic, rebuilding };
    },
    ["memory.changed", "groups.resources.changed"],
  );
  const detail = useRemoteValue(
    open && node ? `memory-note:${node.id}` : undefined,
    (signal) => runtime.call("memory.graph.detail", { scope, ownerId, id: node?.id ?? "" }, signal),
    ["memory.changed"],
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: Graph load is re-created on render and already checks the active scope.
  useEffect(() => {
    if (!open || !graph.value?.rebuilding || graph.action.error || !graph.online) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const check = async () => {
      try {
        const value = await runtime.call(
          "memory.graph.list",
          { scope, ownerId, nodesLimit: 0, edgesLimit: 0 },
          controller.signal,
        );
        if (controller.signal.aborted) return;
        if (value.rebuilding) timer = setTimeout(check, 1200);
        else void graph.load();
      } catch {
        if (!controller.signal.aborted) void graph.load();
      }
    };
    timer = setTimeout(check, 800);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [open, scope, ownerId, runtime, graph.value?.rebuilding, graph.action.error, graph.online]);
  const viewport = Math.max(280, Math.floor(window.width - 34));
  const width = Math.max(460, viewport);
  // Every resident note is drawn; past the limit only the best-connected reference notes are.
  const drawn = useMemo(
    () => memoryGraphShown(graph.value?.nodes ?? [], graph.value?.edges ?? []),
    [graph.value],
  );
  const layout = useMemo(() => memoryGraphLayout(drawn.nodes, width, collapsed), [drawn, width]);
  return (
    <Group>
      <View style={{ padding: 12, gap: 8 }}>
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
          <Button
            icon="memoryGraph"
            title={t(open ? "memoryGraph.list" : "memoryGraph.title")}
            onPress={() => {
              setOpen(!open);
              setNode(undefined);
            }}
          />
          {open && graph.value && !!graph.value.nodes.length && (
            <>
              <Button
                title={t("memoryGraph.zoomOut")}
                icon="minus"
                disabled={zoom <= 0.75}
                onPress={() => setZoom((value) => Math.max(0.75, value - 0.25))}
              />
              <Button
                title={t("memoryGraph.zoomIn")}
                icon="plus"
                disabled={zoom >= 2}
                onPress={() => setZoom((value) => Math.min(2, value + 0.25))}
              />
            </>
          )}
        </View>
        {open && (
          <>
            {!graph.online ? (
              <Note text={mobileText("sectionUnavailable")} />
            ) : graph.action.error ? (
              <>
                <Note text={t("memoryGraph.failed")} />
                <Button title={t("common.retry")} onPress={() => void graph.load()} />
              </>
            ) : !graph.value ? (
              <Note text={t("common.loading")} />
            ) : graph.value.nodes.length < 2 ? (
              <Note text={t("memoryGraph.empty")} />
            ) : (
              <ScrollView horizontal nestedScrollEnabled style={{ maxHeight: 390 }}>
                <ScrollView nestedScrollEnabled style={{ maxHeight: 390 }}>
                  <Svg
                    width={width * zoom}
                    height={layout.height * zoom}
                    viewBox={`0 0 ${width} ${layout.height}`}
                  >
                    {layout.groups.map((group) => (
                      <G key={group.id}>
                        <Ellipse
                          cx={group.x}
                          cy={group.y}
                          rx={group.rx}
                          ry={group.ry}
                          stroke={colors.b3}
                          strokeDasharray="3 4"
                          fill={colors.side}
                        />
                        <SvgText
                          x={group.x}
                          y={group.y - group.ry + 17}
                          textAnchor="middle"
                          fill={colors.text2}
                          fontSize={12}
                        >
                          {group.name}
                        </SvgText>
                      </G>
                    ))}
                    {drawn.edges.map((edge) => {
                      const a = layout.points.get(edge.sourceId);
                      const b = layout.points.get(edge.targetId);
                      if (!a || !b) return null;
                      return (
                        <Line
                          key={edge.id}
                          x1={a.x}
                          x2={b.x}
                          y1={a.y}
                          y2={b.y}
                          stroke={
                            edge.kind === "conflict"
                              ? colors.danger
                              : edge.kind === "semantic"
                                ? colors["avatar-blue"]
                                : colors.b3
                          }
                          strokeDasharray={
                            ["conflict", "semantic", "source"].includes(edge.kind)
                              ? "5 4"
                              : undefined
                          }
                          strokeWidth={2}
                        />
                      );
                    })}
                    {[...layout.points.values()].map((point) => {
                      const { node: item, x, y } = point;
                      return (
                        <G
                          key={item.id}
                          onPress={() => setNode(item)}
                          accessibilityLabel={item.label}
                          accessibilityRole="button"
                          accessible
                        >
                          <Circle
                            cx={x}
                            cy={y}
                            r={Math.max(12, memoryGraphRadius(item))}
                            fill={avatarColor(
                              colors,
                              item.memoryType ? memoryGraphTone[item.memoryType] : "blue",
                            )}
                            fillOpacity={item.reference ? 0.35 : 1}
                            stroke={
                              item.id === node?.id
                                ? colors.text
                                : item.reference
                                  ? avatarColor(
                                      colors,
                                      item.memoryType ? memoryGraphTone[item.memoryType] : "blue",
                                    )
                                  : colors.card
                            }
                            strokeDasharray={item.reference ? "3 2" : undefined}
                            strokeWidth={2}
                          />
                          <SvgText
                            x={x}
                            y={y + 25}
                            textAnchor="middle"
                            fill={colors.text}
                            fontSize={12}
                          >
                            {memoryGraphLabel(item.label, 13)}
                          </SvgText>
                        </G>
                      );
                    })}
                  </Svg>
                </ScrollView>
              </ScrollView>
            )}
            {drawn.hidden > 0 && (
              <Note text={t("memoryGraph.referenceHidden", { count: drawn.hidden })} />
            )}
            {graph.value && !graph.value.semantic && <Note text={t("memoryGraph.noSemantic")} />}
            {node &&
              (detail.value?.memory.id === node.id ? (
                <View style={{ padding: 8, gap: 4 }}>
                  <Text style={{ color: colors.text, fontSize: 16 }}>
                    {detail.value.memory.text}
                  </Text>
                  <Text style={{ color: colors.text2 }}>
                    {t("memoryGraph.usedCount", { count: node.usedCount })}
                  </Text>
                  {detail.value.related.slice(0, 4).map((item) => (
                    <Text key={item.id} style={{ color: colors.text2 }}>
                      {item.label}
                    </Text>
                  ))}
                </View>
              ) : detail.action.error ? (
                <>
                  <Note text={t("memoryGraph.detailFailed")} />
                  <Button title={t("common.retry")} onPress={() => void detail.load()} />
                </>
              ) : (
                <Note text={t("common.loading")} />
              ))}
          </>
        )}
      </View>
    </Group>
  );
}
