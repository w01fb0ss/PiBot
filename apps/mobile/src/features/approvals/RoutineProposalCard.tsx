import { routinePreauthScopeText, routineScheduleText } from "@pibot/client-core";
import type { RoutineProposal } from "@pibot/protocol";
import { useState } from "react";
import { Text, View } from "react-native";
import {
  useLanguage,
  useLinkState,
  useRuntime,
  useSharedText,
  useText,
} from "../../runtime/context.tsx";
import { confirmLocally } from "../../runtime/local-auth.ts";
import { useAction } from "../../runtime/use-action.ts";
import { type } from "../../theme/scale.ts";
import { useColors } from "../../theme/use-theme.ts";
import { BotAvatar } from "../../ui/avatar.tsx";
import { Button, ErrorLine, ListCard } from "../../ui/controls.tsx";
import { useToast } from "../../ui/toast.tsx";
import { useRemoteValue } from "../chat/controls/use-remote-value.ts";
import { useConversations } from "../conversations/conversations-context.tsx";
import { botLook } from "../conversations/model.ts";
import { grantsPermissions, needsComputer, resolveProposal } from "./routine-proposals.ts";

const DRAFT_FIELDS = new Set([
  "botId",
  "name",
  "instructions",
  "triggers",
  "workplace",
  "preauth",
  "notify",
  "maxDurationMin",
  "carryLastResult",
  "output",
  "missedPolicy",
  "enabled",
]);

/**
 * A Bot's routine proposal on the phone: what the desktop card would save, read-only, with
 * create / decline. Every change of detail stays in the computer's editor; the answer goes
 * through the same brain service as the desktop card.
 */
export function RoutineProposalCard({
  proposal,
  flush,
  onOpenChat,
}: {
  proposal: RoutineProposal;
  /** Inside a chat row the card spans the row; in the approvals list it keeps the page margin. */
  flush?: boolean;
  onOpenChat?: () => void;
}) {
  const colors = useColors(),
    t = useText(),
    shared = useSharedText(),
    language = useLanguage(),
    toast = useToast(),
    runtime = useRuntime(),
    mobile = useLinkState(),
    conversations = useConversations();
  const action = useAction(`${mobile.selectedId}:routineproposal:${proposal.id}`, mobile.peer);
  const [answered, setAnswered] = useState<RoutineProposal>();
  const view = answered?.id === proposal.id ? answered : proposal;
  const update = !!view.payload.routineId;
  // An update proposes only what changes; the rest is read from the routine it changes.
  const base = useRemoteValue(
    update && view.status === "open" ? `routineproposal:base:${view.payload.routineId}` : undefined,
    (signal) => runtime.call("routines.get", { id: view.payload.routineId as string }, signal),
    ["routines.changed"],
  ).value;
  const draft = view.status === "accepted" ? view.payload.acceptedDraft : undefined;
  const name = draft?.name ?? view.payload.draft.name ?? base?.name;
  const instructions = draft?.instructions ?? view.payload.draft.instructions ?? base?.instructions;
  const triggers =
    draft?.triggers ?? view.payload.draft.triggers ?? base?.triggers.map((item) => item.config);
  const grants = draft?.preauth ?? view.payload.draft.preauth ?? [];
  const bot = conversations.bots.get(draft?.botId ?? view.payload.draft.botId ?? view.botId);
  const open = view.status === "open";
  const missing = needsComputer(view);
  const missingText = view.payload.missingFields
    .map((field) =>
      DRAFT_FIELDS.has(field)
        ? shared(`routineProposal.field.${field}` as "routineProposal.field.name")
        : field,
    )
    .join(language === "zh" ? "、" : ", ");
  const answer = async (accept: boolean) => {
    const result = await action.run((signal) =>
      resolveProposal(
        runtime,
        view,
        accept,
        (unlockSignal) => confirmLocally(t("rpUnlock"), t("cancel"), unlockSignal),
        signal,
      ),
    );
    if (!result) return;
    setAnswered(result);
    toast(t(!accept ? "rpDeclined" : update ? "rpUpdated" : "rpCreated"));
  };
  const label = [type.small, { color: colors.text2 }];
  const body = [type.preview, { color: colors.text }];
  return (
    <ListCard flush={flush}>
      <View style={{ padding: 14, gap: 8 }}>
        <Text style={[type.small, { color: open ? colors.warn : colors.text2 }]}>
          {shared(update ? "routineProposal.update" : "routineProposal.create")}
        </Text>
        <Text style={[type.rowTitle, { color: colors.text }]} numberOfLines={2}>
          {name ?? shared("routineProposal.untitled")}
        </Text>
        {bot && (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <BotAvatar bot={botLook(bot)} size={22} state={open ? "waiting" : "idle"} />
            <Text style={label}>{t("rpBot", { name: bot.name })}</Text>
          </View>
        )}
        {!!triggers?.length && (
          <View style={{ gap: 2 }}>
            <Text style={label}>{t("rpWhen")}</Text>
            {triggers.map((trigger) => (
              <Text key={JSON.stringify(trigger)} style={body}>
                {routineScheduleText(trigger, language)}
              </Text>
            ))}
          </View>
        )}
        {!!instructions && (
          <View style={{ gap: 2 }}>
            <Text style={label}>{t("rpWhat")}</Text>
            <Text style={body} numberOfLines={8} selectable>
              {instructions}
            </Text>
          </View>
        )}
        <View style={{ gap: 2 }}>
          <Text style={label}>{t("rpGrants")}</Text>
          {grants.length ? (
            grants.map((operation) => (
              <Text key={JSON.stringify(operation)} style={body}>
                {routinePreauthScopeText(operation, shared)}
              </Text>
            ))
          ) : (
            <Text style={body}>{t("rpNoGrants")}</Text>
          )}
          {open &&
            view.payload.blockedPreauth.map(({ operation }) => (
              <Text key={JSON.stringify(operation)} style={[type.preview, { color: colors.warn }]}>
                {`${routinePreauthScopeText(operation, shared)} · ${shared("routineProposal.blocked")}`}
              </Text>
            ))}
        </View>
        {!open ? (
          <Text
            accessibilityRole="text"
            style={[type.preview, { color: view.status === "accepted" ? colors.ok : colors.text2 }]}
          >
            {shared(
              view.status === "accepted"
                ? "routineProposal.accepted"
                : view.status === "declined"
                  ? "routineProposal.declined"
                  : "routineProposal.expired",
            )}
          </Text>
        ) : (
          <>
            {view.payload.questions?.map((question) => (
              <Text key={question} style={[type.preview, { color: colors.warn }]}>
                {question}
              </Text>
            ))}
            {missing && (
              <Text style={[type.preview, { color: colors.warn }]}>
                {t("rpNeedsComputer", { fields: missingText })}
              </Text>
            )}
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 4 }}>
              {!missing && (
                <Button
                  variant="prim"
                  icon={grantsPermissions(view) ? "face" : undefined}
                  title={t(update ? "rpSave" : "rpCreate")}
                  disabled={mobile.status !== "online" || action.busy}
                  onPress={() => void answer(true)}
                />
              )}
              <Button
                title={t("rpDecline")}
                disabled={mobile.status !== "online" || action.busy}
                onPress={() => void answer(false)}
              />
              {onOpenChat && (
                <Button variant="ghost" title={t("rpOpenChat")} onPress={onOpenChat} />
              )}
            </View>
            <Text style={label}>{t("rpEditOnComputer")}</Text>
          </>
        )}
        <ErrorLine text={action.error && t(action.error)} />
      </View>
    </ListCard>
  );
}
