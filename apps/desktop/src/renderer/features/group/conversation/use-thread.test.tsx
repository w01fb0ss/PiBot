import { createPeer, Events, type GroupTask, Methods } from "@pibot/protocol";
import { parseHTML } from "linkedom";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { assert, expect, it, onTestFinished, vi } from "vitest";
import { memoryPorts } from "../../../../test-port.ts";
import { subscribeGroupData } from "../data-events.ts";
import { GroupRunState } from "./run-state.ts";
import { useThread } from "./use-thread.ts";

it("refreshes both the task list and an open detail outside its window on a topic change", async () => {
  const [a, b] = memoryPorts();
  const peer = createPeer(a, { methods: Methods, events: Events });
  const server = createPeer(b, { methods: Methods, events: Events });
  const groupId = crypto.randomUUID();
  const threadId = crypto.randomUUID();
  const task: GroupTask = {
    id: crypto.randomUUID(),
    groupId,
    threadConversationId: threadId,
    assigneeBotId: crypto.randomUUID(),
    createdByBotId: crypto.randomUUID(),
    title: "Outside the current page",
    instructions: "Work",
    createdAt: new Date().toISOString(),
    status: "open",
    summary: null,
    finishedAt: null,
  };
  const readTasks = vi.fn(async () => [task]);
  server.handle("groups.tasks", readTasks);
  const changed = vi.fn();
  const off = subscribeGroupData(
    peer,
    groupId,
    { changed, getSnapshot: vi.fn(), publish: vi.fn() },
    new GroupRunState(),
  );

  const { window, document } = parseHTML("<html><body><main></main></body></html>");
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", document);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.querySelector("main");
  assert(host);
  const root = createRoot(host);
  onTestFinished(async () => {
    await act(async () => root.unmount());
    for (const stop of off) stop();
    peer.dispose();
    server.dispose();
    vi.unstubAllGlobals();
  });

  function Detail() {
    const { task } = useThread(peer, groupId, threadId, []);
    return <span>{task ? (task.inheritedModelOverride?.id ?? "Bot default") : "Loading"}</span>;
  }
  await act(async () => root.render(<Detail />));
  expect(host.textContent).toBe("Bot default");
  await act(async () =>
    server.emit("groups.changed", { groupId: crypto.randomUUID(), reason: "updated" }),
  );
  expect(changed).not.toHaveBeenCalled();
  expect(readTasks).toHaveBeenCalledTimes(1);
  task.inheritedModelOverride = { provider: "test", id: "parent" };
  await act(async () => server.emit("groups.changed", { groupId, reason: "updated" }));
  expect(changed.mock.calls).toEqual([["group", false], ["tasks"]]);
  expect(host.textContent).toBe("parent");
  delete task.inheritedModelOverride;
  await act(async () => server.emit("groups.changed", { groupId, reason: "updated" }));
  expect(host.textContent).toBe("Bot default");
});
