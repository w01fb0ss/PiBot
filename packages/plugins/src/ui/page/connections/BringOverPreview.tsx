import type { TranslationKey } from "@pibot/i18n";
import type { Bot, BringOverPreview } from "@pibot/plugins-contract/full";
import { useSettings } from "@pibot/renderer-kit";
import type { SkillImportDetails } from "@pibot/skills-contract";
import { Icon } from "@pibot/ui";
import { memo, useState } from "react";
import { useConnectorsPorts } from "../../shell/ports.tsx";
import styles from "./connections.module.css";
import { PreviewBody, size } from "./SkillImport.tsx";
import type { DiscoveredRow } from "./use-discovery.ts";

type Program = NonNullable<SkillImportDetails["cliPrograms"]>[number];
export type PreviewItem = { row: DiscoveredRow; preview: SkillImportDetails };

/** What one skill needs before it is ready, from the preview the brain already made. */
function attention(preview: SkillImportDetails, resolved: ReadonlySet<string>) {
  const missing = (preview.cliPrograms ?? [])
    .filter((program) => program.status === "missing" && !program.managed)
    .map((program) => program.name)
    .filter((name) => !resolved.has(name));
  const compatibility = preview.compatibility;
  return {
    missing,
    key: !!preview.summary?.bindableEnvironmentVariables?.length,
    unixOnly: !!compatibility?.partial
      .concat(compatibility.unavailable)
      .some((entry) => entry.code === "shell_windows"),
    license: !!preview.summary?.licenses.some((license) => license.gpl || license.agpl),
    template: !!preview.installationTemplate,
  };
}

function ready(needs: ReturnType<typeof attention>) {
  return (
    !needs.missing.length && !needs.key && !needs.unixOnly && !needs.license && !needs.template
  );
}

function Chips({ needs }: { needs: ReturnType<typeof attention> }) {
  const { t } = useSettings();
  const chips: { key: string; text: string; tone: "warn" | "muted" }[] = [];
  if (needs.template)
    chips.push({ key: "template", text: t("connections.preview.chipTemplate"), tone: "muted" });
  if (needs.missing.length)
    chips.push({
      key: "missing",
      text: t("connections.preview.chipMissing", {
        name: needs.missing.slice(0, 2).join("、") + (needs.missing.length > 2 ? " …" : ""),
      }),
      tone: "warn",
    });
  if (needs.key) chips.push({ key: "key", text: t("connections.preview.chipKey"), tone: "warn" });
  if (needs.unixOnly)
    chips.push({ key: "unix", text: t("connections.preview.chipUnix"), tone: "muted" });
  if (needs.license)
    chips.push({ key: "license", text: t("connections.preview.chipLicense"), tone: "muted" });
  return chips.map((chip) => (
    <span key={chip.key} className={styles.previewChip} data-tone={chip.tone}>
      {chip.text}
    </span>
  ));
}

/**
 * One compact row; its own open state means toggling it re-renders only this row. The expanded
 * view is the single-import preview without the saved-token binding (bound on the skill page).
 */
const SkillRow = memo(function SkillRow({
  item,
  botName,
  resolved,
}: {
  item: PreviewItem;
  botName: string;
  resolved: ReadonlySet<string>;
}) {
  const { t } = useSettings();
  const [open, setOpen] = useState(false);
  const { row, preview } = item;
  const needs = attention(preview, resolved);
  return (
    <div className={styles.previewRow}>
      <button
        type="button"
        className={styles.previewRowButton}
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <span className={styles.previewRowText}>
          <b>{preview.document.name}</b>
          <small>
            {row.sourceName} · {size(preview.totalBytes)}
          </small>
        </span>
        <Chips needs={needs} />
        <Icon
          name="chevron"
          size={12}
          style={{ transform: open ? undefined : "rotate(-90deg)", flex: "none" }}
        />
      </button>
      {open && (
        <div className={styles.previewRowBody}>
          <PreviewBody
            details={preview}
            source={row.sourceName}
            botName={botName}
            hidePrograms
            startsOff
          />
          {needs.key && <p className={styles.note}>{t("connections.preview.keyLater")}</p>}
        </div>
      )}
    </div>
  );
});

/**
 * 「带过来之前先看一眼」 for more than one item: a summary of what needs attention, the
 * programs to install once each, and one compact row per item that opens its full details.
 */
