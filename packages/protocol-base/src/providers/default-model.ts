import type { z } from "zod";
import type { ModelInfoSchema } from "./providers.ts";

type ModelInfo = z.infer<typeof ModelInfoSchema>;

// OpenCode Go blocks `*-contributor` endpoints by default until a workspace admin turns on
// "Allow paid endpoints that train on request data" under Settings › Privacy
// (https://opencode.ai/docs/console/go/#enable-restricted-models). Deprioritise them in
// automatic model selection so default tests pick a generally available model first.
const RESTRICTED_MODEL_ID = /(?:^|[-/_])contributor(?:$|[-/_])/i;

function isRestrictedModel(model: ModelInfo): boolean {
  return RESTRICTED_MODEL_ID.test(model.id);
}

function pickPriced(models: readonly ModelInfo[]): ModelInfo | undefined {
  let cheapest: ModelInfo | undefined;
  let firstNonFree: ModelInfo | undefined;
  for (const model of models) {
    // Free endpoints can have stricter limits, so prefer a priced alternative when available.
    if (model.cost.input === 0 && model.cost.output === 0) continue;
    firstNonFree ??= model;
    if (model.cost.input === null) continue;
    if (
      !cheapest ||
      cheapest.cost.input === null ||
      model.cost.input < cheapest.cost.input ||
      (model.cost.input === cheapest.cost.input &&
        (model.cost.output ?? Infinity) < (cheapest.cost.output ?? Infinity))
    )
      cheapest = model;
  }
  return cheapest ?? firstNonFree;
}

export function defaultModelFor(models: readonly ModelInfo[]): ModelInfo | undefined {
  const general = models.filter((model) => !isRestrictedModel(model));
  return pickPriced(general) ?? general[0] ?? pickPriced(models) ?? models[0];
}
