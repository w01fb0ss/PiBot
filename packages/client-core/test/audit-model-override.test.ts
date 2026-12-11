import { createTranslator } from "@pibot/i18n";
import type { AuditEntry } from "@pibot/protocol";
import { expect, it } from "vitest";
import { auditSummary } from "../src/audit/presentation.ts";

it.each(["topic.model_override", "group.task.model_override"] as const)(
  "presents the scoped thinking level for %s and retains model-only and clear summaries",
  (kind) => {
    const entry: AuditEntry = {
      id: crypto.randomUUID(),
      botId: crypto.randomUUID(),
      at: new Date().toISOString(),
      kind,
      summary: "",
      detail: { modelId: "demo", thinkingLevel: "xhigh" },
      runId: null,
    };
    const t = createTranslator("en");
    expect(auditSummary(entry, t)).toBe("Set model to demo (thinking level: Extra high)");
    expect(auditSummary(entry, createTranslator("zh"))).toContain(
      createTranslator("zh")("models.thinking.xhigh"),
    );
    expect(auditSummary({ ...entry, detail: { modelId: "demo" } }, t)).toBe("Set model to demo");
    expect(auditSummary({ ...entry, detail: { reasonCode: "clear" } }, t)).toBe(
      t("audit.summary.modelOverride.clear"),
    );
  },
);
