import { approvalPausesAtDeadline } from "@pibot/client-core";
import { useRouter } from "expo-router";
import { RefreshControl, ScrollView, View } from "react-native";
import { useLinkState, useText } from "../../runtime/context.tsx";
import { space } from "../../theme/scale.ts";
import { useColors } from "../../theme/use-theme.ts";
import { Button, EmptyState, ErrorLine, FootNote } from "../../ui/controls.tsx";
import { OfflineBanner, TabHeader } from "../../ui/headers.tsx";
import { useTabBarInset } from "../../ui/tab-bar.tsx";
import { ApprovalCard } from "./ApprovalCard.tsx";
import { useApprovals } from "./approvals-context.tsx";
import { ComputerRequests, useComputerRequests } from "./ComputerRequests.tsx";
import { HeldPlans } from "./HeldPlans.tsx";
import { RoutineProposals } from "./RoutineProposals.tsx";

export function ApprovalsScreen() {
  const colors = useColors(),
    t = useText(),
    router = useRouter(),
    mobile = useLinkState(),
    approvals = useApprovals(),
    tabInset = useTabBarInset();
  const { items } = approvals;
  const computer = useComputerRequests();
  const waiting = approvals.waiting + computer.requests.length + computer.notices.length;
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <TabHeader
        title={t("approvals")}
        tab="approvals"
        subtitle={waiting ? t("approvalsWaitingLine", { count: waiting }) : t("approvalsNone")}
      />
      <ScrollView
        contentContainerStyle={{ paddingBottom: tabInset, gap: 10 }}
        refreshControl={
          <RefreshControl
            refreshing={false}
            onRefresh={() => {
              void approvals.load();
              void approvals.held.load();
              void approvals.proposals.load();
            }}
            tintColor={colors.text2}
          />
        }
      >
        {mobile.status !== "online" && (
          <View style={{ marginHorizontal: space.page, marginTop: 2, marginBottom: 2 }}>
            <OfflineBanner text={t("approvalsOffline")} />
          </View>
        )}
        <ErrorLine text={approvals.action.error && t(approvals.action.error)} />
        {/* The computer's inbox lists plans waiting for a choice; the phone shows them here too. */}
        <HeldPlans online={mobile.status === "online"} />
        <ComputerRequests view={computer} />
        {/* A Bot's routine proposals: the same card as under its message in the chat. */}
        <RoutineProposals />
        {items.length > 0 ? (
          <>
            {items.map((approval) => (
              <ApprovalCard
                key={approval.id}
                approval={approval}
                onOpen={() => router.push(`/approval/${approval.id}`)}
              />
            ))}
            {approvals.hasMore && (
              <Button
                title={t("loadEarlier")}
                style={{ alignSelf: "center", marginTop: 12 }}
                onPress={() => void approvals.load(true)}
              />
            )}
            {items.some(approvalPausesAtDeadline) && <FootNote text={t("approvalsFootChat")} />}
            {items.some((approval) => approval.routineRunId && !approval.draft) && (
              <FootNote text={t("approvalsFootRoutine")} />
            )}
          </>
        ) : (
          !approvals.action.busy &&
          !approvals.held.plans.length &&
          !approvals.proposals.items.length &&
          !computer.requests.length &&
          !computer.notices.length && (
            <EmptyState icon="inbox" title={t("approvalsEmpty")} hint={t("approvalsEmptyHint")} />
          )
        )}
      </ScrollView>
    </View>
  );
}
