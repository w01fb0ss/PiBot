import { describe, expect, it } from "vitest";
import type { z } from "zod";
import { defaultModelFor } from "./default-model.ts";
import type { ModelInfoSchema } from "./providers.ts";

type ModelInfo = z.infer<typeof ModelInfoSchema>;

function model(
  id: string,
  input: number | null,
  output: number | null,
  provider = "opencode-go",
): ModelInfo {
  return {
    provider,
    id,
    name: id,
    contextWindow: 128_000,
    input: ["text"],
    reasoning: false,
    cost: { input, output, cacheRead: 0, cacheWrite: 0 },
  };
}

describe("defaultModelFor", () => {
  it("skips restricted contributor-tier models when standard priced models exist", () => {
    const models = [
      model("muse-spark-1.2-contributor", 0.1, 0.2),
      model("muse-spark-1.3-contributor", 0.1, 0.2),
      model("upstage/solar-pro-4-contributor", 0.09, 0.36),
      model("iceman-contributor-free", 0, 0),
      model("beam-free", 0, 0),
      model("claude-haiku-5-5", 0.1, 0.5),
      model("deepseek-v4.1-flash", 0.15, 0.6),
    ];
    expect(defaultModelFor(models)?.id).toBe("claude-haiku-5-5");
  });

  it("prefers a general free model over a priced contributor model when no standard priced model exists", () => {
    const models = [
      model("muse-spark-1.3-contributor", 0.1, 0.3),
      model("muse-spark-1.2-contributor", 0.1, 0.2),
      model("beam-free", 0, 0),
    ];
    expect(defaultModelFor(models)?.id).toBe("beam-free");
  });

  it("falls back to contributor-tier models only when no general model exists", () => {
    const pricedOnly = [
      model("iceman-contributor-free", 0, 0),
      model("muse-spark-1.3-contributor", 0.1, 0.3),
      model("muse-spark-1.2-contributor", 0.1, 0.2),
    ];
    expect(defaultModelFor(pricedOnly)?.id).toBe("muse-spark-1.2-contributor");

    const freeOnly = [model("iceman-contributor-free", 0, 0)];
    expect(defaultModelFor(freeOnly)?.id).toBe("iceman-contributor-free");
  });

  it("prefers a general free model over a contributor free model when all models are free", () => {
    const models = [model("iceman-contributor-free", 0, 0), model("beam-free", 0, 0)];
    expect(defaultModelFor(models)?.id).toBe("beam-free");
  });

  it("preserves catalog order when pricing is unknown", () => {
    const models = [
      model("muse-spark-1.2-contributor", null, null),
      model("gpt-5.4-mini", null, null),
      model("gpt-5.4", null, null),
    ];
    expect(defaultModelFor(models)?.id).toBe("gpt-5.4-mini");
  });

  it("returns undefined for an empty list", () => {
    expect(defaultModelFor([])).toBeUndefined();
  });
});
