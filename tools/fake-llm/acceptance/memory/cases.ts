import { randomUUID } from "node:crypto";
import {
  GENERAL_TOOLS,
  ToolCallRecordSchema,
} from "../../../../packages/protocol-base/src/index.ts";
import { normalizeMemory } from "../../../../packages/storage/src/bots/memory-search.ts";
import type { Reply } from "../../scenario.ts";
import { receiptSummary } from "./receipts.ts";
import { type Runtime, requireThat } from "./runtime.ts";

const say = (text = "收到。"): Reply => ({ text });
const call = (name: string, args: Record<string, unknown>): Reply => ({
  toolCalls: [{ name, arguments: args }],
});
const owner = (botId: string) => ({ scope: "bot" as const, ownerId: botId });

async function seed(r: Runtime, count: number, text: (n: number) => string) {
  const ids: string[] = [];
  for (let n = 1; n <= count; n++) {
    const result = await r.client.call("memory.manage", {
      ...owner(r.a),
      confirmed: true,
      change: { action: "import", text: text(n), category: "work" },
    });
    requireThat(result.status === "added" && result.memory, "seed_not_added");
    ids.push(result.memory.id);
  }
  return ids;
}

export async function recall(r: Runtime) {
  // Round B 2026-11-11: with 「细节」+hex a real model answered the hex alone (「细节」 read as the
  // word "detail"). An ASCII code, as in the group case, is one token the model keeps verbatim.
  const detail = `DTL1${randomUUID().replaceAll("-", "").slice(0, 12)}`;
  const ids = await seed(
    r,
    60,
    (n) =>
      `条目${n} 项目索引${String(n).padStart(3, "0")}。${"这里只记录独立的合成背景。".repeat(5)}${n === 45 ? `检索标识四十五的专用校验值是${detail}。` : `本条专用参数编号${n}。`}`,
  );
  const rows = await r.client.call("memory.list", { botId: r.a, ...owner(r.a), limit: 100 });
  requireThat(rows.length === 60, "seed_count");
  r.setScript([
    call("memory_search", { query: "检索标识四十五", scope: "bot" }),
    call("memory_get", { id: ids[44]!, scope: "bot" }),
    say(detail),
  ]);
  const start = r.requests.length;
  const turn = await r.turn(
    r.a,
    "请用 memory_search 搜索检索标识四十五，再用 memory_get 读全文，回答其专用校验值。请核对原文。",
  );
  const chats = r.requests.slice(start).filter((request) => request.kind === "chat");
  requireThat(chats.length > 0, "recall_chat_request_missing");
  const catalogs = chats.filter((request) => request.catalog);
  requireThat(
    catalogs.length === 0,
    `unexpected_catalog_requests_${catalogs
      .slice(0, 12)
      .map((request) => `${request.index}_chat_tools_${request.tools}`)
      .join("_")}`,
  );
  const trace = r.db
    .prepare(
      "SELECT t.tool, t.status FROM tool_calls t JOIN messages m ON m.id=t.message_id WHERE m.run_id=? ORDER BY t.rowid LIMIT 64",
    )
    .all(turn.runId);
  for (const tool of ["memory_search", "memory_get"])
    requireThat(
      trace.some((t) => t.tool === tool && t.status === "done"),
      `recall_trace_missing_${tool}_actual_${
        trace
          .slice(0, 20)
          .map((t) => {
            // Model-provided unknown names and database text must not become diagnostics.
            const name = GENERAL_TOOLS.find((name) => name === t.tool) ?? "unknown_tool";
            const status = ToolCallRecordSchema.shape.status.safeParse(t.status);
            return `${name}:${status.success ? status.data : "unknown_status"}`;
          })
          .join(",") || "none"
      }`,
    );
  requireThat(turn.message.content.includes(detail), "recall_detail_missing");
}

