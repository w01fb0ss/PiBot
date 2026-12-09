import type { TranslationKey } from "@pibot/i18n";
import { useRpc, useRpcEvent, useSettings } from "@pibot/renderer-kit";
import type {
  SkillImportDetails,
  SkillToolPlan,
  SkillToolResult,
} from "@pibot/skills-contract/full";
import { Button } from "@pibot/ui";
import { useEffect, useRef, useState } from "react";
import styles from "./program-setup.module.css";

export type SkillCliProgram = NonNullable<SkillImportDetails["cliPrograms"]>[number];

/** Reason codes the card has words for; anything else reads as a general failure. */
const REASONS = new Set([
  "install_failed",
  "install_network_failed",
  "install_package_missing",
  "install_wheel_missing",
  "install_timed_out",
  "program_not_in_package",
  "program_missing_after_install",
  "registry_unavailable",
  "isolation_unavailable",
  "node_not_found",
  "platform_unsupported",
  "uv_unsupported_platform",
  "uv_download_failed",
  "uv_checksum_mismatch",
  "uv_network_failed",
  "windows_proxy_credentials",
  "cancelled",
  "plan_changed",
]);

function reasonKey(reason: string | null): TranslationKey {
  return `skills.tools.reason.${reason && REASONS.has(reason) ? reason : "install_failed"}` as TranslationKey;
}

function rpcReason(error: unknown) {
  const code = error instanceof Error ? (error.message.split("\n")[0] ?? "") : "";
  return code === "skill_tool_plan_changed" ? "plan_changed" : "install_failed";
}

function CopyLine({ command }: { command: string }) {
  const { t } = useSettings();
  const [copied, setCopied] = useState(false);
  return (
    <div className={styles.command}>
      <code>{command}</code>
      <Button
        variant="secondary"
        className={styles.mini}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(command);
            setCopied(true);
          } catch {
            // The command stays selectable when clipboard access is unavailable.
            setCopied(false);
          }
        }}
      >
        {t(copied ? "skills.preview.cli.copied" : "skills.tools.copy")}
      </Button>
    </div>
  );
}

type Stage =
  | { at: "idle" }
  | { at: "planning" }
  | { at: "confirm"; plan: SkillToolPlan }
  | { at: "confirmScripts"; plan: SkillToolPlan }
  | { at: "installing"; plan: SkillToolPlan }
  | { at: "installed"; version: string | null }
  | { at: "failed"; reason: string; manual: string | null; retry: boolean }
  | { at: "manual"; manual: string | null };

/**
 * 「Pi Bot 替你装」 for one program a skill needs. A package from npm or PyPI that the skill names
 * gets a card with the exact version and source, and installs into Pi Bot's own folder only after
 * the person confirms. A system program only gets the commands to copy and a re-check; Pi Bot never
 * runs those. Used by the skill details, the import and bring-over previews and the chat step.
 */
