import { approvalExplanation, approvalText } from "@pibot/client-core";
import type { Approval, MethodParams } from "@pibot/protocol";
import { View } from "react-native";
import { useLanguage, useSharedText } from "../../../runtime/context.tsx";
import { Button, ListCard } from "../../../ui/controls.tsx";
import { SheetLabel, SheetText } from "../../../ui/sheet.tsx";
import { approvalLead } from "../../approvals/card-facts.ts";
import type { ChatPage } from "../use-chat-page.ts";

type Choice = MethodParams["groups.plan.choose"]["choice"];

export function GroupPlanDecisions({
  page,
  openApproval,
  onClose,
}: {
  page: ChatPage;
  openApproval(id: string): void;
  onClose(): void;
}) {
  const t = useSharedText();
  const plan = page.groupPlan;
  const progress = plan.value?.progress;
  const facts = progress?.collaboration;
  if (!facts || !plan.view?.live) return null;
  const disabled = !page.online || plan.write.busy;
  const steps = new Map(plan.view.steps.map((step) => [step.id, step.title]));
  const approval = new Map((page.timelineApprovals ?? page.pending).map((item) => [item.id, item]));
  const choose = async (choice: Choice) => {
    const goal = await plan.choose(choice);
    if (goal === undefined || choice !== "new_plan") return;
    if (goal) page.composer.setText((draft) => (draft.trim() ? `${draft}\n\n${goal}` : goal));
    onClose();
  };
  return (
    <>
      <SheetLabel text={t("group.collaboration.needsYou", { count: facts.decisions.length })} />
      {!facts.decisions.length && <SheetText text={t("group.collaboration.noDecisions")} />}
      {facts.decisions.map(({ id, category, stepId, blockedSteps, action }) => (
        <ListCard key={id} flush style={{ padding: 14, gap: 8 }}>
          <SheetLabel text={t(`group.collaboration.${category}`)} />
          {stepId && <SheetText text={steps.get(stepId) ?? t("group.plan.step.untitled")} />}
          <SheetText text={t("group.collaboration.blocked", { count: blockedSteps })} />
          {action?.kind === "approval" && (
            <GroupApprovalDecision
              approval={approval.get(id)}
              page={page}
              disabled={disabled}
              open={() => openApproval(id)}
            />
          )}
          {action?.kind === "question" && (
            <>
              <SheetText text={action.pause.question.prompt} />
              {action.pause.question.options.map((option) => (
                <View key={option.id} style={{ gap: 4 }}>
                  <SheetText small text={option.description} />
                  <Button
                    title={option.label}
                    disabled={disabled}
                    onPress={() => void plan.answer(id, { optionId: option.id })}
                  />
                </View>
              ))}
            </>
          )}
          {action?.kind === "plan_choice" && progress.choice && (
            <>
              <SheetText
                text={
                  progress.choice.kind === "replan_limit"
                    ? t("group.plan.choice.replanLimit")
                    : t("group.plan.choice.fixSkipped", {
                        steps: progress.choice.stepIds
                          .map((step) => steps.get(step) ?? step)
                          .join(" · "),
                      })
                }
              />
              {progress.choice.kind === "replan_limit" ? (
                <>
                  <Button
                    title={t("group.plan.choice.continue")}
                    disabled={disabled}
                    onPress={() => void choose("continue")}
                  />
                  <Button
                    title={t("group.plan.choice.newPlan")}
                    disabled={disabled}
                    onPress={() => void choose("new_plan")}
                  />
                </>
              ) : (
                <>
                  <Button
                    title={t("group.plan.choice.accept")}
                    disabled={disabled}
                    onPress={() => void choose("accept")}
                  />
                  <Button
                    title={t("group.plan.stop")}
                    disabled={disabled}
                    onPress={() => void choose("stop")}
                  />
                </>
              )}
            </>
          )}
        </ListCard>
      ))}
    </>
  );
}

function GroupApprovalDecision({
  approval,
  page,
  disabled,
  open,
}: {
  approval?: Approval;
  page: ChatPage;
  disabled: boolean;
  open(): void;
}) {
  const t = useSharedText();
  const language = useLanguage();
  if (approval?.status !== "pending") {
    return (
      <>
        <SheetText
          small
          text={
            approval
              ? t(`approval.${approval.status}`)
              : t(page.groupApprovalsReady ? "workspace.failed" : "common.loading")
          }
        />
        <Button
          title={t("common.retry")}
          disabled={!page.online}
          onPress={() => {
            void page.refreshGroupApprovals();
            void page.groupPlan.load();
          }}
        />
      </>
    );
  }
  const text = approvalText(approval, language);
  const reason = approvalLead(approval, language) || approvalExplanation(approval, t).summary;
  return (
    <>
      <SheetText text={text.title} />
      {!!reason && <SheetText small text={reason} />}
      <Button title={t("group.collaboration.openApproval")} disabled={disabled} onPress={open} />
    </>
  );
}
