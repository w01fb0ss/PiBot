import {
  type Approval,
  BOT_BROWSER_APP_ID,
  type ComputerGrantDuration,
  credentialSiteLabel,
  type MethodResults,
  RpcError,
  RpcErrorCodes,
  sameAppId,
} from "@pibot/protocol";
import { useEffect, useState } from "react";
import { Text, View } from "react-native";
import { useLinkState, useRuntime, useSharedText, useText } from "../../runtime/context.tsx";
import { useColors } from "../../theme/use-theme.ts";
import { Banner, Button, ListCard, Switch } from "../../ui/controls.tsx";
import { useToast } from "../../ui/toast.tsx";
import { useApprovals } from "./approvals-context.tsx";
import { useApprovalDeadline } from "./use-approval-deadline.ts";

type Review = MethodResults["approvals.phoneReview"];
type Controls = {
  approval: Approval;
  disabled: boolean;
  paused: boolean;
  notify(allowed: boolean): void;
};

export function SpecialApprovalControls({ approval }: { approval: Approval }) {
  const runtime = useRuntime();
  const { peer, status } = useLinkState();
  const t = useText();
  const toast = useToast();
  const { paused, expired, label } = useApprovalDeadline(approval);
  const colors = useColors();
  const { action } = useApprovals();
  const [review, setReview] = useState<Review>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt explicitly reloads this read.
  useEffect(() => {
    setReview(undefined);
    setFailed(false);
    if (status !== "online" || !peer) return;
    const controller = new AbortController();
    void runtime.call("approvals.phoneReview", { id: approval.id }, controller.signal).then(
      (value) => {
        if (!controller.signal.aborted) setReview(value);
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        if (
          error instanceof RpcError &&
          (error.code === RpcErrorCodes.methodNotFound || error.code === RpcErrorCodes.unsupported)
        ) {
          setReview({ kind: "desktop" });
        } else setFailed(true);
      },
    );
    return () => controller.abort();
  }, [approval.id, peer, runtime, status, attempt]);

  if (status !== "online") return null;
  if (review?.kind === "desktop")
    return <Banner tone="warn" icon="laptop" text={t("desktopOnly")} />;
  if (failed)
    return (
      <Banner
        tone="warn"
        text={t("approvalReviewUnavailable")}
        action={{ title: t("pendingRetry"), onPress: () => setAttempt((n) => n + 1) }}
      />
    );
  if (!review) return null;
  const props = {
    approval,
    disabled: action.busy || expired,
    paused,
    notify: (allowed: boolean) => toast(t(allowed ? "allowedToast" : "deniedToast")),
  };
  return (
    <View style={{ gap: 8 }}>
      <Text style={{ color: colors.text2 }}>{label}</Text>
      {review.kind === "draft" ? (
        <DraftControls {...props} review={review} />
      ) : approval.computer ? (
        <ComputerControls {...props} request={approval.computer} />
      ) : approval.login ? (
        <LoginControls {...props} request={approval.login} />
      ) : null}
    </View>
  );
}

