// Douyin as a built-in plugin: the pinned official CLI behind fixed MCP tools.
// Runs outside the sandbox by default as a pinned, SHA-256-verified built-in plugin (ADR-0081),
// with QR sign-in handled exclusively inside the desktop Connection Details drawer.
import { serveStdio } from "@pibot/plugin-sdk";
import { createDouyinDispatcher } from "./dispatcher.ts";
import { createDouyinSignIn } from "./login.ts";
import { createDouyinService } from "./service.ts";
import { douyinTools } from "./tools.ts";

await serveStdio({
  id: "douyin",
  open: async ({ host }) => {
    const service = createDouyinService({ host });
    const call = createDouyinDispatcher(service);
    const signIn = createDouyinSignIn(service);
    return {
      listTools: async () => ({ tools: [...douyinTools] }),
      onToolsChanged: () => () => undefined,
      callTool: async ({ tool, args, signal }) => call(tool, args, signal),
      signIn,
      close: async () => undefined,
    };
  },
});