export function SkillProgramSetup({
  botId,
  skillName,
  program,
  compact = false,
  onResolved,
}: {
  botId: string;
  skillName: string;
  program: SkillCliProgram;
  /** One line with buttons (lists, chat); the card still opens below it. */
  compact?: boolean;
  /** The program is now available (installed here or found after a re-check). */
  onResolved?(program: string): void;
}) {
  const { t } = useSettings();
  const { peer } = useRpc();
  const [stage, setStage] = useState<Stage>({ at: "idle" });
  const [status, setStatus] = useState(program.status);
  const [checking, setChecking] = useState(false);
  const [stillMissing, setStillMissing] = useState(false);
  const requestId = useRef<string | undefined>(undefined);
  const alive = useRef(true);
  const resolved = useRef(onResolved);
  resolved.current = onResolved;
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => setStatus(program.status), [program.status]);

  const name = program.name;
  if (program.managed)
    return (
      <p className={styles.ok}>
        {t("skills.tools.managed", { name, version: program.managed.version })}
      </p>
    );
  if (status === "found" || stage.at === "installed")
    return (
      <p className={styles.ok} role="status">
        {stage.at === "installed"
          ? t("skills.tools.installed", { name, version: stage.version ?? "" })
          : t("skills.tools.found", { name })}
      </p>
    );

  const plan = async () => {
    const offer = program.offer;
    if (!peer || !offer) return;
    setStage({ at: "planning" });
    try {
      const next = await peer.call(
        "skills.tools.plan",
        { botId, skillName: skillName.slice(0, 200), program: name, offer },
        { timeoutMs: 60_000 },
      );
      if (!alive.current) return;
      if (next.state === "installed") {
        setStage({ at: "installed", version: next.version });
        resolved.current?.(name);
      } else if (next.state === "unsupported" || !next.planHash)
        setStage({
          at: "failed",
          reason: next.reason ?? "",
          manual: next.manualCommand,
          retry: false,
        });
      else setStage({ at: next.state === "installing" ? "installing" : "confirm", plan: next });
      if (next.state === "installing") void install(next);
    } catch (error) {
      if (!alive.current) return;
      setStage({
        at: "failed",
        reason: rpcReason(error),
        manual: program.install ?? null,
        retry: true,
      });
    }
  };

  const install = async (current: SkillToolPlan) => {
    if (!peer || !current.planHash) return;
    requestId.current ??= crypto.randomUUID();
    setStage({ at: "installing", plan: current });
    let result: SkillToolResult;
    try {
      result = await peer.call(
        "skills.tools.install",
        {
          requestId: requestId.current,
          planHash: current.planHash,
          ...(current.requiresUnisolatedConfirmation
            ? { confirmWithoutIsolation: true as const }
            : {}),
          ...(current.requiresScriptsConfirmation ? { confirmScripts: true as const } : {}),
        },
        { timeoutMs: 15 * 60_000 },
      );
    } catch (error) {
      requestId.current = undefined;
      if (!alive.current) return;
      setStage({
        at: "failed",
        reason: rpcReason(error),
        manual: current.manualCommand,
        retry: true,
      });
      return;
    }
    requestId.current = undefined;
    if (!alive.current) return;
    if (result.state === "installed") {
      setStage({ at: "installed", version: result.version });
      resolved.current?.(name);
    } else
      setStage({
        at: "failed",
        reason: result.reason ?? "install_failed",
        manual: result.manualCommand,
        retry: true,
      });
  };

  const decline = (current: SkillToolPlan) => {
    setStage({ at: "idle" });
    if (peer && current.planHash)
      void peer.call("skills.tools.decline", { planHash: current.planHash }).catch(() => {
        // Only the activity record of the decline is lost; nothing was installed either way.
      });
  };

  const recheck = async () => {
    if (!peer) return;
    setChecking(true);
    setStillMissing(false);
    try {
      const { status: next } = await peer.call("skills.tools.check", { program: name });
      if (!alive.current) return;
      setStatus(next);
      if (next === "found") resolved.current?.(name);
      else setStillMissing(true);
    } catch {
      if (alive.current) setStillMissing(true);
    } finally {
      if (alive.current) setChecking(false);
    }
  };

  const recheckButton = (
    <Button
      variant="secondary"
      className={styles.mini}
      loading={checking}
      disabled={!peer || checking}
      onClick={() => void recheck()}
    >
      {t("skills.tools.recheck")}
    </Button>
  );
  const stillMissingLine = stillMissing && (
    <p className={styles.error} role="alert">
      {t("skills.tools.stillMissing", { name })}
    </p>
  );

  // System program (or a skill-only install line Pi Bot does not run): copy and check again.
  if (!program.offer) {
    const commands = program.systemCommands?.length
      ? program.systemCommands
      : program.install
        ? [program.install]
        : [];
    return (
      <div className={styles.setup}>
        <p className={styles.line}>
          {t(commands.length ? "skills.tools.systemCopy" : "skills.tools.systemNoCommand", {
            name,
          })}
        </p>
        {commands.map((command) => (
          <CopyLine key={command} command={command} />
        ))}
        <div className={styles.actions}>{recheckButton}</div>
        {stillMissingLine}
      </div>
    );
  }

  const offer = program.offer;
  const source = offer.manager === "npm" ? "npm" : "PyPI";
  return (
    <div className={styles.setup}>
      {(stage.at === "idle" || stage.at === "planning") && (
        <>
          {!compact && (
            <p className={styles.line}>
              {t("skills.tools.offer", { name, package: offer.package, source })}
            </p>
          )}
          <div className={styles.actions}>
            <Button
              className={styles.mini}
              loading={stage.at === "planning"}
              disabled={!peer || stage.at === "planning"}
              onClick={() => void plan()}
            >
              {t("skills.tools.install")}
            </Button>
            <Button
              variant="ghost"
              className={styles.mini}
              onClick={() => setStage({ at: "manual", manual: program.install ?? null })}
            >
              {t("skills.tools.myself")}
            </Button>
          </div>
        </>
      )}
      {(stage.at === "confirm" || stage.at === "installing") && (
        <section className={styles.card} aria-label={t("skills.tools.cardTitle", { name })}>
          <h4>{t("skills.tools.cardTitle", { name })}</h4>
          <p className={styles.line}>
            {t("skills.tools.cardBody", {
              skill: skillName,
              name,
              package: stage.plan.package,
              version: stage.plan.version ?? "",
              site: stage.plan.source,
            })}
          </p>
          <p className={styles.line}>{t("skills.tools.cardWhere")}</p>
          {/* The isolated-setup promise holds only where the install is isolated; Windows has its own line. */}
          {stage.plan.installScripts && !stage.plan.requiresUnisolatedConfirmation && (
            <p className={styles.line}>{t("skills.tools.cardScripts")}</p>
          )}
          {stage.plan.requiresUnisolatedConfirmation && (
            <p className={styles.line}>
              {t(
                stage.plan.requiresScriptsConfirmation
                  ? "skills.tools.cardWindowsScripts"
                  : "skills.tools.cardWindows",
              )}
            </p>
          )}
          <details className={styles.advanced}>
            <summary>{t("skills.tools.advanced")}</summary>
            <dl>
              <dt>{t("skills.tools.advanced.manager")}</dt>
              <dd>{stage.plan.manager === "npm" ? "npm" : "PyPI (uv)"}</dd>
              <dt>{t("skills.tools.advanced.network")}</dt>
              <dd>
                {stage.plan.networkDomains.length
                  ? stage.plan.networkDomains.join(", ")
                  : t("skills.tools.advanced.networkAll")}
              </dd>
              {stage.plan.folder && (
                <>
                  <dt>{t("skills.tools.advanced.folder")}</dt>
                  <dd>{stage.plan.folder}</dd>
                </>
              )}
              {stage.plan.command && (
                <>
                  <dt>{t("skills.tools.advanced.command")}</dt>
                  <dd>
                    <code>{stage.plan.command}</code>
                  </dd>
                </>
              )}
            </dl>
          </details>
          {stage.at === "installing" ? (
            <p className={styles.line} role="status">
              {t("skills.tools.installing", { name })}
            </p>
          ) : (
            <div className={styles.actions}>
              <Button
                className={styles.mini}
                onClick={() =>
                  stage.plan.requiresScriptsConfirmation
                    ? setStage({ at: "confirmScripts", plan: stage.plan })
                    : void install(stage.plan)
                }
              >
                {t("skills.tools.confirm")}
              </Button>
              <Button variant="ghost" className={styles.mini} onClick={() => decline(stage.plan)}>
                {t("skills.tools.notNow")}
              </Button>
            </div>
          )}
        </section>
      )}
      {stage.at === "confirmScripts" && (
        <section
          className={styles.card}
          role="alertdialog"
          aria-label={t("skills.tools.scriptsTitle", { name })}
        >
          <h4>{t("skills.tools.scriptsTitle", { name })}</h4>
          <p className={styles.line}>
            {t("skills.tools.scriptsBody", { package: stage.plan.package })}
          </p>
          <div className={styles.actions}>
            <Button className={styles.mini} onClick={() => void install(stage.plan)}>
              {t("skills.tools.scriptsConfirm")}
            </Button>
            <Button variant="ghost" className={styles.mini} onClick={() => decline(stage.plan)}>
              {t("common.cancel")}
            </Button>
          </div>
        </section>
      )}
      {stage.at === "failed" && (
        <>
          <p className={styles.error} role="alert">
            {t(reasonKey(stage.reason), { name })}
          </p>
          <div className={styles.actions}>
            {stage.retry && (
              <Button variant="secondary" className={styles.mini} onClick={() => void plan()}>
                {t("common.retry")}
              </Button>
            )}
          </div>
          {stage.manual && (
            <>
              <p className={styles.line}>{t("skills.tools.manualIntro")}</p>
              <CopyLine command={stage.manual} />
            </>
          )}
          <div className={styles.actions}>{recheckButton}</div>
          {stillMissingLine}
        </>
      )}
      {stage.at === "manual" && (
        <>
          <p className={styles.line}>{t("skills.tools.manualIntro")}</p>
          <CopyLine
            command={
              stage.manual ??
              `${offer.manager === "npm" ? "npm install -g" : "uv tool install"} ${offer.package}`
            }
          />
          <div className={styles.actions}>
            {recheckButton}
            <Button
              variant="ghost"
              className={styles.mini}
              onClick={() => setStage({ at: "idle" })}
            >
              {t("skills.tools.back")}
            </Button>
          </div>
          {stillMissingLine}
        </>
      )}
    </div>
  );
}