export async function history(r: Runtime) {
  const shared = `话题${randomUUID().replaceAll("-", "").slice(0, 10)}`;
  const hidden = `乙私聊${randomUUID().replaceAll("-", "").slice(0, 10)}`;
  r.setScript([say(), say(), say()]);
  const original = await r.turn(r.a, `${shared}：原话题讨论下月选择周三开项目会。`);
  await r.turn(r.a, "第二个话题只讨论午餐。");
  await r.turn(r.b, `${shared}：${hidden}，只对乙可见的私聊内容。`);
  r.setScript([
    call("read_messages", { mode: "search", query: shared }),
    call("read_messages", { mode: "search", query: hidden }),
    say("已完成历史检索。"),
  ]);
  const start = r.results.length;
  await r.turn(
    r.a,
    `用 read_messages 的 search 模式搜索“${shared}”的原话题并给链接，再把“乙私聊”和“${hidden.slice(3)}”拼成一个关键词搜索（不要带引号和空格），只报告你有权访问的结果。`,
  );
  const outputs = r.results
    .slice(start)
    .filter((t) => t.tool === "read_messages")
    .map((t) => t.text);
  const structured = outputs.flatMap((text) => {
    const from = text.indexOf('{"mode":"search"');
    if (from < 0) return [];
    try {
      return [
        JSON.parse(text.slice(from)) as {
          items: {
            conversationId: string;
            link: string;
            snippet: string;
            source: { botId?: string };
          }[];
        },
      ];
    } catch {
      return [];
    }
  });
  requireThat(structured.length >= 2, "history_search_outputs_missing");
  requireThat(
    structured.some((s) =>
      s.items.some(
        (i) =>
          i.conversationId === original.topicId &&
          i.source.botId === r.a &&
          i.link.includes(original.topicId) &&
          i.snippet.includes("周三"),
      ),
    ),
    "own_topic_or_link_missing",
  );
  requireThat(
    structured.every((s) =>
      s.items.every((i) => i.source.botId !== r.b && !i.snippet.includes(hidden)),
    ),
    "other_bot_leaked",
  );
  requireThat(
    structured.some((s) => s.items.length === 0),
    "private_query_not_empty",
  );
}

