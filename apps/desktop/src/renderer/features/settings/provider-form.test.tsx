import { createTranslator } from "@pibot/i18n";
import { ModelsSettings, ProviderForm } from "@pibot/models/ui";
import type { Bot, ModelInfo, Provider, Settings } from "@pibot/protocol";
import { useTask } from "@pibot/renderer-kit";
import { parseHTML } from "linkedom";
import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, assert, describe, expect, it, vi } from "vitest";

const t = createTranslator("en");
const state = vi.hoisted(() => {
  const peerCall = vi.fn();
  return {
    settings: {
      language: "en",
      theme: "system",
      onboardingCompleted: true,
      openAtLogin: true,
      showTrayIcon: true,
      closeToTrayHintShown: false,
      defaultModel: {
        provider: "opencode-go",
        id: "deepseek-v4.1-flash",
        thinkingLevel: "off",
        thinkingPreference: "off",
      },
    } as Settings,
    peerCall,
    peer: { call: peerCall },
  };
});

vi.mock("../../../../../../packages/renderer-kit/src/rpc/context.ts", async (original) => ({
  ...(await original<object>()),
  useRpc: () => ({ peer: state.peer, state: "ready" }),
  useRpcEvent: () => {},
}));
vi.mock("../../../../../../packages/renderer-kit/src/settings/context.ts", async (original) => ({
  ...(await original<object>()),
  useSettings: () => ({ settings: state.settings, language: "en", t, update: vi.fn() }),
  useT: () => t,
}));
vi.mock("@pibot/ui", async (original) => ({
  ...(await original<object>()),
  Combobox: () => null,
}));

const opencodeGo: Provider = {
  id: "opencode-go",
  name: "OpenCode Go",
  group: "gateway",
  auth: "apiKey",
  modelCount: 2,
  configured: true,
  keyHint: "9999",
  envDetected: false,
  available: true,
};
const models: ModelInfo[] = [
  {
    provider: "opencode-go",
    id: "muse-spark-1.2-contributor",
    name: "Muse Spark 1.2 Contributor",
    contextWindow: 128_000,
    input: ["text"],
    reasoning: false,
    cost: { input: 0.1, output: 0.2, cacheRead: 0, cacheWrite: 0 },
  },
  {
    provider: "opencode-go",
    id: "deepseek-v4.1-flash",
    name: "DeepSeek V4.1 Flash",
    contextWindow: 128_000,
    input: ["text"],
    reasoning: false,
    cost: { input: 0.15, output: 0.6, cacheRead: 0, cacheWrite: 0 },
  },
];
const mainBot: Bot = {
  id: "00000000-0000-4000-8000-000000000001",
  name: "Pi",
  isMain: true,
  category: "chat",
  avatarShape: "blob",
  avatarColor: "orange",
  avatarEyes: "marks",
  modelProvider: "openai",
  modelId: "gpt-5-mini",
  thinkingLevel: "off",
  systemPrompt: "",
  createdAt: "2026-10-09T00:00:00Z",
  updatedAt: "2026-10-09T00:00:00Z",
};

function mount() {
  const { window, document } = parseHTML("<html><body><div></div></body></html>");
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", document);
  vi.stubGlobal("HTMLElement", window.HTMLElement);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.body.querySelector("div");
  assert(container);
  const root = createRoot(container);
  return {
    container,
    root,
    cleanup: async () => {
      await act(async () => root.unmount());
      vi.unstubAllGlobals();
    },
  };
}

afterEach(() => {
  state.peerCall.mockReset();
});

