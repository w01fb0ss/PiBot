import { describe, expect, it } from "vitest";
import { resolveTestModelId } from "./provider-catalog.ts";

describe("resolveTestModelId", () => {
  const models = [
    { provider: "opencode-go", id: "deepseek-v4.1-flash" },
    { provider: "opencode-go", id: "claude-haiku-5-5" },
    { provider: "openai", id: "gpt-5-mini" },
  ];

  it("prefers settings.defaultModel when it belongs to the selected provider", () => {
    expect(
      resolveTestModelId({
        providerId: "opencode-go",
        models,
        defaultModel: { provider: "opencode-go", id: "deepseek-v4.1-flash" },
        mainBot: { modelProvider: "openai", modelId: "gpt-5-mini" },
      }),
    ).toBe("deepseek-v4.1-flash");

    expect(
      resolveTestModelId({
        providerId: "opencode-go",
        models,
        defaultModel: { provider: "opencode-go", id: "deepseek-v4.1-flash" },
        mainBot: { modelProvider: "opencode-go", modelId: "claude-haiku-5-5" },
      }),
    ).toBe("deepseek-v4.1-flash");
  });

  it("falls back to the main Bot model when global default is elsewhere or removed", () => {
    expect(
      resolveTestModelId({
        providerId: "opencode-go",
        models,
        defaultModel: { provider: "openai", id: "gpt-5-mini" },
        mainBot: { modelProvider: "opencode-go", modelId: "claude-haiku-5-5" },
      }),
    ).toBe("claude-haiku-5-5");

    expect(
      resolveTestModelId({
        providerId: "opencode-go",
        models,
        defaultModel: { provider: "opencode-go", id: "retired-model" },
        mainBot: { modelProvider: "opencode-go", modelId: "claude-haiku-5-5" },
      }),
    ).toBe("claude-haiku-5-5");
  });

  it("returns undefined when neither saved selection is in the provider catalog", () => {
    expect(
      resolveTestModelId({
        providerId: "opencode-go",
        models,
        defaultModel: { provider: "opencode-go", id: "missing-model" },
        mainBot: { modelProvider: "openai", modelId: "gpt-5-mini" },
      }),
    ).toBeUndefined();
  });
});
