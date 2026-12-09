import type { GroupPlanProgress } from "@pibot/protocol";
import { useT } from "@pibot/renderer-kit";
import type { ReactNode } from "react";
import { RunApprovals } from "../../execution/RunApprovals.tsx";
import { UserQuestionCard } from "../../execution/UserQuestionCard.tsx";
import styles from "./group-plan.module.css";

type Decision = NonNullable<GroupPlanProgress["collaboration"]>["decisions"][number];

export function GroupPlanDecisionQueue({
  decisions,
  titles,
  choice,
  refresh,
}: {
  decisions: Decision[];
  titles: ReadonlyMap<string, string>;
  choice: ReactNode;
  refresh(): void;
}) {
  const t = useT();
  return (
    <section className={styles.decisionQueue}>
      <h3 data-tone="blue">{t("group.collaboration.needsYou", { count: decisions.length })}</h3>
      <p className={styles.note}>
        {t(decisions.length ? "group.collaboration.explainer" : "group.collaboration.noDecisions")}
      </p>
      {decisions.map(({ id, category, stepId, blockedSteps, action }) => (
        <article className={styles.decision} key={id}>
          <header>
            <span className={styles.decisionCategory}>{t(`group.collaboration.${category}`)}</span>
            {stepId && <strong>{titles.get(stepId) ?? t("group.plan.step.untitled")}</strong>}
          </header>
          <p className={styles.note}>{t("group.collaboration.blocked", { count: blockedSteps })}</p>
          {action?.kind === "approval" && (
            <RunApprovals
              botId={action.botId}
              conversationId={action.conversationId}
              approvalId={id}
            />
          )}
          {action?.kind === "question" && (
            <UserQuestionCard
              message={{ id, createdAt: action.createdAt, status: "done" }}
              pause={action.pause}
              compact
              onAnswered={refresh}
            />
          )}
          {action?.kind === "plan_choice" && choice}
        </article>
      ))}
    </section>
  );
}
