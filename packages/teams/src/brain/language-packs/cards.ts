import type { ToolCardDescriber } from "@pibot/brain/kit";
import { createTranslator } from "@pibot/i18n";
import type { ApprovalFact, LanguagePackEntry } from "@pibot/protocol";
import type { CreatePackPlan } from "./create-pack.ts";
import type { LoadedPackFile, PreparedPackImport } from "./read-pack.ts";

export interface PreparedPackRemove {
  readonly entry: LanguagePackEntry;
  readonly inUse: boolean;
}

function languageLabel(name: string, englishName: string, locale: string) {
  return name === englishName ? `${name} (${locale})` : `${name} / ${englishName} (${locale})`;
}

export function describeImportPackCard(
  loaded: Pick<LoadedPackFile, "pack" | "inspection">,
  options: { file: string; use: boolean },
  language: "zh" | "en",
): { title: string; lead: string; facts: ApprovalFact[] } {
  const t = createTranslator(language);
  const { pack, inspection } = loaded;
  const facts: ApprovalFact[] = [
    {
      kind: "write",
      label: t("piLanguagePacks.label.language"),
      value: languageLabel(pack.name, pack.englishName, pack.locale),
    },
    {
      kind: "write",
      label: t("piLanguagePacks.label.coverage"),
      value: t("piLanguagePacks.value.coverage", { coverage: inspection.coverage }),
    },
  ];
  if (inspection.locked > 0) {
    facts.push({
      kind: "write",
      label: t("piLanguagePacks.label.locked"),
      value: t("piLanguagePacks.value.locked", { count: inspection.locked }),
    });
  }
  if (inspection.invalid > 0) {
    facts.push({
      kind: "write",
      label: t("piLanguagePacks.label.invalid"),
      value: t("piLanguagePacks.value.invalid", { count: inspection.invalid }),
    });
  }
  if (options.use) {
    facts.push({
      kind: "write",
      label: t("piLanguagePacks.label.afterImport"),
      value: t("piLanguagePacks.value.switchAfterImport", { name: pack.name }),
    });
  }
  facts.push({
    kind: "read",
    label: t("piLanguagePacks.label.file"),
    value: options.file,
  });
  return {
    title: t("piLanguagePacks.importTitle", { name: pack.name }),
    lead: t(options.use ? "piLanguagePacks.importAndUseLead" : "piLanguagePacks.importLead", {
      name: pack.name,
    }),
    facts,
  };
}

export const languagePackImportCard: ToolCardDescriber = (_context, _input, language, prepared) => {
  const plan = prepared as PreparedPackImport | undefined;
  const t = createTranslator(language);
  if (!plan || plan.mode === "deferred_read") {
    return {
      title: t("piLanguagePacks.readFirstTitle"),
      lead: t("piLanguagePacks.readFirstLead"),
      facts: plan
        ? [{ kind: "read", label: t("piLanguagePacks.label.file"), value: plan.canonicalPath }]
        : [],
    };
  }
  return describeImportPackCard(plan, { file: plan.canonicalPath, use: plan.use }, language);
};

export const languagePackRemoveCard: ToolCardDescriber = (_context, _input, language, prepared) => {
  const plan = prepared as PreparedPackRemove | undefined;
  const t = createTranslator(language);
  const name = plan?.entry.name ?? "";
  return {
    title: t("piLanguagePacks.removeTitle", { name }),
    lead: t(plan?.inUse ? "piLanguagePacks.removeInUseLead" : "piLanguagePacks.removeLead", {
      name,
    }),
    facts: plan
      ? [
          {
            kind: "write",
            label: t("piLanguagePacks.label.language"),
            value: languageLabel(plan.entry.name, plan.entry.englishName, plan.entry.locale),
          },
        ]
      : [],
  };
};

function formatEstimate(plan: CreatePackPlan, language: "zh" | "en"): string {
  const t = createTranslator(language);
  const tokens = plan.estimatedTokens.toLocaleString(language === "zh" ? "zh-CN" : "en-US");
  const minutes = Math.round(plan.estimatedSeconds / 60);
  const cost =
    plan.estimatedCostUsd !== undefined ? Math.max(0.01, plan.estimatedCostUsd).toFixed(2) : null;
  if (minutes < 1) {
    return cost
      ? t("piLanguagePacks.value.estimateUnderMinuteWithCost", { tokens, cost })
      : t("piLanguagePacks.value.estimateUnderMinute", { tokens });
  }
  return cost
    ? t("piLanguagePacks.value.estimateWithCost", { tokens, minutes, cost })
    : t("piLanguagePacks.value.estimate", { tokens, minutes });
}

export const languagePackCreateCard: ToolCardDescriber = (_context, _input, language, prepared) => {
  const plan = prepared as CreatePackPlan | undefined;
  const t = createTranslator(language);
  const name = plan?.name ?? "";
  if (!plan) {
    return {
      title: t("piLanguagePacks.createTitle", { name }),
      lead: t("piLanguagePacks.createLead"),
      facts: [],
    };
  }
  const facts: ApprovalFact[] = [
    {
      kind: "write",
      label: t("piLanguagePacks.label.language"),
      value: languageLabel(plan.name, plan.englishName, plan.locale),
    },
    {
      kind: "write",
      label: t("piLanguagePacks.label.lines"),
      value:
        plan.resumedCount > 0
          ? t("piLanguagePacks.value.linesResumed", {
              count: plan.remainingLines,
              batches: plan.batchCount,
              resumed: plan.resumedCount,
            })
          : t("piLanguagePacks.value.lines", {
              count: plan.remainingLines,
              batches: plan.batchCount,
            }),
    },
    {
      kind: "write",
      label: t("piLanguagePacks.label.estimate"),
      value: formatEstimate(plan, language),
    },
    {
      kind: "write",
      label: t("piLanguagePacks.label.model"),
      value: plan.model.name || `${plan.model.provider} / ${plan.model.id}`,
    },
  ];
  if (plan.use) {
    facts.push({
      kind: "write",
      label: t("piLanguagePacks.label.afterImport"),
      value: t("piLanguagePacks.value.switchAfterImport", { name: plan.name }),
    });
  }
  return {
    title: t("piLanguagePacks.createTitle", { name }),
    lead: t("piLanguagePacks.createLead"),
    facts,
  };
};
