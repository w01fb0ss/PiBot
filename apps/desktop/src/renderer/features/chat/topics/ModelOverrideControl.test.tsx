import { createTranslator, type Language } from "@pibot/i18n";
import {
  type ImageModelInfo,
  type ModelInfo,
  type ModelOverride,
  type Settings,
  thinkingLevelOrder,
} from "@pibot/protocol";
import { SettingsContext } from "@pibot/renderer-kit";
import { parseHTML } from "linkedom";
import { act, type ComponentProps, useState } from "react";
import { createRoot } from "react-dom/client";
import { assert, expect, it, onTestFinished, vi } from "vitest";
import { ModelOverrideControl } from "./ModelOverrideControl.tsx";

const full: ModelInfo = {
  id: "full",
  provider: "test",
  name: "Full",
  contextWindow: 8192,
  input: ["text"],
  reasoning: true,
  thinkingLevels: [...thinkingLevelOrder],
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
};
const five: ModelInfo = {
  ...full,
  id: "five",
  name: "Five",
  thinkingLevels: thinkingLevelOrder.slice(0, 5),
};
const plain = { ...full, id: "plain", name: "Plain", reasoning: false, thinkingLevels: undefined };
const image: ImageModelInfo = {
  provider: "test",
  id: "image",
  name: "Image",
  modes: ["text-to-image"],
  output: ["image"],
  configured: true,
  source: "sdk",
  recipient: "example.test",
};
type Props = ComponentProps<typeof ModelOverrideControl>;
const bot: NonNullable<Props["bot"]> = {
  category: "chat",
  modelProvider: "test",
  modelId: full.id,
  thinkingLevel: "low",
  thinkingPreference: "high",
};

async function renderPicker(props: Partial<Props> = {}, language: Language = "en") {
  const { window, document } = parseHTML("<html><body><main></main></body></html>");
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", document);
  vi.stubGlobal("Node", window.Node);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  // Linkedom has no viewport or scrolling; the real popup still handles selection and focus.
  window.HTMLElement.prototype.scrollIntoView = vi.fn();
  const container = document.querySelector("main");
  assert(container);
  const root = createRoot(container);
  onTestFinished(async () => {
    await act(async () => root.unmount());
    Reflect.deleteProperty(window.HTMLElement.prototype, "scrollIntoView");
    vi.unstubAllGlobals();
  });
  const t = createTranslator(language);
  const settings: Settings = {
    language,
    theme: "system",
    onboardingCompleted: true,
    openAtLogin: false,
    showTrayIcon: true,
    closeToTrayHintShown: false,
    defaultModel: {
      provider: five.provider,
      id: five.id,
      thinkingPreference: "max",
      thinkingLevel: "xhigh",
    },
  };
  const save = vi.fn<(value: ModelOverride | null) => void>();
  function ScopedPicker() {
    const [override, setOverride] = useState(props.override);
    const scope =
      props.kind === "groupTopic"
        ? ({ kind: props.kind } as const)
        : ({ kind: props.kind ?? "topic", bot: props.bot ?? bot } as const);
    return (
      <ModelOverrideControl
        peer={
          // The picker only lists models here; a generic stub stands in for the typed RPC call.
          { call: vi.fn(async () => []), on: vi.fn(() => () => {}) } as unknown as ComponentProps<
            typeof ModelOverrideControl
          >["peer"]
        }
        catalog={props.catalog ?? [full, five, plain]}
        {...scope}
        inheritedOverride={props.inheritedOverride}
        override={override}
        save={async (next) => {
          save(next);
          setOverride(next ?? undefined);
        }}
      />
    );
  }
  await act(async () =>
    root.render(
      <SettingsContext.Provider
        value={{
          t,
          settings,
          language,
          theme: settings.theme,
          network: undefined,
          update: vi.fn(),
        }}
      >
        <ScopedPicker />
      </SettingsContext.Provider>,
    ),
  );
  const triggers = () => [
    ...container.querySelectorAll<HTMLButtonElement>('button[role="combobox"]'),
  ];
  const labels = () => triggers().map((button) => button.textContent);
  const open = async (index: number) => {
    const button = triggers()[index];
    assert(button);
    await act(async () => button.click());
    return [...document.querySelectorAll<HTMLButtonElement>('button[role="option"]')];
  };
  const pick = async (index: number, label: string) => {
    const option = (await open(index)).find(
      (option) => option.firstElementChild?.textContent === label,
    );
    assert(option, label);
    await act(async () => option.click());
  };
  return { save, labels, open, pick, container };
}

it("renders all six topic levels and clears a thinking-only override at the Bot default", async () => {
  const picker = await renderPicker({}, "zh");
  expect(picker.labels()).toEqual(["Full", "高"]);
  expect(picker.container.textContent).toContain("·");
  expect(picker.container.querySelectorAll("label")[1]?.textContent).toBe("本话题的思考强度");
  const levels = await picker.open(1);
  expect(levels.map((option) => option.textContent)).toEqual(
    thinkingLevelOrder.map((level) => createTranslator("zh")(`models.thinking.${level}`)),
  );
  const max = levels.at(-1);
  assert(max);
  await act(async () => max.click());
  expect(picker.save).toHaveBeenLastCalledWith({
    provider: "test",
    id: "full",
    thinkingLevel: "max",
  });
  expect(picker.labels()).toEqual(["Full", "最大"]);
  await picker.pick(1, "高");
  expect(picker.save).toHaveBeenLastCalledWith(null);
});