export function BatchPreview({
  previews,
  others,
  failures,
  failureName,
  bots,
}: {
  previews: readonly PreviewItem[];
  /** MCP servers and plugins in the same batch; they keep their own import and have no preview. */
  others: readonly DiscoveredRow[];
  failures: readonly Extract<BringOverPreview, { outcome: "failed" }>[];
  failureName(key: string): string;
  bots: readonly Bot[];
}) {
  const { t } = useSettings();
  const { SkillProgramSetup } = useConnectorsPorts();
  // Programs installed (or found again) from the cards above; their chips clear at once.
  const [resolved, setResolved] = useState<ReadonlySet<string>>(() => new Set());
  const resolve = (program: string) =>
    setResolved((current) => (current.has(program) ? current : new Set(current).add(program)));
  const needs = previews.map((item) => attention(item.preview, resolved));
  const importable = previews.filter((_, index) => !needs[index]?.template);
  const keyed = needs.filter((item) => item.key && !item.template).length;
  const unixOnly = needs.filter((item) => item.unixOnly && !item.template).length;
  const licensed = needs.filter((item) => item.license && !item.template).length;
  const templates = needs.filter((item) => item.template).length;
  const missing = needs.filter((item) => item.missing.length && !item.template);
  const missingNames = [...new Set(missing.flatMap((item) => item.missing))];
  const othersNeedKey = (row: DiscoveredRow) =>
    row.secrets.some((secret) => secret.kind === "needed" && !secret.existing);
  const readyCount =
    needs.filter(ready).length + others.filter((row) => !othersNeedKey(row)).length;
  const mcp = others.filter((row) => row.kind === "mcp").length;
  const plugins = others.length - mcp;
  const total = importable.length + others.length;
  // One line per program, however many skills share it (28 lark-* skills need one lark-cli).
  const programs = new Map<string, { program: Program; skills: string[]; botId: string }>();
  for (const { preview } of previews) {
    if (preview.installationTemplate) continue;
    for (const program of preview.cliPrograms ?? []) {
      if (program.status !== "missing" || program.managed) continue;
      const entry = programs.get(program.name);
      if (entry) entry.skills.push(preview.document.name);
      else
        programs.set(program.name, {
          program,
          skills: [preview.document.name],
          botId: preview.botId,
        });
    }
  }
  const lines: { key: string; text: string; tone: "ok" | "warn" }[] = [];
  const add = (count: number, key: TranslationKey, tone: "ok" | "warn", names?: string) => {
    if (count > 0) lines.push({ key, text: t(key, { count, names: names ?? "" }), tone });
  };
  add(readyCount, "connections.preview.batchReady", "ok");
  add(
    missing.length,
    "connections.preview.batchMissing",
    "warn",
    missingNames.slice(0, 3).join("、") + (missingNames.length > 3 ? " …" : ""),
  );
  add(keyed, "connections.preview.batchKeys", "warn");
  add(unixOnly, "connections.preview.batchUnix", "warn");
  add(licensed, "connections.preview.batchLicense", "warn");
  add(templates, "connections.preview.batchTemplate", "warn");
  add(failures.length, "connections.preview.batchFailed", "warn");
  const parts = [
    importable.length && t("connections.preview.batchSkills", { count: importable.length }),
    mcp && t("connections.preview.batchMcp", { count: mcp }),
    plugins && t("connections.preview.batchPlugins", { count: plugins }),
  ].filter(Boolean);
  return (
    <>
      <section className={styles.previewSummary} aria-label={t("connections.preview.title")}>
        <b>{[t("connections.preview.batchTotal", { count: total }), ...parts].join(" · ")}</b>
        {lines.map((line) => (
          <span key={line.key} className={styles.previewSummaryLine} data-tone={line.tone}>
            <span aria-hidden="true">{line.tone === "ok" ? "✓" : "!"}</span>
            {line.text}
          </span>
        ))}
      </section>
      {programs.size > 0 && (
        <section className={styles.previewSection}>
          <h3>{t("connections.preview.programsTitle")}</h3>
          {[...programs.values()].map(({ program, skills, botId }) => (
            <div key={program.name} className={styles.previewProgram}>
              <div className={styles.previewProgramHead}>
                <b>{program.name}</b>
                <small>
                  {skills.length > 1
                    ? t("connections.preview.programUsers", { count: skills.length })
                    : t("connections.preview.programUser", { name: skills[0] ?? "" })}
                </small>
              </div>
              {SkillProgramSetup ? (
                <SkillProgramSetup
                  compact
                  botId={botId}
                  skillName={skills[0] ?? program.name}
                  program={program}
                  onResolved={resolve}
                />
              ) : (
                <span className={styles.note}>
                  {t("connections.preview.missingProgram", {
                    program: program.name,
                    skills: skills.join(", "),
                  })}
                </span>
              )}
            </div>
          ))}
        </section>
      )}
      <section className={styles.previewSection}>
        <h3>{t("connections.preview.allTitle")}</h3>
        <div className={styles.previewList}>
          {previews.map((item) => (
            <SkillRow
              key={item.preview.previewId}
              item={item}
              botName={bots.find((bot) => bot.id === item.preview.botId)?.name ?? ""}
              resolved={resolved}
            />
          ))}
          {others.map((row) => (
            <div key={row.key} className={styles.previewRow}>
              <div className={styles.previewRowButton} data-static="">
                <span className={styles.previewRowText}>
                  <b>{row.name}</b>
                  <small>
                    {row.sourceName} ·{" "}
                    {t(row.kind === "mcp" ? "connections.tab.mcp" : "connections.tab.plugins")}
                  </small>
                </span>
                {othersNeedKey(row) && (
                  <span className={styles.previewChip} data-tone="warn">
                    {t("connections.preview.chipKey")}
                  </span>
                )}
              </div>
            </div>
          ))}
          {failures.map((failure) => (
            <div key={failure.key} className={styles.previewRow}>
              <div className={styles.previewRowButton} data-static="">
                <span className={styles.previewRowText}>
                  <b>{failureName(failure.key)}</b>
                  <small>{t(`connections.reason.${failure.reason}`)}</small>
                </span>
                <span className={styles.previewChip} data-tone="warn">
                  {t("connections.preview.chipFailed")}
                </span>
              </div>
            </div>
          ))}
        </div>
      </section>
    </>
  );
}