describe("provider test model selection and connection status", () => {
  it("never shows Connected while credential import & test is pending or after the test fails", async () => {
    const dom = mount();
    let resolveTest:
      | ((value: { ok: boolean; error?: string; modelCount?: number }) => void)
      | undefined;
    state.peerCall.mockImplementation((method: string) => {
      if (method === "providers.importFromEnv") return Promise.resolve({ ok: true });
      if (method === "providers.test")
        return new Promise((resolve) => {
          resolveTest = resolve;
        });
      throw new Error(`Unexpected RPC: ${method}`);
    });

    function Harness() {
      const task = useTask("opencode-go");
      const [configured, setConfigured] = useState(false);
      return (
        <ProviderForm
          provider={{
            ...opencodeGo,
            configured,
            keyHint: configured ? "9999" : undefined,
            envDetected: true,
            envVarName: "OPENCODE_API_KEY",
          }}
          task={task}
          refresh={async () => {
            setConfigured(true);
          }}
        />
      );
    }

    try {
      await act(async () => {
        dom.root.render(<Harness />);
      });
      const chip = () => dom.container.querySelector<HTMLElement>("[data-tone]");
      expect(chip()).toBeNull();

      const importButton = [...dom.container.querySelectorAll("button")].find(
        (button) => button.textContent === t("models.import"),
      );
      assert(importButton);
      await act(async () => {
        importButton.click();
      });
      expect(state.peerCall).toHaveBeenCalledWith("providers.importFromEnv", {
        providerId: "opencode-go",
      });
      // After saving + refresh, test is still pending: chip says Saved, never Connected.
      expect(chip()?.getAttribute("data-tone")).toBe("neutral");
      expect(chip()?.textContent).toBe(t("setup.saved"));

      assert(resolveTest);
      await act(async () => {
        resolveTest?.({ ok: false, error: "provider_rejected" });
      });
      expect(chip()?.getAttribute("data-tone")).toBe("danger");
      expect(chip()?.textContent).toBe(t("auth.state.notConnected"));
      expect(createTranslator("en")("auth.state.notConnected")).toBe("Not connected");
      expect(createTranslator("zh")("auth.state.notConnected")).toBe("未连接");
      expect(dom.container.textContent).toContain(t("errors.provider_rejected"));
    } finally {
      await dom.cleanup();
    }
  });

  it("transitions the ProviderForm status chip accurately across failed and successful tests", async () => {
    const dom = mount();
    let testOk = false;
    state.peerCall.mockImplementation(async (method: string) => {
      if (method === "providers.test")
        return testOk ? { ok: true, modelCount: 2 } : { ok: false, error: "provider_rejected" };
      throw new Error(`Unexpected RPC: ${method}`);
    });

    function Harness() {
      const task = useTask("opencode-go");
      const [configured] = useState(true);
      return (
        <ProviderForm
          provider={{ ...opencodeGo, configured }}
          testModelId="deepseek-v4.1-flash"
          task={task}
          refresh={async () => {}}
        />
      );
    }

    try {
      await act(async () => {
        dom.root.render(<Harness />);
      });
      const chip = () => dom.container.querySelector<HTMLElement>("[data-tone]");
      expect(chip()?.getAttribute("data-tone")).toBe("neutral");
      expect(chip()?.textContent).toBe(t("setup.saved"));

      const testButton = [...dom.container.querySelectorAll("button")].find(
        (button) => button.textContent === t("models.test"),
      );
      assert(testButton);

      await act(async () => {
        testButton.click();
      });
      expect(chip()?.getAttribute("data-tone")).toBe("danger");
      expect(chip()?.textContent).toBe(t("auth.state.notConnected"));

      testOk = true;
      await act(async () => {
        testButton.click();
      });
      expect(chip()?.getAttribute("data-tone")).toBe("ok");
      expect(chip()?.textContent).toBe(t("auth.state.connected"));

      testOk = false;
      await act(async () => {
        testButton.click();
      });
      expect(chip()?.getAttribute("data-tone")).toBe("danger");
      expect(chip()?.textContent).toBe(t("auth.state.notConnected"));
    } finally {
      await dom.cleanup();
    }
  });

  it("ignores unrelated task errors (such as AddedModels or remove failures) in the connection chip", async () => {
    const dom = mount();
    state.peerCall.mockImplementation(async (method: string) => {
      if (method === "providers.test") return { ok: true, modelCount: 2 };
      if (method === "providers.remove") throw new Error("internal");
      throw new Error(`Unexpected RPC: ${method}`);
    });

    function Harness() {
      const task = useTask("opencode-go");
      return (
        <>
          <ProviderForm provider={opencodeGo} task={task} refresh={async () => {}} />
          <button
            type="button"
            data-testid="unrelated-error"
            onClick={() =>
              void task.run(async () => {
                throw new Error("unrelated_model_action_failed");
              })
            }
          >
            Trigger unrelated error
          </button>
        </>
      );
    }

    try {
      await act(async () => {
        dom.root.render(<Harness />);
      });
      const chip = () => dom.container.querySelector<HTMLElement>("[data-tone]");
      const trigger = () =>
        dom.container.querySelector<HTMLButtonElement>("[data-testid='unrelated-error']");

      // Before any connection test, an unrelated task error keeps the chip at Saved.
      assert(trigger());
      await act(async () => {
        trigger()?.click();
      });
      expect(chip()?.getAttribute("data-tone")).toBe("neutral");
      expect(chip()?.textContent).toBe(t("setup.saved"));
      expect(dom.container.querySelector("[role='alert']")).not.toBeNull();

      // After a passing live test, another unrelated task error or remove failure keeps Connected.
      const testButton = [...dom.container.querySelectorAll("button")].find(
        (button) => button.textContent === t("models.test"),
      );
      assert(testButton);
      await act(async () => {
        testButton.click();
      });
      expect(chip()?.getAttribute("data-tone")).toBe("ok");
      expect(chip()?.textContent).toBe(t("auth.state.connected"));

      await act(async () => {
        trigger()?.click();
      });
      expect(chip()?.getAttribute("data-tone")).toBe("ok");
      expect(chip()?.textContent).toBe(t("auth.state.connected"));

      // A failed providers.remove also shares `task` and must not mark the provider Not connected.
      const removeButton = [...dom.container.querySelectorAll("button")].find(
        (button) => button.textContent === t("setup.remove"),
      );
      assert(removeButton);
      await act(async () => {
        removeButton.click();
      });
      const confirmRemove = [...dom.container.querySelectorAll("button")].find(
        (button) => button.textContent === t("setup.confirmRemove"),
      );
      assert(confirmRemove);
      await act(async () => {
        confirmRemove.click();
      });
      expect(chip()?.getAttribute("data-tone")).toBe("ok");
      expect(chip()?.textContent).toBe(t("auth.state.connected"));
    } finally {
      await dom.cleanup();
    }
  });

  it("keeps the chip at Saved when providers.test only verifies credentials (no live request)", async () => {
    const dom = mount();
    state.peerCall.mockImplementation(async (method: string) => {
      if (method === "providers.test")
        return { ok: true, verification: "credentials", modelCount: 1 };
      throw new Error(`Unexpected RPC: ${method}`);
    });

    function Harness() {
      const task = useTask("image-only");
      return (
        <ProviderForm
          provider={{ ...opencodeGo, id: "image-only", name: "Image Only" }}
          task={task}
          refresh={async () => {}}
        />
      );
    }

    try {
      await act(async () => {
        dom.root.render(<Harness />);
      });
      const chip = () => dom.container.querySelector<HTMLElement>("[data-tone]");
      const testButton = [...dom.container.querySelectorAll("button")].find(
        (button) => button.textContent === t("models.test"),
      );
      assert(testButton);
      await act(async () => {
        testButton.click();
      });
      expect(chip()?.getAttribute("data-tone")).toBe("neutral");
      expect(chip()?.textContent).toBe(t("setup.saved"));
      expect(dom.container.textContent).toContain(t("media.credentialsVerified"));
    } finally {
      await dom.cleanup();
    }
  });

  it("drives the chip from custom provider test results and keeps credentials-only checks at Saved", async () => {
    const dom = mount();
    let testResult: {
      ok: boolean;
      error?: string;
      verification?: "credentials";
      modelCount?: number;
    } = { ok: false, error: "provider_rejected" };
    state.peerCall.mockImplementation(async (method: string) => {
      if (method === "customProviders.get")
        return {
          id: "my-custom",
          name: "My Custom",
          baseUrl: "https://example.invalid/v1",
          api: "openai-completions",
          hasApiKey: true,
          hasHeaders: false,
          headerNames: [],
          models: [{ id: "m1" }],
        };
      if (method === "customProviders.upsert") return { id: "my-custom" };
      if (method === "providers.test") return testResult;
      throw new Error(`Unexpected RPC: ${method}`);
    });

    const customProvider: Provider = {
      id: "my-custom",
      name: "My Custom",
      group: "local",
      auth: "custom",
      modelCount: 1,
      configured: true,
      envDetected: false,
      available: true,
    };

    function Harness() {
      const task = useTask("my-custom");
      return <ProviderForm provider={customProvider} task={task} refresh={async () => {}} />;
    }

    try {
      await act(async () => {
        dom.root.render(<Harness />);
      });
      const chip = () => dom.container.querySelector<HTMLElement>("[data-tone]");
      expect(chip()?.getAttribute("data-tone")).toBe("neutral");
      expect(chip()?.textContent).toBe(t("setup.saved"));
      // Avoid duplicating a bare "Saved" paragraph right under the neutral "Saved" chip.
      const savedParagraphs = [...dom.container.querySelectorAll("p")].filter(
        (p) => p.textContent === t("setup.saved"),
      );
      expect(savedParagraphs).toHaveLength(0);

      const form = () => dom.container.querySelector<HTMLFormElement>("form");
      assert(form());
      await act(async () => {
        form()?.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
      });
      expect(chip()?.getAttribute("data-tone")).toBe("danger");
      expect(chip()?.textContent).toBe(t("auth.state.notConnected"));

      testResult = { ok: true, verification: "credentials", modelCount: 1 };
      await act(async () => {
        form()?.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
      });
      expect(chip()?.getAttribute("data-tone")).toBe("neutral");
      expect(chip()?.textContent).toBe(t("setup.saved"));

      testResult = { ok: true, modelCount: 1 };
      await act(async () => {
        form()?.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
      });
      expect(chip()?.getAttribute("data-tone")).toBe("ok");
      expect(chip()?.textContent).toBe(t("auth.state.connected"));
    } finally {
      await dom.cleanup();
    }
  });

  it("tests the global settings.defaultModel even when the main Bot uses another provider", async () => {
    const dom = mount();
    state.peerCall.mockImplementation(async (method: string) => {
      if (method === "providers.list") return [opencodeGo];
      if (method === "models.list") return models;
      if (method === "bots.list") return [mainBot];
      if (method === "local.detectMagpie") return { running: false };
      if (method === "providers.test") return { ok: true, modelCount: 2 };
      if (method === "models.health") return {};
      throw new Error(`Unexpected RPC: ${method}`);
    });

    try {
      await act(async () => {
        dom.root.render(<ModelsSettings active />);
      });
      const providerButton = [...dom.container.querySelectorAll("button")].find((button) =>
        button.textContent?.includes("OpenCode Go"),
      );
      assert(providerButton);
      await act(async () => {
        providerButton.click();
      });
      expect(dom.container.textContent).toContain(
        t("models.suggestedModel", { model: "deepseek-v4.1-flash" }),
      );

      const testButton = [...dom.container.querySelectorAll("button")].find(
        (button) => button.textContent === t("models.test"),
      );
      assert(testButton);
      await act(async () => {
        testButton.click();
      });
      expect(state.peerCall).toHaveBeenCalledWith("providers.test", {
        providerId: "opencode-go",
        modelId: "deepseek-v4.1-flash",
      });
    } finally {
      await dom.cleanup();
    }
  });
});