function ComputerControls({
  request,
  approval,
  disabled,
  paused,
  notify,
}: Controls & { request: NonNullable<Approval["computer"]> }) {
  const shared = useSharedText();
  const t = useText();
  const colors = useColors();
  const approvals = useApprovals();
  const isAlways = (id: string) => request.alwaysAppIds.some((app) => sameAppId(app, id));
  const apps = request.apps.filter((app) => !sameAppId(app.id, BOT_BROWSER_APP_ID));
  const [selected, setSelected] = useState(
    () =>
      new Set(
        apps
          .filter((app) => !app.blocked && (app.suggested || isAlways(app.id)))
          .map((app) => app.id),
      ),
  );
  const [duration, setDuration] = useState<ComputerGrantDuration>("task");
  const [foregroundAsk, setForegroundAsk] = useState(true);
  const [coordinates, setCoordinates] = useState(false);
  const [remember, setRemember] = useState(false);
  const external = approval.explanation?.some((step) => step.code === "external_request_approval");
  const isRoutineCard = approval.source === "routine" || approval.source === "trial";
  const canPreauthorize =
    !paused &&
    !external &&
    approval.source === "routine" &&
    approval.canPreauthorize === true &&
    approval.risk !== "danger" &&
    !(request.modelAcceptsImages === true && coordinates);
  const canAlways = !external && !isRoutineCard && !approval.routineRunId && !paused;
  const decide = async (allow: boolean) => {
    const response = await approvals.resolveSpecial(
      approval,
      "computer.grant.resolve",
      allow
        ? {
            approvalId: approval.id,
            decision: "allow",
            apps: [...selected],
            duration,
            foregroundAsk,
            allowCoordinates: request.modelAcceptsImages === true && coordinates,
            ...(remember && canAlways ? { always: true } : {}),
            ...(remember && canPreauthorize ? { preauthorize: true } : {}),
          }
        : { approvalId: approval.id, decision: "deny" },
      allow,
    );
    if (response) notify(allow);
  };
  return (
    <ListCard style={{ padding: 12, gap: 10 }}>
      <Text style={{ color: colors.text }}>
        {shared(`computerUse.card.reason.${request.reason}`)}
      </Text>
      {apps.map((app) => (
        <Choice
          key={app.id}
          label={app.blocked ? `${app.name} · ${shared("computerUse.card.blocked")}` : app.name}
          on={selected.has(app.id)}
          disabled={disabled || app.blocked}
          change={(on) =>
            setSelected((previous) => {
              const next = new Set(previous);
              if (on) next.add(app.id);
              else next.delete(app.id);
              return next;
            })
          }
        />
      ))}
      <Text style={{ color: colors.text2 }}>{shared("computerUse.card.duration")}</Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        {(["task", "today"] as const).map((value) => (
          <Button
            key={value}
            title={shared(`computerUse.duration.${value}`)}
            variant={duration === value ? "prim" : "ghost"}
            disabled={disabled}
            onPress={() => setDuration(value)}
          />
        ))}
      </View>
      <Choice
        label={shared("computerUse.card.foregroundAsk")}
        on={foregroundAsk}
        disabled={disabled}
        change={setForegroundAsk}
      />
      {request.modelAcceptsImages === true && (
        <>
          <Choice
            label={shared("computerUse.card.coordinates")}
            on={coordinates}
            disabled={disabled}
            change={setCoordinates}
          />
          <Text style={{ color: colors.text2 }}>
            {request.providerName
              ? shared("computerUse.card.noticeProvider", { provider: request.providerName })
              : shared("computerUse.card.noticeLocal")}
          </Text>
          <Text style={{ color: colors.text2 }}>{shared("computerUse.card.noticeScope")}</Text>
        </>
      )}
      {canPreauthorize && (
        <Text style={{ color: colors.text2 }}>{shared("routines.computerPreauth.note")}</Text>
      )}
      {request.coordinatesRequested && request.modelAcceptsImages !== true && (
        <Text style={{ color: colors.text2 }}>{shared("computerUse.card.noticeNoImages")}</Text>
      )}
      {(canPreauthorize || canAlways) && (
        <Choice
          label={shared(
            canPreauthorize ? "routines.computerPreauth.allowApps" : "computerUse.card.alwaysNote",
          )}
          on={remember}
          disabled={disabled}
          change={setRemember}
        />
      )}
      {!canAlways && !canPreauthorize && (
        <Text style={{ color: colors.text2 }}>
          {approval.nonPreauthorizableReason && isRoutineCard
            ? shared(`routines.nonRememberable.${approval.nonPreauthorizableReason}`)
            : t("rememberNo")}
        </Text>
      )}
      <DecisionButtons
        allowLabel={t("allow")}
        disabled={disabled}
        allowDisabled={!selected.size}
        decide={decide}
      />
    </ListCard>
  );
}