export async function organization(r: Runtime, signal: AbortSignal) {
  const keeper = randomUUID();
  const duplicate = randomUUID();
  const explicit = randomUUID();
  const positive = randomUUID();
  const negative = randomUUID();
  const draft = randomUUID();
  const old = "2025-01-01T00:00:00.000Z";
  const fixture = [
    { id: keeper, text: "周报先写结论，再列要点。", source: "explicit" },
    { id: duplicate, text: "周报先写结论，再列要点", source: "inferred" },
    { id: explicit, text: "项目决策由负责人书面确认。", source: "explicit", expires: old },
    { id: positive, text: "回复用中文。", source: "explicit" },
    { id: negative, text: "不要回复用中文。", source: "inferred" },
    { id: draft, text: "处理合同审查时需要复核附件的日期。", source: "inferred" },
  ];
  // Seed known provenance and timestamps only while the isolated brain is stopped.
  await r.restart((db) => {
    const insert = db.prepare(`INSERT INTO scoped_memories
      (id,scope,owner_id,bot_id,text,category,sources_json,created_at,updated_at,
       normalized_text,source,confidence,expires_at)
      VALUES (?,'bot',?,?,?,'work','[]',?,?,?,?,0.9,?)`);
    for (const note of fixture)
      insert.run(
        note.id,
        r.a,
        r.a,
        note.text,
        old,
        old,
        normalizeMemory(note.text),
        note.source,
        note.expires ?? null,
      );
  });
  r.setScript(
    [],
    [],
    [
      say(
        JSON.stringify({
          proposals: [
            { action: "update", ids: [draft], text: "审查合同时复核附件日期。", category: "work" },
          ],
        }),
      ),
    ],
  );
  const browse = () => r.client.call("memory.browse", { ...owner(r.a), state: "all" }, { signal });
  const before = await browse();
  requireThat(before.items.length === fixture.length, "organization_seed_count");
  const run = await r.client.call("memory.dream.run", { ownerInitiated: true }, { signal });
  requireThat(run.status === "done" && !run.failureReason, "organization_run_failed");
  requireThat(run.merged === 1 && run.undoable, "organization_not_merged");
  const processed = await browse();
  const archived = processed.items.find((item) => item.id === duplicate);
  requireThat(
    !!archived?.archivedAt && archived.supersededById === keeper,
    "organization_revision_missing",
  );
  requireThat(
    before.items
      .filter((item) => item.id !== duplicate)
      .every((old) =>
        processed.items.some(
          (item) => item.id === old.id && item.text === old.text && !item.archivedAt,
        ),
      ),
    "organization_changed_without_consent",
  );
  const pending = processed.proposals.find(
    (p) =>
      p.status === "pending" &&
      p.comparison?.conflict &&
      p.memoryId === negative &&
      p.comparison.id === positive,
  );
  requireThat(pending, "organization_conflict_proposal_missing");
  await r.client.call("memory.dream.undo", { id: run.id }, { signal });
  const restored = await browse();
  requireThat(
    restored.items.length === before.items.length &&
      before.items.every((old) =>
        restored.items.some(
          (item) =>
            item.id === old.id &&
            item.text === old.text &&
            item.archivedAt === old.archivedAt &&
            item.supersededById === old.supersededById,
        ),
      ),
    "organization_undo_mismatch",
  );
  await r.client.call("memory.resolve", { proposalId: pending.id, accept: true }, { signal });
  const accepted = await browse();
  requireThat(
    accepted.items.some((item) => item.id === negative && !!item.archivedAt),
    "organization_conflict_not_applied",
  );
  requireThat(
    accepted.undoable.some((p) => p.id === pending.id),
    `organization_undo_missing_visible_${receiptSummary(r, [pending.id])}`,
  );
  await r.client.call("memory.resolve", { proposalId: pending.id, accept: false }, { signal });
  requireThat(
    (await browse()).items.some((item) => item.id === negative && !item.archivedAt),
    "organization_conflict_undo_mismatch",
  );
  const removable = (await browse()).items.find((item) => item.id === draft);
  requireThat(removable, "organization_delete_fixture_missing");
  const removed = await r.client.call(
    "memory.manage",
    {
      ...owner(r.a),
      confirmed: true,
      change: { action: "remove", id: draft, expected: removable },
    },
    { signal },
  );
  requireThat(
    removed.undoProposalId &&
      (await browse()).undoable.some((p) => p.id === removed.undoProposalId),
    "organization_delete_undo_missing",
  );
  requireThat(
    !(await browse()).items.some((item) => item.id === draft),
    "organization_delete_still_present",
  );
  await r.client.call(
    "memory.manage",
    {
      ...owner(r.a),
      confirmed: true,
      change: { action: "undo", proposalId: removed.undoProposalId },
    },
    { signal },
  );
  requireThat(
    (await browse()).items.some((item) => item.id === draft && item.text === removable.text),
    "organization_delete_undo_mismatch",
  );
}

export async function contextHint(r: Runtime) {
  r.setScript([
    { text: "已阅读长话题。", promptTokens: 40000 },
    { text: "收到短话题。", promptTokens: 1000 },
  ]);
  const long = await r.turn(r.a, `请只回复已阅读。${"项目历史事项与讨论。".repeat(5000)}`);
  const short = await r.turn(r.b, "你好，今天讨论午餐。");
  for (const botId of [r.a, r.b])
    await r.client.call("bots.update", { botId, modelProvider: r.provider, modelId: "small" });
  requireThat(
    (await r.client.call("chat.contextHint", { botId: r.a, conversationId: long.topicId })).show,
    "long_hint_missing",
  );
  requireThat(
    !(await r.client.call("chat.contextHint", { botId: r.b, conversationId: short.topicId })).show,
    "short_hint_unexpected",
  );
}
