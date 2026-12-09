import type { createTranslator } from "@pibot/i18n";

/** Planner shorthand has a reader-facing label; a supplied description always takes precedence. */
export function groupAcceptanceLabel(
  item: { id: string; label?: string; programCheck?: { relativeFile: string | null } },
  t: ReturnType<typeof createTranslator>,
) {
  // The marker travels in the existing criterion text field; render its fixed prefix
  // in the viewer's language without translating the planner's subject.
  const screenshot = /^(?:Screenshot evidence:|截图凭证[:：])\s*(.*)$/iu.exec(item.label ?? "");
  const label =
    (screenshot
      ? t("group.collaboration.screenshotEvidence", { subject: screenshot[1] ?? "" })
      : item.label) ??
    (item.programCheck
      ? t("group.collaboration.programCheck")
      : item.id === "verdict"
        ? t("group.collaboration.reviewVerdict")
        : item.id);
  return item.programCheck?.relativeFile ? `${label} · ${item.programCheck.relativeFile}` : label;
}
