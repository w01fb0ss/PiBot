import type { Memory, MemoryGraphEdge, MemoryGraphNode, MethodResults } from "@pibot/protocol";
import { useRpc, useSettings, useTask } from "@pibot/renderer-kit";
import { Button, CloseButton } from "@pibot/ui";
import { useEffect, useRef, useState } from "react";
import { MemoryDetails } from "../settings/MemoryDetails.tsx";
import { graphTone } from "./MemoryGraphPlot.tsx";
import styles from "./memory-graph.module.css";

type Detail = MethodResults["memory.graph.detail"];
type Action = "edit" | "merge" | "archive" | "rename";

export function MemoryGraphDetail({
  node,
  initialEdge,
  revision,
  onChange,
  close,
  select,
}: {
  node: MemoryGraphNode;
  initialEdge?: MemoryGraphEdge;
  revision: number;
  onChange(): void;
  close(): void;
  select(node: MemoryGraphNode): void;
}) {
  const { peer } = useRpc();
  const { t, language } = useSettings();
  const task = useTask();
  const lifetime = useRef<AbortController>(null);
  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    return () => controller.abort();
  }, []);
  const [data, setData] = useState<Detail>();
  const [failed, setFailed] = useState(false);
  const [form, setForm] = useState<Action>();
  const [before, setBefore] = useState<Memory>();
  const [mergeCandidate, setMergeCandidate] = useState<Memory>();
  const [draft, setDraft] = useState("");
  const [undo, setUndo] = useState<string>();
  const { id, scope, ownerId } = node;
  const owner = { scope, ownerId };
  // biome-ignore lint/correctness/useExhaustiveDependencies: Memory edits can change the graph detail without changing its identity.
  useEffect(() => {
    if (!peer) {
      setFailed(true);
      return;
    }
    const controller = new AbortController();
    setFailed(false);
    void peer
      .call("memory.graph.detail", { scope, ownerId, id }, { signal: controller.signal })
      .then((value) => {
        if (!controller.signal.aborted) setData(value);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [peer, scope, ownerId, id, revision]);

  const related = new Map(data?.related.map((item) => [item.id, item]));
  const links = (data?.edges ?? []).flatMap((edge) => {
    const value = related.get(edge.sourceId === id ? edge.targetId : edge.sourceId);
    return value ? [{ edge, node: value }] : [];
  });
  const conflict =
    links.find(({ edge }) => edge.id === initialEdge?.id) ??
    links.find(({ edge }) => edge.kind === "conflict");
  const duplicate = links.find(
    (link) =>
      (link.edge.kind === "semantic" || link.edge.kind === "lexical") &&
      !link.node.archived &&
      !links.some((other) => other.edge.kind === "conflict" && other.node.id === link.node.id),
  );
  const edit = (action: Action) => {
    if (!data || !peer) return;
    const memory = data.memory;
    setBefore(memory);
    setDraft(action === "rename" ? (data.community?.name ?? "") : memory.text);
    if (action === "merge" && duplicate) {
      setMergeCandidate(undefined);
      void task.run(async () => {
        const signal = lifetime.current?.signal;
        const target = await peer.call(
          "memory.graph.detail",
          { ...owner, id: duplicate.node.id },
          { signal },
        );
        setMergeCandidate(target.memory);
        setForm(action);
      });
    } else setForm(action);
  };
  const save = () => {
    if (!data || !peer || !before) return;
    void task.run(async () => {
      const signal = lifetime.current?.signal;
      if (form === "merge" && mergeCandidate) {
        const result = await peer.call(
          "memory.graph.merge",
          { ...owner, keep: before, archive: mergeCandidate, confirmed: true },
          { signal },
        );
        setUndo(result.proposalId);
      } else if (form === "rename" && data.community) {
        await peer.call(
          "memory.graph.rename",
          { ...owner, id: data.community.id, name: draft },
          { signal },
        );
      } else if (form === "archive" || form === "edit") {
        const change =
          form === "archive"
            ? { action: "archive" as const, id, expected: before, archived: true }
            : {
                action: "update" as const,
                id,
                expected: before,
                text: draft.trim(),
                category: before.category,
              };
        await peer.call("memory.manage", { ...owner, confirmed: true, change }, { signal });
      }
      setForm(undefined);
      onChange();
    });
  };
  const moveLayer = () => {
    if (!data || !peer) return;
    const memory = data.memory;
    const layer = memory.layer === "reference" ? ("resident" as const) : ("reference" as const);
    void task.run(async () => {
      const signal = lifetime.current?.signal;
      await peer.call(
        "memory.manage",
        { ...owner, confirmed: true, change: { action: "layer", id, expected: memory, layer } },
        { signal },
      );
      onChange();
    });
  };
  const keep = () => {
    if (!peer || !conflict?.edge.proposalId) return;
    const proposalId = conflict.edge.proposalId;
    void task.run(async () => {
      const signal = lifetime.current?.signal;
      await peer.call(
        "memory.graph.keep",
        { ...owner, id, otherId: conflict.node.id, proposalId },
        { signal },
      );
      onChange();
    });
  };

  return (
    <aside className={styles.detail} aria-label={node.label}>
      <header className={styles.detailHeader}>
        <h2>
          <span className={styles.dot} data-tone={graphTone(node)} />
          {node.label}
        </h2>
        <CloseButton label={t("appMenu.close")} onClick={close} />
      </header>
      {!data && !failed && <p role="status">{t("common.loading")}</p>}
      {failed && (
        <p role="alert">
          {t("memoryGraph.detailFailed")}{" "}
          <Button variant="pill" onClick={onChange}>
            {t("common.retry")}
          </Button>
        </p>
      )}
      {data && (
        <>
          <p>{data.memory.text !== node.label ? data.memory.text : null}</p>
          <dl>
            <dt>{t("memoryGraph.type")}</dt>
            <dd>
              {t(
                data.memory.memoryType === "semantic" || !data.memory.memoryType
                  ? "memoryGraph.fact"
                  : `memoryGraph.${data.memory.memoryType}`,
              )}
              {data.memory.layer === "reference" && ` · ${t("memoryGraph.reference")}`}
            </dd>
            <dt>{t("memoryGraph.used")}</dt>
            <dd>
              {t("memoryGraph.usedCount", { count: node.usedCount })}
              {node.lastUsedAt
                ? ` · ${t("memoryGraph.lastUsed", { date: new Date(node.lastUsedAt).toLocaleString(language) })}`
                : ""}
            </dd>
            {links.slice(0, 6).map((link) => (
              <div key={link.edge.id} style={{ display: "contents" }}>
                <dt>{t(`memoryGraph.${link.edge.kind}`)}</dt>
                <dd>
                  <button
                    className={`${styles.relation} ${link.edge.kind === "conflict" ? styles.danger : ""}`}
                    type="button"
                    onClick={() => select(link.node)}
                  >
                    {link.node.label}
                  </button>
                </dd>
              </div>
            ))}
          </dl>
          <details>
            <summary>{t("memoryGraph.history")}</summary>
            <MemoryDetails owner={owner} id={id} />
          </details>
          {conflict && <p className={styles.notice}>{t("memoryGraph.keepHint")}</p>}
          <div className={styles.actions}>
            {conflict?.edge.proposalId && (
              <Button variant="pill" onClick={keep} disabled={task.busy}>
                {t("memoryGraph.keep")}
              </Button>
            )}
            {duplicate && scope !== "project" && !data.memory.archivedAt && (
              <Button variant="pill" onClick={() => edit("merge")} disabled={task.busy}>
                {t("memoryGraph.merge")}
              </Button>
            )}
            <Button variant="pill" onClick={() => edit("edit")} disabled={task.busy}>
              {t("memorySettings.edit")}
            </Button>
            {!data.memory.archivedAt && (
              <Button variant="pill" onClick={moveLayer} disabled={task.busy}>
                {t(
                  data.memory.layer === "reference"
                    ? "memorySettings.makeResident"
                    : "memorySettings.makeReference",
                )}
              </Button>
            )}
            {!data.memory.archivedAt && (
              <Button variant="pill" onClick={() => edit("archive")} disabled={task.busy}>
                {t("memoryGraph.archive")}
              </Button>
            )}
            {data.community && (
              <Button variant="pill" onClick={() => edit("rename")} disabled={task.busy}>
                {t("memoryGraph.rename")}
              </Button>
            )}
            {undo && (
              <Button
                variant="pill"
                disabled={task.busy}
                onClick={() =>
                  void task.run(async () => {
                    const signal = lifetime.current?.signal;
                    await peer?.call(
                      "memory.resolve",
                      { proposalId: undo, accept: false },
                      { signal },
                    );
                    setUndo(undefined);
                    onChange();
                  })
                }
              >
                {t("memoryGraph.undo")}
              </Button>
            )}
          </div>
          {form && (
            <div className={styles.confirmation}>
              {form === "edit" && (
                <label>
                  {t("memorySettings.text")}
                  <textarea
                    rows={3}
                    value={draft}
                    onChange={(event) => setDraft(event.currentTarget.value)}
                  />
                </label>
              )}
              {form === "rename" && (
                <label>
                  {t("memoryGraph.groupName")}
                  <input
                    maxLength={160}
                    value={draft}
                    onChange={(event) => setDraft(event.currentTarget.value)}
                  />
                </label>
              )}
              {form === "archive" && (
                <p className={styles.notice}>{t("memoryGraph.archiveHint")}</p>
              )}
              {form === "merge" && (
                <p className={styles.notice}>
                  {t("memoryGraph.mergeHint")}
                  <br />
                  {mergeCandidate?.text}
                </p>
              )}
              <div className={styles.actions}>
                <Button variant="pill" onClick={() => setForm(undefined)} disabled={task.busy}>
                  {t("common.cancel")}
                </Button>
                <Button variant="pill" onClick={save} disabled={task.busy || !draft.trim()}>
                  {t("common.save")}
                </Button>
              </div>
            </div>
          )}
          {task.error && (
            <p role="alert" className={styles.danger}>
              {t("memoryGraph.actionFailed")}{" "}
              <Button variant="pill" onClick={onChange}>
                {t("common.retry")}
              </Button>
            </p>
          )}
        </>
      )}
    </aside>
  );
}