function LoginControls({
  request,
  approval,
  disabled,
  paused,
  notify,
}: Controls & { request: NonNullable<Approval["login"]> }) {
  const shared = useSharedText();
  const t = useText();
  const colors = useColors();
  const approvals = useApprovals();
  const site = credentialSiteLabel(request.site);
  const [account, setAccount] = useState(
    request.accounts.length === 1 ? request.accounts[0]?.id : undefined,
  );
  const [remember, setRemember] = useState(false);
  const canRemember =
    !paused &&
    request.accounts.length === 1 &&
    (approval.canRemember || approval.canPreauthorize === true);
  const decide = async (allow: boolean) => {
    const response = await approvals.resolveSpecial(
      approval,
      "credentials.login.resolve",
      {
        approvalId: approval.id,
        decision: allow ? "allow" : "deny",
        ...(allow && account ? { credentialId: account } : {}),
        remember: allow && canRemember && remember && !approval.routineRunId,
        ...(allow && canRemember && remember && approval.routineRunId
          ? { preauthorize: true }
          : {}),
      },
      allow,
    );
    if (response) notify(allow);
  };
  return (
    <ListCard style={{ padding: 12, gap: 10 }}>
      <Text selectable style={{ color: colors.text }}>
        {site}
      </Text>
      <Text style={{ color: colors.text2 }}>{shared("credentials.card.choose")}</Text>
      {request.accounts.map((choice) => (
        <Choice
          key={choice.id}
          label={choice.label}
          on={account === choice.id}
          disabled={disabled}
          change={(on) => setAccount(on ? choice.id : undefined)}
        />
      ))}
      <Text style={{ color: colors.text2 }}>{shared("credentials.card.secretNote")}</Text>
      {request.accounts.length > 1 && (
        <Text style={{ color: colors.text2 }}>{shared("credentials.card.multiNote")}</Text>
      )}
      {canRemember && (
        <Choice
          label={shared(
            approval.routineRunId
              ? "credentials.card.routineAlwaysHint"
              : "credentials.card.alwaysHint",
            { site },
          )}
          on={remember}
          disabled={disabled}
          change={setRemember}
        />
      )}
      {!canRemember && <Text style={{ color: colors.text2 }}>{t("rememberNo")}</Text>}
      <DecisionButtons
        allowLabel={t("allow")}
        disabled={disabled}
        allowDisabled={!account}
        decide={decide}
      />
    </ListCard>
  );
}

function DraftControls({
  review,
  approval,
  disabled,
  notify,
}: Controls & { review: Extract<Review, { kind: "draft" }> }) {
  const approvals = useApprovals();
  const t = useText();
  const shared = useSharedText();
  const calendar = approval.draft?.operation === "calendar_create";
  const toast = useToast();
  const colors = useColors();
  const decide = async (allow: boolean) => {
    const result = await approvals.resolveSpecial(
      approval,
      "drafts.resolve",
      {
        approvalId: approval.id,
        action: allow ? "send" : "discard",
        ...(allow ? { reviewedDigest: review.contentDigest } : {}),
      },
      allow,
    );
    if (result)
      if (!allow || result.status === "sent") notify(allow);
      else toast(t("approvalDraftCheckResult"));
  };
  return (
    <ListCard style={{ padding: 12, gap: 10 }}>
      <Text style={{ color: colors.text }}>
        {calendar
          ? shared("draft.calendar.confirmation")
          : t(approval.draft?.identity === "user" ? "approvalDraftAsYou" : "approvalDraftAsBot")}
      </Text>
      {!!approval.draft?.connectorName && (
        <Text style={{ color: colors.text2 }}>{approval.draft.connectorName}</Text>
      )}
      <Text selectable style={{ color: colors.text }}>
        {review.target}
      </Text>
      <Text selectable style={{ color: colors.text }}>
        {review.content}
      </Text>
      <DecisionButtons
        allowLabel={calendar ? shared("draft.calendar.create") : t("approvalDraftSend")}
        denyLabel={calendar ? shared("draft.calendar.discard") : t("approvalDraftDiscard")}
        disabled={disabled}
        decide={decide}
      />
    </ListCard>
  );
}

function Choice({
  label,
  on,
  disabled,
  change,
}: {
  label: string;
  on: boolean;
  disabled: boolean;
  change(on: boolean): void;
}) {
  const colors = useColors();
  return (
    <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
      <Text style={{ flex: 1, color: colors.text }}>{label}</Text>
      <Switch label={label} value={on} disabled={disabled} onValueChange={change} />
    </View>
  );
}

function DecisionButtons({
  allowLabel,
  denyLabel,
  disabled,
  allowDisabled,
  decide,
}: {
  allowLabel: string;
  denyLabel?: string;
  disabled: boolean;
  allowDisabled?: boolean;
  decide(allow: boolean): Promise<void>;
}) {
  const t = useText();
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", gap: 8 }}>
      <Button
        title={denyLabel ?? t("deny")}
        disabled={disabled}
        onPress={() => void decide(false)}
      />
      <Button
        title={allowLabel}
        variant="prim"
        icon="face"
        disabled={disabled || allowDisabled}
        onPress={() => void decide(true)}
      />
    </View>
  );
}
