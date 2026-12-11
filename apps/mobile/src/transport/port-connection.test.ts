import { MessageChannel, type MessagePort } from "node:worker_threads";
import { createPeer, Methods, type Port } from "@pibot/protocol";
import { expect, it } from "vitest";
import { z } from "zod";
import { portConnection } from "./port-connection.ts";

function rpcPort(channel: MessagePort): Port {
  return {
    post: (message) => channel.postMessage(message),
    onMessage(listener) {
      channel.on("message", listener);
      return () => channel.off("message", listener);
    },
  };
}

it("connects a new phone to a desktop that only accepts the 0.1.2 identity request", async () => {
  const { port1, port2 } = new MessageChannel();
  const id = crypto.randomUUID();
  const requests: unknown[] = [];
  port1.on("message", (message) => requests.push(message.params));
  const desktop = createPeer(rpcPort(port1), {
    methods: {
      "devices.self": {
        params: z.strictObject({}).optional(),
        result: Methods["devices.self"].result,
      },
    },
    events: {},
  });
  desktop.handle("devices.self", async () => ({
    desktopId: id,
    desktopName: "Desktop",
    deviceId: id,
    deviceName: "Phone",
    lanAddresses: [],
    direct: Methods["devices.self"].result.shape.direct.parse(undefined),
  }));
  const closed = new AbortController();
  const phone = portConnection({
    port: rpcPort(port2),
    closed: closed.signal,
    close: async () => closed.abort(),
  });
  try {
    await expect(phone.self(closed.signal)).resolves.toMatchObject({ id, name: "Desktop" });
    expect(requests).toEqual([
      {
        extendedThinking: 1,
        runOrigin: 2,
        groupEvidence: 1,
        memoryLayers: 1,
        compactionParts: 1,
        inheritedModels: 1,
      },
      {
        extendedThinking: 1,
        runOrigin: 2,
        groupEvidence: 1,
        memoryLayers: 1,
        compactionParts: 1,
      },
      { extendedThinking: 1, runOrigin: 2, groupEvidence: 1, memoryLayers: 1 },
      { extendedThinking: 1, runOrigin: 2, groupEvidence: 1 },
      { extendedThinking: 1, runOrigin: 1, groupEvidence: 1 },
      { extendedThinking: 1, runOrigin: 1 },
      { extendedThinking: 1 },
      undefined,
    ]);
  } finally {
    await phone.close();
    desktop.dispose();
    port1.close();
    port2.close();
  }
});