it("clamps a model switch, retains an explicit step level on another model, and restores both defaults", async () => {
  const picker = await renderPicker({
    kind: "task",
    override: { provider: "test", id: "full", thinkingLevel: "max" },
  });
  expect(picker.container.querySelectorAll("label")[1]?.textContent).toBe(
    "Thinking level for this step",
  );
  expect(picker.container.textContent).not.toContain("·");
  await picker.pick(0, "Five");
  expect(picker.save).toHaveBeenLastCalledWith({
    provider: "test",
    id: "five",
    thinkingLevel: "xhigh",
  });
  expect(picker.labels()).toEqual(["Five", "Extra high"]);
  await picker.pick(1, "Low");
  expect(picker.save).toHaveBeenLastCalledWith({
    provider: "test",
    id: "five",
    thinkingLevel: "low",
  });
  await picker.pick(0, "Full");
  expect(picker.save).toHaveBeenLastCalledWith({
    provider: "test",
    id: "full",
    thinkingLevel: "low",
  });
  await picker.pick(0, "Clear step model");
  expect(picker.save).toHaveBeenLastCalledWith(null);
  expect(picker.labels()).toEqual(["Full", "High"]);
});

it("requires an explicit model when the Bot has none, even with an app default", async () => {
  const picker = await renderPicker({ bot: { ...bot, modelProvider: null, modelId: null } });
  expect(picker.labels()).toEqual(["Select model"]);
  await picker.pick(0, "Five");
  expect(picker.labels()).toEqual(["Five", "High"]);
  // A model-only pick; with no Bot default there is nothing to restore.
  expect(picker.save).toHaveBeenLastCalledWith({ provider: "test", id: "five" });
  const options = (await picker.open(0)).map((option) => option.textContent);
  expect(options.some((text) => text?.includes("Restore Bot default"))).toBe(false);
});

it("highlights the inherited model and never writes an override on reselection", async () => {
  const picker = await renderPicker({
    kind: "task",
    inheritedOverride: { provider: "test", id: "five" },
  });
  const selected = (await picker.open(0)).find(
    (option) => option.getAttribute("aria-selected") === "true",
  );
  assert(selected);
  expect(selected.firstElementChild?.textContent).toBe("Five");
  await act(async () => selected.click());
  await picker.pick(1, "High");
  expect(picker.save).not.toHaveBeenCalled();
});

it("keeps group members' models and thinking independent until explicitly overridden", async () => {
  const picker = await renderPicker({ kind: "groupTopic" });
  expect(picker.labels()).toEqual(["Use each member’s model"]);
  await picker.pick(0, "Five");
  const modelOnly = { provider: "test", id: "five" };
  expect(picker.save).toHaveBeenLastCalledWith(modelOnly);
  expect(picker.labels()).toEqual(["Five", "Use each member’s level"]);
  await picker.pick(1, "Extra high");
  expect(picker.save).toHaveBeenLastCalledWith({ ...modelOnly, thinkingLevel: "xhigh" });
  await picker.pick(1, "Use each member’s level");
  expect(picker.save).toHaveBeenLastCalledWith(modelOnly);
  await picker.pick(0, "Use each member’s model");
  expect(picker.save).toHaveBeenLastCalledWith(null);
  expect(picker.labels()).toEqual(["Use each member’s model"]);
});

it("edits the inherited topic model in a step and clears only the step override", async () => {
  const picker = await renderPicker({
    kind: "task",
    inheritedOverride: { provider: "test", id: "five", thinkingLevel: "low" },
  });
  expect(picker.labels()).toEqual(["Five", "Low"]);
  await picker.pick(1, "High");
  expect(picker.save).toHaveBeenLastCalledWith({
    provider: "test",
    id: "five",
    thinkingLevel: "high",
  });
  await picker.pick(1, "Low");
  expect(picker.save).toHaveBeenLastCalledWith(null);
});

it("uses automatic medium for a null preference and hides thinking after switching to a non-reasoning model", async () => {
  const picker = await renderPicker({ bot: { ...bot, thinkingPreference: null } });
  expect(picker.labels()).toEqual(["Full", "Medium"]);
  await picker.pick(0, "Plain");
  expect(picker.labels()).toEqual(["Plain"]);
  expect(picker.save).toHaveBeenLastCalledWith({ provider: "test", id: "plain" });
});

it("keeps the image picker model-only", async () => {
  const picker = await renderPicker({
    bot: { ...bot, category: "image", modelId: image.id },
    catalog: [image],
  });
  expect(picker.labels()).toEqual(["Image"]);
});

it("carries the requested Bot preference to a more capable model", async () => {
  const picker = await renderPicker({
    bot: { ...bot, modelId: "five", thinkingLevel: "xhigh", thinkingPreference: "max" },
  });
  expect(picker.labels()).toEqual(["Five", "Extra high"]);
  await picker.pick(0, "Full");
  // Model-only: the run resolves the Bot's "max" preference on the new model.
  expect(picker.save).toHaveBeenLastCalledWith({ provider: "test", id: "full" });
  expect(picker.labels()).toEqual(["Full", "Max"]);
});

it("can restore an unavailable override without showing the default model's levels", async () => {
  const picker = await renderPicker({
    override: { provider: "test", id: "removed", thinkingLevel: "max" },
  });
  expect(picker.labels()).toEqual(["removed"]);
  await picker.pick(0, "Restore Bot default");
  expect(picker.save).toHaveBeenLastCalledWith(null);
  expect(picker.labels()).toEqual(["Full", "High"]);
});
