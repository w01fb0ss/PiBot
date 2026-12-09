import {
  type Routine,
  type RoutineDraft,
  RoutineDraftSchema,
  RoutineOutputDefaults,
  RoutineOutputSchema,
  type RoutinePatch,
  RoutineTriggerInputSchema,
  WorkflowBindingSchema,
} from "@pibot/protocol";
import { FolderPicker, type Peer, useRpc, useSettings } from "@pibot/renderer-kit";
import { cronFieldIssue } from "@pibot/routines-contract";
import { Button, IconTile } from "@pibot/ui";
import { useCallback, useEffect, useId, useMemo, useState } from "react";
import { usePages } from "../page/paging.ts";
import { useRoutinePermissions } from "../preauth/PreauthEditor.tsx";
import { useRoutineAction } from "../shell/remote.ts";
import styles from "../shell/routines.module.css";
import { triggerOffered, useTriggerSources } from "../triggers/ConnectionFields.tsx";
import { systemTimezone } from "../triggers/cron.ts";
import { TriggerEditor } from "../triggers/TriggerEditor.tsx";
import { OptionRow, RoutineOptions } from "./RoutineOptions.tsx";
import {
  type PendingAutoApprove,
  RoutinePermissionsSection,
} from "./RoutinePermissionsSection.tsx";
import { useRoutineBot } from "./use-routine-bot.ts";
import { useRoutineFolders } from "./use-routine-folders.ts";

export function routineDraft(routine: Routine): RoutineDraft {
  return {
    botId: routine.botId,
    name: routine.name,
    instructions: routine.instructions,
    triggers: routine.triggers.map((t) => t.config),
    workplace: routine.workplace,
    preauth: routine.preauth.filter((p) => !p.revokedAt).map((p) => p.operation),
    notify: routine.notify,
    maxDurationMin: routine.maxDurationMin,
    carryLastResult: routine.carryLastResult,
    output: routine.output,
    workflow: routine.workflow,
    missedPolicy: routine.missedPolicy,
    enabled: routine.enabled,
  };
}

export interface RoutineSubmitOptions {
  /** Save and immediately start the routine's first run (acting as a trial run). */
  runFirst?: boolean;
  /** Auto-approve confirmation gathered before a new routine has an ID. */
  pendingAutoApprove?: PendingAutoApprove;
}

export interface RoutineEditorProps {
  initial?: RoutinePatch;
  saved?: Routine;
  botId?: string;
  disabled?: boolean;
  submitLabel?: string;
  onceRequest?: import("@pibot/protocol").OnceTimeInput;
  onSubmit(draft: RoutineDraft, options?: RoutineSubmitOptions): Promise<void>;
  onDirtyChange?(dirty: boolean): void;
  onDraftChange?(draft: RoutineDraft): void;
  onAutoApproveUpdated?(): void;
  onPreauthUpdated?(): void;
}