/**
 * After a skill is removed: programs Pi Bot installed that no saved skill uses any more are
 * offered for removal in plain words. Keeping them is fine; nothing is removed without a click.
 */
export function UnusedProgramsNotice() {
  const { t } = useSettings();
  const { peer } = useRpc();
  const [found, setFound] = useState<{
    botId: string;
    tools: { toolId: string; program: string; version: string }[];
  }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const check = useRef<AbortController | undefined>(undefined);
  useEffect(() => () => check.current?.abort(), []);
  useRpcEvent("skills.changed", ({ reason, botId }) => {
    if (reason !== "removed" || !peer) return;
    check.current?.abort();
    const controller = new AbortController();
    check.current = controller;
    void peer
      .call("skills.tools.unused", {}, { signal: controller.signal, timeoutMs: 60_000 })
      .then(({ tools }) => {
        if (controller.signal.aborted) return;
        setError(false);
        setFound(tools.length ? { botId, tools } : undefined);
      })
      .catch(() => {
        // A failed check only means no removal is offered this time; the programs stay.
      });
  });
  if (!found) return null;
  const remove = async () => {
    if (!peer) return;
    setBusy(true);
    setError(false);
    try {
      for (const tool of found.tools)
        await peer.call("skills.tools.remove", {
          toolId: tool.toolId,
          botId: found.botId,
          confirmed: true,
        });
      setFound(undefined);
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className={styles.notice} role="status">
      <p>
        {t("skills.tools.unused", {
          names: found.tools.map((tool) => `${tool.program} ${tool.version}`).join("、"),
        })}
      </p>
      {error && (
        <p className={styles.error} role="alert">
          {t("skills.tools.removeFailed")}
        </p>
      )}
      <div className={styles.actions}>
        <Button
          variant="secondary"
          className={styles.mini}
          loading={busy}
          disabled={busy}
          onClick={() => void remove()}
        >
          {t("skills.tools.remove")}
        </Button>
        <Button
          variant="ghost"
          className={styles.mini}
          disabled={busy}
          onClick={() => setFound(undefined)}
        >
          {t("skills.tools.keep")}
        </Button>
      </div>
    </div>
  );
}
