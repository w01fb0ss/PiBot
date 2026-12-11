import {
  approvalCountdown,
  approvalDeadline,
  approvalExplanation,
  approvalFactText,
  approvalRememberHint,
  approvalText,
  connectorToolLabel,
  isDirectRunApproval,
  isolationReasonText,
  isWindowsDirectRunApproval,
  isWindowsRunDisclosureFact,
  systemServiceLabel,
  yoloNotCoveredText,
} from "@pibot/client-core";
import { ComputerApprovalCard, ComputerApprovalResult } from "@pibot/computer-use/ui";
import { LoginApprovalCard } from "@pibot/credentials/ui";
import { pickLocalized } from "@pibot/i18n";
import { type Approval, isPiManagerCategory, type ToolCallRecord } from "@pibot/protocol";
import {
  ApprovalExplanation,
  approvalStyles as styles,
  useComboboxText,
  useNavigation,
  useRpc,
  useSettings,
  useT,
} from "@pibot/renderer-kit";
import { Button, Combobox, Icon } from "@pibot/ui";
import { useEffect, useRef, useState } from "react";
import { ConnectorApprovalScope } from "./ConnectorApprovalScope.tsx";
import { DraftCard } from "./DraftCard.tsx";
import lively from "./lively.module.css";
import { ManagerApprovalCard } from "./ManagerApprovalCard.tsx";
import { useApprovalFolder } from "./use-approval-folder.ts";
import { WindowsConsentPanel } from "./WindowsConsentPanel.tsx";

const isServiceApproval = (approval: Pick<Approval, "explanation">) =>
  approval.explanation?.some(
    (step) => step.code === "local_service_once" || step.code === "system_service_once",
  ) ?? false;