// A caller can supply a partial proposal and its own resolve callback; no separate proposal form is needed.
export function RoutineEditor({
  initial,
  saved,
  botId,
  disabled,
  submitLabel,
  onceRequest,
  onSubmit,
  onDirtyChange,
  onDraftChange,
  onAutoApproveUpdated,
  onPreauthUpdated,
}: RoutineEditorProps) {
  const { t } = useSettings();
  useRpc();
  const moreSettingsId = useId();
  const [draft, setDraft] = useState<RoutineDraft>(() => ({
    botId: botId ?? "",
    name: "",
    instructions: "",
    workplace: { kind: "bot" },
    preauth: [],
    notify: "always",
    maxDurationMin: 30,
    carryLastResult: true,
    missedPolicy: null,
    enabled: true,
    ...initial,
    output: initial?.output ? RoutineOutputSchema.parse(initial.output) : RoutineOutputDefaults,
    workflow: initial?.workflow ? WorkflowBindingSchema.parse(initial.workflow) : null,
    triggers: onceRequest
      ? [{ kind: "once", at: "", timezone: onceRequest.timezone }]
      : initial
        ? (initial.triggers?.map((trigger) => RoutineTriggerInputSchema.parse(trigger)) ?? [])
        : [{ kind: "cron", expr: "30 8 * * *", timezone: systemTimezone() }],
  }));
  const [dirty, setDirty] = useState(false);
  const [invalid, setInvalid] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [pendingAutoApprove, setPendingAutoApprove] = useState<PendingAutoApprove>();
  const action = useRoutineAction();
  const permissions = useRoutinePermissions(draft.botId);
  const folders = useRoutineFolders(
    draft.botId,
    draft.workplace,
    permissions.value?.places,
    (workplace) => update({ workplace }),
  );
  const loadBots = useCallback(
    (peer: Peer, before?: string) => peer.call("bots.list", { before, limit: 50 }),
    [],
  );
  const bots = usePages(loadBots);
  const bot = useRoutineBot(draft.botId);
  const sources = useTriggerSources(draft.botId);
  const noBots =
    !bots.loading && !bots.error && !bots.more && !bots.rows.some((row) => !row.archivedAt);
  // A new routine starts with the main Bot (else the first one) instead of an unselectable
  // placeholder; until a Bot is chosen the work-place picker can only say "loading".
  const fallbackBot =
    bots.rows.find((row) => row.isMain && !row.archivedAt) ??
    bots.rows.find((row) => !row.archivedAt);
  useEffect(() => {
    if (draft.botId || !fallbackBot) return;
    setDraft((current) => (current.botId ? current : { ...current, botId: fallbackBot.id }));
  }, [draft.botId, fallbackBot]);
  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);
  useEffect(() => {
    onDraftChange?.(draft);
  }, [draft, onDraftChange]);
  const update = (patch: Partial<RoutineDraft>) => {
    setDraft((old) => ({ ...old, ...patch }));
    setDirty(true);
    setInvalid(false);
  };
  const validate = () => {
    if (
      bot.blocked ||
      draft.triggers.some(
        (trigger) =>
          (trigger.kind === "cron" && cronFieldIssue(trigger.expr)) ||
          // The retired GitHub card and the cards of a connection, check or calendar
          // this Bot cannot use already say what to pick instead.
          trigger.kind === "github" ||
          !triggerOffered(trigger, sources.value),
      )
    )
      return undefined;
    const parsed = RoutineDraftSchema.safeParse(draft);
    if (!parsed.success) {
      setInvalid(true);
      return undefined;
    }
    return parsed.data;
  };
  const submitDraft = (runFirst: boolean) => {
    const value = validate();
    if (value && !disabled && !action.disabled) {
      void onSubmit(value, {
        runFirst,
        ...(pendingAutoApprove?.enabled ? { pendingAutoApprove } : {}),
      });
    }
  };

  const moreSummary = useMemo(() => {
    const primary = folders.model?.primary;
    const folderBase =
      !primary || primary.id === "home" ? t("routines.summary.botFolder") : primary.name;
    const readonlyCount = folders.model?.readonly.length ?? 0;
    const folderText =
      readonlyCount > 0
        ? t("routines.summary.folderExtra", { name: folderBase, count: readonlyCount })
        : folderBase;
    const parts = [
      folderText,
      t(draft.carryLastResult ? "routines.summary.carry" : "routines.summary.noCarry"),
      t(`routines.summary.notify.${draft.notify}`),
      t("routines.summary.duration", { minutes: draft.maxDurationMin }),
      t(`routines.summary.missed.${draft.missedPolicy ?? "global"}`),
    ];
    if (!draft.enabled) parts.push(t("routines.disabled"));
    return parts.join(" · ");
  }, [folders.model, draft, t]);

  const hasRanOnce = !!saved?.trialCompletedAt;
  const submitDisabled = bot.blocked || noBots || bots.loading || !!bots.error;

  return (
    <form
      className={styles.stack}
      onSubmit={(e) => {
        e.preventDefault();
        submitDraft(!submitLabel && !hasRanOnce);
      }}
    >
      <fieldset className={styles.stack} disabled={disabled || action.disabled}>
        <section className={styles.formCard} data-mark="pink">
          <h2>{t("routines.section.what")}</h2>
          <label className={styles.field}>
            {t("routines.name")}
            <input
              required
              maxLength={40}
              value={draft.name}
              onChange={(e) => update({ name: e.currentTarget.value })}
            />
          </label>
          <label className={styles.field}>
            {t("routines.bot")}
            <select
              required
              value={draft.botId}
              onChange={(e) => {
                setPendingAutoApprove(undefined);
                update({
                  botId: e.currentTarget.value,
                  preauth: [],
                  workplace: { kind: "bot" },
                  workflow: null,
                });
              }}
            >
              <option value="" disabled>
                {t("routines.bot")}
              </option>
              {draft.botId && !bots.rows.some((b) => b.id === draft.botId) && (
                <option value={draft.botId} disabled={bot.blocked}>
                  {bot.value?.name ?? draft.botId}
                </option>
              )}
              {bots.rows.map((row) => (
                <option value={row.id} key={row.id} disabled={!!row.archivedAt}>
                  {row.name}
                </option>
              ))}
            </select>
          </label>
          {bot.value?.kind === "agent" && (
            <p role="note" className={styles.note}>
              {t("routines.agentExecutor")}
            </p>
          )}
          {bot.unsupported && (
            <p role="alert" className={styles.warn}>
              {t("media.routineReferencesUnsupported")}
            </p>
          )}
          {bot.error && (
            <p role="alert" className={styles.error}>
              {t(bot.error)} <Button onClick={bot.refresh}>{t("common.retry")}</Button>
            </p>
          )}
          {bots.more && (
            <Button variant="secondary" disabled={bots.loading} onClick={() => void bots.next()}>
              {t("routines.more")}
            </Button>
          )}
          {bots.error && (
            <p role="alert" className={styles.error}>
              {t(bots.error)} <Button onClick={bots.refresh}>{t("common.retry")}</Button>
            </p>
          )}
          {noBots && (
            <p role="status" className={styles.note}>
              {t("routines.noBots")}
            </p>
          )}
          {/* No workflow picker; the request below is planned on every run. A binding
            kept by migration 0102 (a saved plan, or a failed migration) is saved back unchanged. */}
          <label className={styles.field}>
            {t(draft.workflow ? "workflows.notesOptional" : "routines.instructions")}
            <textarea
              required={!draft.workflow}
              rows={5}
              maxLength={4000}
              value={draft.instructions}
              onChange={(e) => update({ instructions: e.currentTarget.value })}
            />
          </label>
        </section>

        <TriggerEditor
          botId={draft.botId}
          sources={sources}
          initialOnce={onceRequest?.localTime}
          key={`triggers-${draft.botId}`}
          disabled={!!disabled || action.disabled}
          values={draft.triggers}
          change={(triggers) => update({ triggers })}
        />

        {/* An agent's own requests are answered on a card each time; pre-approvals do not
          cover them, so the section is not offered for an agent Bot. */}
        {draft.botId && bot.value?.kind !== "agent" && (
          <RoutinePermissionsSection
            key={`perms-${saved?.id ?? "new"}-${draft.botId}`}
            routineId={saved && saved.botId === draft.botId ? saved.id : undefined}
            routineName={draft.name}
            botId={draft.botId}
            draftPreauth={draft.preauth}
            permissions={permissions.value?.permissions}
            disabled={!!disabled || action.disabled}
            saved={saved && saved.botId === draft.botId ? saved : undefined}
            pendingAutoApprove={pendingAutoApprove}
            onPendingAutoApproveChange={(value) => {
              setPendingAutoApprove(value);
              setDirty(true);
            }}
            onDraftPreauthChange={(preauth) => update({ preauth })}
            onAutoApproveUpdated={onAutoApproveUpdated}
            onPreauthUpdated={onPreauthUpdated}
          />
        )}

        <section className={styles.formCard}>
          <div className={styles.moreHeader}>
            <IconTile icon="more" tone="blue" size="lg" />
            <div className={styles.optText}>
              <strong>{t("routines.moreSettings")}</strong>
              <small>{moreSummary}</small>
            </div>
            <Button
              variant="secondary"
              aria-expanded={moreOpen}
              aria-controls={moreSettingsId}
              onClick={() => setMoreOpen((open) => !open)}
            >
              {t(moreOpen ? "routines.moreSettings.collapse" : "routines.moreSettings.expand")}
            </Button>
          </div>
          {moreOpen && (
            <div id={moreSettingsId} className={styles.optRows}>
              {/* A routine keeps its own folders, chosen with the chat's folder picker. */}
              <OptionRow
                icon="folder"
                tone="amber"
                label={t("routines.workplace")}
                note={t("workspace.boundaryNote")}
              >
                {folders.model ? (
                  <FolderPicker
                    model={folders.model}
                    variant="field"
                    inherit={folders.inherit}
                    disabled={!!disabled || action.disabled || !draft.botId}
                    heading={t("routines.folders.title")}
                  />
                ) : (
                  <span className={styles.note}>{t("common.loading")}</span>
                )}
              </OptionRow>
              <RoutineOptions draft={draft} change={update} />
            </div>
          )}
        </section>

        <div className={styles.formActions}>
          {submitLabel ? (
            <div className={styles.formActionButtons}>
              <Button type="submit" className={styles.toneButton} disabled={submitDisabled}>
                {submitLabel}
              </Button>
            </div>
          ) : hasRanOnce ? (
            <>
              <p className={styles.footerNote}>{t("routines.footer.ranOnceNote")}</p>
              <div className={styles.formActionButtons}>
                <Button type="submit" className={styles.toneButton} disabled={submitDisabled}>
                  {t("common.save")}
                </Button>
              </div>
            </>
          ) : (
            <>
              <p className={styles.footerNote}>{t("routines.footer.firstRunNote")}</p>
              <div className={styles.formActionButtons}>
                <Button
                  variant="secondary"
                  disabled={submitDisabled}
                  onClick={() => submitDraft(false)}
                >
                  {t("routines.saveOnly")}
                </Button>
                <Button type="submit" className={styles.toneButton} disabled={submitDisabled}>
                  {t("routines.saveAndRunFirst")}
                </Button>
              </div>
            </>
          )}
        </div>
      </fieldset>
      {invalid && (
        <p role="alert" className={styles.error}>
          {t("routines.invalid")}
        </p>
      )}
      {action.error && (
        <p role="alert" className={styles.error}>
          {t(action.error)}
        </p>
      )}
    </form>
  );
}
