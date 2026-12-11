import { createTranslator } from "@pibot/i18n";
import { ConnectorSignIn } from "@pibot/plugins/ui";
import { type PluginSignInStatus, RpcError, RpcErrorCodes } from "@pibot/protocol";
import { parseHTML } from "linkedom";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

const rpcState = vi.hoisted(() => {
  const call = vi.fn();
  return { call, peer: { call } };
});

vi.mock(
  "../../../../../../../packages/renderer-kit/src/settings/context.ts",
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    useSettings: () => ({
      language: "zh",
      t: createTranslator("zh"),
      settings: {},
      update: vi.fn(),
    }),
  }),
);

vi.mock(
  "../../../../../../../packages/renderer-kit/src/rpc/context.ts",
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    useRpc: () => ({ peer: rpcState.peer, state: "ready" }),
  }),
);

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function mountDom() {
  const { window, document } = parseHTML("<html><body><main></main></body></html>");
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", document);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.querySelector("main");
  if (!host) throw new Error("missing mount root");
  const root = createRoot(host);
  return {
    host,
    root,
    cleanup: async () => {
      await act(async () => root.unmount());
      vi.unstubAllGlobals();
    },
  };
}

describe("ConnectorSignIn", () => {
  afterEach(() => {
    rpcState.call.mockReset();
    vi.useRealTimers();
  });

  it("does not abort in-flight QR start or spam status polls when the parent re-renders", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout"] });
    const startDeferred = deferred<PluginSignInStatus>();
    let startSignal: AbortSignal | undefined;
    let statusCalls = 0;

    rpcState.call.mockImplementation(
      (method: string, _params: unknown, opts?: { signal?: AbortSignal }) => {
        if (method === "connectors.signIn.status") {
          statusCalls += 1;
          return Promise.resolve({
            state: "reauth_required",
            runtimeInstalled: true,
          } satisfies PluginSignInStatus);
        }
        if (method === "connectors.signIn.start") {
          startSignal = opts?.signal;
          return startDeferred.promise;
        }
        if (method === "connectors.signIn.poll") {
          return new Promise(() => {});
        }
        return Promise.resolve({});
      },
    );

    const dom = mountDom();
    try {
      const signIn = { kind: "qr" as const, supportsRemoveRuntime: true };
      await act(async () => {
        dom.root.render(
          <ConnectorSignIn
            connectorId="douyin"
            name="抖音"
            signIn={signIn}
            known="reauth_required"
            changed={() => undefined}
          />,
        );
      });
      expect(statusCalls).toBe(1);

      const startButton = [...dom.host.querySelectorAll("button")].find((btn) =>
        btn.textContent?.includes("扫码登录"),
      );
      expect(startButton).toBeTruthy();

      await act(async () => {
        startButton?.click();
      });
      expect(startSignal).toBeDefined();
      expect(startSignal?.aborted).toBe(false);

      // Re-render parent repeatedly with a fresh `changed` callback while start is pending.
      for (let i = 0; i < 3; i += 1) {
        await act(async () => {
          dom.root.render(
            <ConnectorSignIn
              connectorId="douyin"
              name="抖音"
              signIn={signIn}
              known="reauth_required"
              changed={() => undefined}
            />,
          );
        });
      }
      expect(startSignal?.aborted).toBe(false);

      // Runtime is already installed: no 500ms `connectors.signIn.status` install-progress spam.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2_000);
      });
      expect(statusCalls).toBe(1);

      await act(async () => {
        startDeferred.resolve({
          state: "pending_qr",
          qrDataUrl: "data:image/png;base64,iVBORw0KGgo=",
          pollIntervalSec: 5,
          runtimeInstalled: true,
        });
        await Promise.resolve();
      });

      const qrImg = dom.host.querySelector("img");
      expect(qrImg?.getAttribute("src")).toBe("data:image/png;base64,iVBORw0KGgo=");
    } finally {
      await dom.cleanup();
    }
  });

  it("shows a visible timeout error and re-enables retry when sign-in start times out", async () => {
    const startDeferred = deferred<PluginSignInStatus>();
    rpcState.call.mockImplementation((method: string) => {
      if (method === "connectors.signIn.status") {
        return Promise.resolve({
          state: "reauth_required",
          runtimeInstalled: true,
        } satisfies PluginSignInStatus);
      }
      if (method === "connectors.signIn.start") {
        return startDeferred.promise;
      }
      return Promise.resolve({});
    });

    const dom = mountDom();
    try {
      const signIn = { kind: "qr" as const, supportsRemoveRuntime: true };
      await act(async () => {
        dom.root.render(
          <ConnectorSignIn
            connectorId="douyin"
            name="抖音"
            signIn={signIn}
            known="reauth_required"
            changed={() => undefined}
          />,
        );
      });

      const startButton = [...dom.host.querySelectorAll("button")].find((btn) =>
        btn.textContent?.includes("扫码登录"),
      );
      await act(async () => {
        startButton?.click();
      });

      await act(async () => {
        startDeferred.reject(new RpcError(RpcErrorCodes.timeout, "RPC timed out"));
        await Promise.resolve();
      });

      expect(dom.host.textContent).toContain("官方服务响应超时，请稍后重试。");
      const retryButton = [...dom.host.querySelectorAll("button")].find((btn) =>
        btn.textContent?.includes("重试"),
      );
      expect(retryButton).toBeTruthy();
      expect(retryButton?.hasAttribute("disabled")).toBe(false);
    } finally {
      await dom.cleanup();
    }
  });
});