type Result = NonNullable<ToolCallRecord["approval"]>;
export function ApprovalResult({ result, botId }: { result: Result; botId?: string }) {
  const t = useT();
  const { openBotPermissions, openSettings } = useNavigation();
  const service = isServiceApproval(result);
  const directRun = result.explanation?.some((step) => step.code === "outside_sandbox_once");
  return (
    <div className={result.status === "allowed" ? styles.success : styles.result} role="status">
      {/* Out of date is not a failure: the conversation went on and this step no longer applies. */}
      {result.superseded ? t("approval.superseded") : t(`approval.${result.status}`)}
      <ApprovalExplanation {...approvalExplanation(result, t)} />
      {result.remembered &&
        (directRun ? (
          <Button variant="ghost" onClick={() => openSettings("permissions", "direct-runs")}>
            {t("approval.manageDirectRun")}
          </Button>
        ) : service ? (
          <Button variant="ghost" onClick={() => openSettings("permissions")}>
            {t("approval.revokeServiceHint")}
          </Button>
        ) : (
          botId && (
            <Button variant="ghost" onClick={() => openBotPermissions(botId)}>
              {t("approval.revokeHint")}
            </Button>
          )
        ))}
    </div>
  );
}
export type ApprovalDecision = (
  id: string,
  decision: "allow" | "deny",
  remember: boolean,
  preauthorize?: boolean,
  rememberSecrets?: string[],
) => Promise<void>;
interface ApprovalCardProps {
  approval: Approval;
  conversationId?: string;
  refresh(): Promise<void>;
  decide: ApprovalDecision;
  inbox?: boolean;
  context?: { botName: string; groupName: string };
}
export function ApprovalCard(props: ApprovalCardProps) {
  if (props.approval.draft)
    return (
      <DraftCard
        conversationId={props.approval.conversationId ?? props.conversationId}
        approval={props.approval}
        refresh={props.refresh}
        inbox={props.inbox}
      />
    );
  const request = props.approval.computer;
  // Computer grants carry their own choices and resolve through `computer.grant.resolve`.
  if (request)
    return props.approval.status === "pending" ? (
      <ComputerApprovalCard
        approval={props.approval}
        request={request}
        refresh={props.refresh}
        inbox={props.inbox}
      />
    ) : (
      <ComputerApprovalResult approval={props.approval} request={request} />
    );
  // First automatic login: account choice + the approval buttons, via `credentials.login.resolve`.
  const login = props.approval.login;
  if (login && props.approval.status === "pending")
    return (
      <LoginApprovalCard
        approval={props.approval}
        request={login}
        refresh={props.refresh}
        inbox={props.inbox}
      />
    );
  // The default Pi's management, dispatch and repair cards list each change and remember as a level.
  if (props.approval.status === "pending" && isPiManagerCategory(props.approval.category))
    return (
      <ManagerApprovalCard
        approval={props.approval}
        refresh={props.refresh}
        decide={props.decide}
        inbox={props.inbox}
      />
    );
  return <StandardApprovalCard key={props.approval.id} {...props} />;
}
function StandardApprovalCard({
  approval,
  refresh,
  decide,
  inbox = false,
  context,
  conversationId,
}: ApprovalCardProps) {
  const { t, language } = useSettings();
  const originalText = approvalText(approval, language);
  const comboboxText = useComboboxText();
  const { peer } = useRpc();
  const { openSettings } = useNavigation();
  const [resolving, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [modelOptionId, setModelOptionId] = useState("");
  const [quoteChanged, setQuoteChanged] = useState(false);
  const [secretChanged, setSecretChanged] = useState(false);
  const [connectorChoice, setConnectorChoice] = useState<"once" | "bot" | "all">("once");
  const [consenting, setConsenting] = useState(false);
  const choiceApproval = useRef(approval.id);
  if (choiceApproval.current !== approval.id) {
    choiceApproval.current = approval.id;
    setConnectorChoice("once");
    setConsenting(false);
  }
  const secretVersion = JSON.stringify(approval.secretUses ?? []);
  const secretKey = `${approval.id}:${secretVersion}`;
  const previousSecretKey = useRef(secretKey);
  if (previousSecretKey.current !== secretKey) {
    previousSecretKey.current = secretKey;
    setSecretChanged(false);
  }
  const [now, setNow] = useState(Date.now);
  const active = useRef(true);
  const locked = useRef(false);
  const folder = useApprovalFolder(
    peer,
    approval.id,
    approval.status === "pending",
    locked,
    refresh,
  );
  const busy = resolving || folder.picking;
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const { remaining, pauses, paused, expired } = approvalDeadline(approval, now);
  // The offer comes with the round answer, so it shows only where "allow this round" does.
  const windowsConsentOffer =
    !paused &&
    approval.windowsConsentOffer === true &&
    !!approval.explanation?.some((step) => step.code === "run_allowable");
  const modelOption = paused
    ? undefined
    : approval.modelOptions?.find((option) => option.id === modelOptionId);
  const text = modelOption ? pickLocalized(modelOption.localized, language) : originalText;
  const originalModel = originalText.facts.find((fact) => fact.labelKey === "videoModel");
  const modelOptions =
    originalModel && !paused && approval.modelOptions?.length
      ? [
          { value: "", label: originalModel.value, title: originalModel.value },
          ...approval.modelOptions.map(({ id, label }) => ({ value: id, label, title: label })),
        ]
      : undefined;
  const canRemember =
    !paused &&
    approval.category !== "read_ai_config" &&
    approval.canRemember &&
    approval.rememberOnly !== "secrets" &&
    approval.risk !== "danger";
  const directRunRemember = paused ? undefined : approval.directRunRemember;
  const secretNames = approval.secretUses?.map((secret) => secret.name) ?? [];
  const canRememberSecrets =
    !paused &&
    approval.canRememberSecrets === true &&
    approval.source !== "routine" &&
    !approval.routineRunId &&
    approval.risk !== "danger" &&
    secretNames.length > 0 &&
    secretNames.every((name) => /^[A-Z][A-Z0-9_]{0,63}$/.test(name));
  const canPreauthorize =
    approval.category !== "read_ai_config" &&
    approval.source === "routine" &&
    !!approval.canPreauthorize &&
    approval.risk !== "danger";
  const preauthorizePrimary = canPreauthorize && approval.preauthorizeDefault === true;
  const isRoutineCard = approval.source === "routine" || approval.source === "trial";
  useEffect(() => {
    if (approval.status !== "pending") return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [approval.status]);
  useEffect(() => {
    if (remaining === 0 && approval.status === "pending")
      void refresh().catch(() => {
        if (active.current) setError(true);
      });
  }, [remaining, approval.status, refresh]);
  if (approval.status !== "pending")
    return <ApprovalResult result={approval} botId={approval.botId} />;
  // "Always" remembers only this card's scope, listed on the Bot's profile panel. A token
  // card's "always" remembers only its tokens, never the command (`rememberOnly: "secrets"`).
  const resolve = async (
    decision: "allow" | "deny",
    always = false,
    allowConversation = false,
    rememberSecrets = false,
    allowRound = false,
    grantWindowsConsent = false,
  ) => {
    if (
      !peer ||
      locked.current ||
      expired ||
      (decision === "allow" && (secretChanged || quoteChanged))
    )
      return;
    locked.current = true;
    setBusy(true);
    setError(false);
    try {
      if (directRunRemember && decision === "allow" && always) {
        await peer.call("approvals.resolve", {
          id: approval.id,
          decision,
          remember: false,
          rememberDirectRun: true,
          conversationId: approval.conversationId ?? conversationId,
        });
      } else if (allowRound && decision === "allow") {
        await peer.call("approvals.resolve", {
          id: approval.id,
          decision,
          remember: false,
          allowRun: true,
          ...(grantWindowsConsent && approval.windowsConsentOffer
            ? { grantWindowsConsent: true as const }
            : {}),
          ...((approval.conversationId ?? conversationId)
            ? { conversationId: approval.conversationId ?? conversationId }
            : {}),
        });
      } else if (modelOption && decision === "allow") {
        await peer.call("approvals.resolve", {
          id: approval.id,
          decision,
          remember: false,
          modelOptionId: modelOption.id,
          conversationId: approval.conversationId ?? conversationId,
        });
      } else if (allowConversation && decision === "allow") {
        await peer.call("approvals.resolve", {
          id: approval.id,
          decision,
          remember: false,
          ...(approval.taskWebRead ? { allowTaskWeb: true } : { allowConversation: true }),
          ...(approval.conversationId ? { conversationId: approval.conversationId } : {}),
        });
      } else if (!paused && approval.connectorConsent && decision === "allow") {
        await peer.call("approvals.resolve", {
          id: approval.id,
          decision,
          remember: false,
          connectorConsent: connectorChoice,
          ...((approval.conversationId ?? conversationId)
            ? { conversationId: approval.conversationId ?? conversationId }
            : {}),
        });
      } else
        await decide(
          approval.id,
          decision,
          decision === "allow" && canRemember && always,
          decision === "allow" && canPreauthorize && always,
          decision === "allow" && canRememberSecrets && rememberSecrets ? secretNames : undefined,
        );
      if (decision === "deny" && approval.searchDisclosure && active.current)
        openSettings("models");
      await refresh();
    } catch (cause) {
      if (active.current) {
        setError(true);
        if (
          modelOption &&
          cause instanceof Error &&
          cause.message.includes("video_approval_changed")
        )
          setQuoteChanged(true);
        if (
          typeof cause === "object" &&
          cause !== null &&
          "code" in cause &&
          cause.code === -32602 &&
          "message" in cause &&
          typeof cause.message === "string" &&
          cause.message.includes("Secret consent changed")
        )
          setSecretChanged(true);
      }
      // A failed refresh cannot turn an unconfirmed decision into a successful one.
      try {
        await refresh();
      } catch {
        if (active.current) setError(true);
      }
    } finally {
      locked.current = false;
      if (active.current) setBusy(false);
    }
  };
  if (approval.connectorNetworkSite)
    return (
      <section
        tabIndex={-1}
        id={`approval-${approval.id}`}
        className={`${styles.approval} ${inbox ? styles.inbox : lively.card}`}
        aria-label={t("approval.label")}
      >
        <header>
          <span aria-hidden="true">
            <Icon name="link" />
          </span>
          <strong>{text.title}</strong>
        </header>
        <div className={styles.url}>
          <strong className={styles.networkHost}>{approval.connectorNetworkSite}</strong>
          <small>{t("connectors.network.requestNote")}</small>
        </div>
        {error && <p role="alert">{t("approval.error")}</p>}
        <footer>
          <div className={styles.actions}>
            <Button
              variant="secondary"
              disabled={!peer || busy || expired}
              onClick={() => void resolve("deny")}
            >
              {t("approval.deny")}
            </Button>
            <Button
              loading={busy}
              disabled={!peer || expired}
              onClick={() => void resolve("allow")}
            >
              {t("connectors.network.allowRemember")}
            </Button>
          </div>
        </footer>
      </section>
    );
  const connector = approval.connectorConsent;
  const yoloSkip = yoloNotCoveredText(approval, t);
  const windowsDirectRun = isWindowsDirectRunApproval(approval);
  const directRun = isDirectRunApproval(approval);
  const outsideWrite = approval.facts.some(
    (fact) => fact.kind === "warning" && fact.value === "outside_workplace_write",
  );
  const tokenCard = secretNames.length > 0;
  const tokenCwd = tokenCard ? text.facts.find((fact) => fact.kind === "cwd")?.value : undefined;
  const facts = [
    ...new Map(text.facts.map((fact) => [JSON.stringify(fact), fact])).values(),
  ].filter(
    (fact) =>
      // A token card shows the command, tokens and folder as its own rows (brain adds the
      // token line for the phone and notifications).
      !(
        tokenCard &&
        (fact.kind === "program" ||
          fact.kind === "cwd" ||
          (fact.kind === "warning" &&
            /^(访问令牌（不会显示值）|Access tokens \(values hidden\)):/.test(fact.value)))
      ) &&
      (!connector?.display ||
        !(
          (fact.kind === "read" &&
            [connector.connectorId, connector.display.tool].includes(fact.value)) ||
          (fact.kind === "warning" &&
            /^(记住授权的实际范围|Actual scope of remembered permission):/.test(fact.value) &&
            fact.value.includes(connector.connectorId))
        )) &&
      // Acceptance 2026-11-20: "cannot remember this approval" next to a working "Always allow"
      // for a routine's script; the pinned approval is exactly that script's content.
      !(canPreauthorize && fact.kind === "warning" && fact.value === "incomplete_analysis") &&
      !(
        directRun &&
        fact.kind === "warning" &&
        (fact.value === "outside_sandbox" || fact.value === t("facts.value.outside_sandbox"))
      ) &&
      !(windowsDirectRun && isWindowsRunDisclosureFact(fact, t)) &&
      !(fact.kind === "program" && fact.value.startsWith("script-file:")),
  );
  const sandboxService = isServiceApproval(approval);
  const serviceTarget = approval.facts.findLast((fact) => fact.kind === "network")?.value;
  const systemService = (approval.explanation ?? []).some(
    (step) => step.code === "system_service_once",
  );
  const serviceLabel = !systemService ? serviceTarget : systemServiceLabel(serviceTarget, t);
  // The subtitle names the program (127.0.0.1:5037 · adb); "Why am I asked?" keeps the full path.
  const serviceProgram = approval.facts
    .filter((fact) => fact.kind === "program")
    .map((fact) => fact.value.split(/[/\\]/).pop() || fact.value)
    .join(", ");
  const connectorCall = approval.connectorCall;
  // Routine cards keep the brain's title, which leads with the routine's name.
  const title =
    connectorCall && !approval.routineRunId
      ? t("approval.connectorTitle", {
          bot: connectorCall.bot,
          name: connectorCall.name,
          tool: connectorToolLabel(connectorCall, language, t),
        })
      : text.title;
  const remoteTarget =
    approval.editorSession === true ||
    approval.isolation.reason === "acp_editor_terminal_unisolated" ||
    (approval.isolation.reason === "windows_unisolated" && window.pibot.platform !== "win32") ||
    (approval.grantScope !== undefined &&
      "target" in approval.grantScope &&
      !!approval.grantScope.target &&
      approval.grantScope.target !== "local") ||
    approval.facts.some(
      (fact) => fact.kind === "warning" && /^(?:执行设备|Execution device):\s/.test(fact.value),
    ) ||
    (approval.localized?.en.facts.some(
      (fact) => fact.kind === "warning" && /^Execution device:\s/.test(fact.value),
    ) ??
      false);
  return (
    <section
      tabIndex={-1}
      id={`approval-${approval.id}`}
      className={`${styles.approval} ${inbox ? styles.inbox : lively.card} ${approval.risk === "danger" ? styles.danger : ""}`}
      data-tone={approval.risk === "danger" ? "red" : undefined}
      aria-label={t("approval.label")}
    >
      {context && (
        <p className={styles.context}>
          {t("group.approvalContext", { name: context.botName, group: context.groupName })}
        </p>
      )}
      {yoloSkip && <p className={styles.warning}>{yoloSkip}</p>}
      {!approval.isolation.available &&
        (windowsDirectRun ||
          approval.isolation.reason !== "windows_unisolated" ||
          approval.command) && (
          <p className={styles.warning}>
            {windowsDirectRun
              ? t("facts.value.windows_unisolated")
              : [
                  t(remoteTarget ? "isolation.warning.device" : "isolation.warning"),
                  isolationReasonText(
                    approval.isolation.reason,
                    t,
                    approval.isolation.windowsYoloConsent,
                  ),
                ]
                  .filter(Boolean)
                  .join(" ")}
          </p>
        )}
      {!inbox && (
        <header>
          <span aria-hidden="true">
            {approval.category === "web" ? (
              <svg
                aria-hidden="true"
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <circle cx="12" cy="12" r="9" />
                <ellipse cx="12" cy="12" rx="4" ry="9" />
                <path d="M3 12h18" />
              </svg>
            ) : approval.risk === "danger" ? (
              <Icon name="warning" />
            ) : tokenCard ? (
              <Icon name="key" />
            ) : (
              // A file request under a terminal icon read like a command approval.
              <Icon
                name={
                  ["write_file", "read_file", "list_dir"].includes(approval.category)
                    ? "file"
                    : approval.category === "connector"
                      ? "link"
                      : "terminal"
                }
              />
            )}
          </span>
          <strong>
            {approval.searchDisclosure
              ? t(
                  approval.searchDisclosure?.provider === "keyless"
                    ? "search.keylessDisclosure"
                    : approval.searchDisclosure?.provider === "bing"
                      ? "search.bingDisclosure"
                      : "search.chatDisclosure",
                )
              : title}
          </strong>
        </header>
      )}
      {originalModel && "lead" in text && text.lead && (
        <p className={styles.context}>{text.lead}</p>
      )}
      {approval.risk === "danger" && (
        <p className={styles.risk}>
          {t(directRunRemember ? "approval.dangerReview" : "approval.danger")}
        </p>
      )}
      {directRun && !windowsDirectRun && (
        <p className={styles.risk}>{t("facts.value.outside_sandbox")}</p>
      )}
      {approval.searchDisclosure && (
        <p>
          {t(
            approval.searchDisclosure?.provider === "keyless"
              ? "search.keylessDisclosure"
              : approval.searchDisclosure?.provider === "bing"
                ? "search.bingDisclosure"
                : "search.chatDisclosure",
          )}
          <br />
          {t("search.querySummary", { query: approval.searchDisclosure.querySummary })}
        </p>
      )}
      {tokenCard ? (
        <>
          <dl className={styles.facts}>
            {approval.command && (
              <div>
                <dt>{t("approval.row.command")}</dt>
                <dd>
                  <code style={{ overflowWrap: "anywhere" }}>{approval.command}</code>
                </dd>
              </div>
            )}
            <div>
              <dt>{t("approval.row.tokens")}</dt>
              <dd>
                {t("approval.tokensHidden", { names: secretNames.join(t("tool.group.separator")) })}
              </dd>
            </div>
            {tokenCwd && (
              <div>
                <dt>{t("approval.row.cwd")}</dt>
                <dd>{tokenCwd}</dd>
              </div>
            )}
          </dl>
          <p className={styles.note}>{t("approval.tokenInjection")}</p>
        </>
      ) : sandboxService ? (
        // The website card's target block: inset like the rest of the card, sentence in grey.
        <div className={styles.url}>
          {serviceLabel} · {serviceProgram}
          <small>
            {t(systemService ? "facts.value.system_service" : "facts.value.local_service")}
          </small>
        </div>
      ) : (
        approval.command && (
          <pre className={styles.command}>
            <code>{approval.command}</code>
          </pre>
        )
      )}
      {approval.url && (
        <div className={styles.url}>
          {approval.url}
          <small>{approval.domain}</small>
        </div>
      )}
      <ApprovalExplanation
        {...approvalExplanation(approval, t)}
        collapsedTitle={t("approval.whyAsk")}
      />
      <dl className={styles.facts}>
        {facts.map((fact) => (
          <div
            key={JSON.stringify(fact)}
            className={fact.risk === "danger" ? styles.risk : undefined}
          >
            <dt>{fact.label ?? t(`facts.${fact.labelKey ?? fact.kind}`)}</dt>
            <dd style={fact.kind === "write" ? { whiteSpace: "pre-wrap" } : undefined}>
              {fact.labelKey === "videoModel" && modelOptions ? (
                <Combobox
                  {...comboboxText}
                  label={t("video.model")}
                  placeholder={t("models.selectModel")}
                  hideLabel
                  variant="pill"
                  options={modelOptions}
                  value={modelOption?.id ?? ""}
                  disabled={busy || expired}
                  onValueChange={(id) => {
                    setModelOptionId(id);
                    setQuoteChanged(false);
                    setError(false);
                  }}
                />
              ) : systemService && fact.kind === "network" && fact.value === serviceTarget ? (
                <details>
                  <summary>{t("approval.systemServiceDetails")}</summary>
                  {fact.value}
                </details>
              ) : fact.labelKey === "diff" && approvalFactText(fact, t).length > 320 ? (
                <details>
                  <summary>{t("approval.showDiff")}</summary>
                  {approvalFactText(fact, t)}
                </details>
              ) : (
                approvalFactText(fact, t)
              )}
            </dd>
          </div>
        ))}
      </dl>
      {/* The lasting way is the topic's folder (like /add-dir), never this card. */}
      {outsideWrite && (
        <div className={styles.context}>
          <p>{t("approval.outsideWriteFolderHint")}</p>
          {!paused && approval.canAddWritableFolder && (
            <Button
              variant="secondary"
              disabled={!peer || busy || expired}
              loading={folder.picking}
              onClick={() => void folder.add()}
            >
              {t("approval.addWritableFolder")}
            </Button>
          )}
          {folder.picking && <p role="status">{t("folders.picking")}</p>}
          {folder.error && <p role="alert">{t(folder.error)}</p>}
        </div>
      )}
      {context &&
        canRemember &&
        approval.category === "write_file" &&
        approval.grantScope?.kind === "workplace" && (
          <p className={styles.context}>{t("approval.groupWriteHint")}</p>
        )}
      {!paused && approval.connectorConsent && (
        <ConnectorApprovalScope
          request={approval.connectorConsent}
          choice={connectorChoice}
          setChoice={setConnectorChoice}
          disabled={busy || expired}
        />
      )}

      {!paused && windowsConsentOffer && consenting && (
        <WindowsConsentPanel
          busy={busy}
          disabled={!peer || busy || expired}
          cancel={() => setConsenting(false)}
          agree={() => void resolve("allow", false, false, false, true, true)}
        />
      )}
      {!paused && approval.taskWebRead && <p>{t("approval.taskWebsiteHint")}</p>}
      {!paused && approval.conversationWebDomain && (
        <p>{t("approval.conversationWebsiteHint", { domain: approval.conversationWebDomain })}</p>
      )}
      <footer>
        {directRunRemember && (
          <small>{t("approval.directRunRememberHint", directRunRemember)}</small>
        )}
        {!approval.connectorConsent && (canRemember || canPreauthorize) && (
          <small>{approvalRememberHint(approval, canPreauthorize, t)}</small>
        )}
        {isRoutineCard && !canPreauthorize && approval.nonPreauthorizableReason && (
          <small>{t(`routines.nonRememberable.${approval.nonPreauthorizableReason}`)}</small>
        )}
        {remaining > 0 && (
          <small role="timer">
            {t(pauses ? "approval.chatCountdown" : "approval.countdown", {
              time: approvalCountdown(remaining),
            })}
          </small>
        )}
        {remaining === 0 && (
          <p role="status">{t(paused ? "approval.paused" : "approval.awaitingExpiry")}</p>
        )}
        {error && (
          <p role="alert" className={styles.risk}>
            {t(
              quoteChanged
                ? "errors.video_approval_changed"
                : secretChanged
                  ? "approval.secretChanged"
                  : "approval.error",
            )}
          </p>
        )}
        <div className={styles.actions}>
          <Button
            variant="secondary"
            disabled={!peer || busy || expired}
            onClick={() => void resolve("deny")}
          >
            {t(approval.searchDisclosure ? "search.changeService" : "approval.deny")}
          </Button>
          <Button
            variant={
              (!approval.connectorConsent && (canRemember || preauthorizePrimary)) ||
              canRememberSecrets
                ? "secondary"
                : undefined
            }
            loading={busy}
            disabled={!peer || expired || secretChanged || quoteChanged}
            onClick={() => void resolve("allow")}
          >
            {t(
              approval.connectorConsent
                ? "approval.connectorAllow"
                : approval.searchDisclosure
                  ? "search.allow"
                  : isRoutineCard
                    ? "routines.allowOnce"
                    : "approval.allowOnce",
            )}
          </Button>
          {!approval.connectorConsent &&
            (canRemember || canPreauthorize) &&
            !approval.searchDisclosure && (
              <Button
                variant={canPreauthorize && !preauthorizePrimary ? "secondary" : undefined}
                disabled={!peer || busy || expired}
                onClick={() => void resolve("allow", true)}
              >
                {t(
                  canPreauthorize
                    ? "routines.allowFuture"
                    : sandboxService
                      ? "approval.sandboxRemember"
                      : approval.category === "connector"
                        ? "approval.allowFuture"
                        : "approval.allowAlways",
                )}
              </Button>
            )}
          {directRunRemember && (
            <Button
              variant="secondary"
              disabled={!peer || busy || expired}
              onClick={() => void resolve("allow", true)}
            >
              {t("approval.directRunRemember")}
            </Button>
          )}
          {canRememberSecrets && (
            <Button
              disabled={!peer || busy || expired || secretChanged || quoteChanged}
              onClick={() => void resolve("allow", false, false, true)}
            >
              {t(
                secretNames.length === 1
                  ? "approval.allowTokenAlways"
                  : "approval.allowTokensAlways",
              )}
            </Button>
          )}
          {!paused && approval.explanation?.some((step) => step.code === "run_allowable") && (
            <Button
              variant="secondary"
              title={t("approval.allowRoundHint")}
              disabled={!peer || busy || expired}
              onClick={() => void resolve("allow", false, false, false, true)}
            >
              {t("approval.allowRound")}
            </Button>
          )}
          {windowsConsentOffer && !consenting && (
            <Button
              variant="secondary"
              disabled={!peer || busy || expired}
              onClick={() => setConsenting(true)}
            >
              {t("approval.windowsConsentAgree")}
            </Button>
          )}
          {!paused && (approval.conversationWebDomain || approval.taskWebRead) && (
            <Button
              variant="secondary"
              disabled={!peer || busy || expired}
              onClick={() => void resolve("allow", false, true)}
            >
              {t(approval.taskWebRead ? "approval.allowTaskWeb" : "approval.allowConversation")}
            </Button>
          )}
          {(error || expired) && (
            <Button variant="ghost" onClick={() => void refresh()}>
              {t("common.retry")}
            </Button>
          )}
        </div>
      </footer>
    </section>
  );
}
