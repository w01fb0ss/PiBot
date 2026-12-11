import { pickLocalized } from "@pibot/i18n";
import { Text, View } from "react-native";
import { useLanguage, useRuntime, useSharedText, useText } from "../../../runtime/context.tsx";
import { confirmLocally } from "../../../runtime/local-auth.ts";
import { useColors } from "../../../theme/use-theme.ts";
import { Banner, Button, ErrorLine, ListCard, SectionTitle } from "../../../ui/controls.tsx";
import { useRemoteValue } from "../../chat/controls/use-remote-value.ts";
import type { RoutineRun } from "../pages.ts";

export function BlockedRoutineSteps({ run }: { run: RoutineRun }) {
  const shared = useSharedText();
  const t = useText();
  const language = useLanguage();
  const colors = useColors();
  const runtime = useRuntime();
  const routineId = run.routineId;
  const current = useRemoteValue(
    routineId ? run.id : undefined,
    async (signal) => {
      if (!routineId) return undefined;
      const rows = await runtime.call("routines.runs", { id: routineId, limit: 100 }, signal);
      return rows.find((row) => row.id === run.id)?.blockedSteps;
    },
    ["routine.run", "routines.changed"],
  );
  const steps = current.value ?? run.blockedSteps;
  if (!routineId || !steps?.length || run.reason === "trial") return null;
  const rerun = (stepId: string, preauthorize: boolean) =>
    current.write.run(async (signal) => {
      await confirmLocally(t("unlockApproval"), t("cancel"), signal);
      const result = await runtime.call(
        "routines.rerunBlockedStep",
        { routineRunId: run.id, stepId, preauthorize },
        signal,
        30_000,
      );
      current.setValue(
        steps.map((step) =>
          step.id === stepId
            ? { ...step, status: "rerunning", rerunRoutineRunId: result.runId }
            : step,
        ),
      );
      void current.load();
    });
  return (
    <View>
      <SectionTitle title={shared("routines.blockedSteps.title", { count: steps.length })} />
      <ListCard style={{ padding: 12, gap: 12 }}>
        <Text style={{ color: colors.text2 }}>{shared("routines.blockedSteps.note")}</Text>
        {steps.map((step) => (
          <View key={step.id} style={{ gap: 6 }}>
            <Text style={{ color: colors.text, fontWeight: "600" }}>
              {pickLocalized(step.title, language)}
            </Text>
            <Text style={{ color: colors.text2 }}>{pickLocalized(step.summary, language)}</Text>
            {step.status === "blocked" ? (
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                {!!step.canPreauthorize && !!step.preauthorizeScope && (
                  <Button
                    variant="prim"
                    title={shared("routines.blockedSteps.rerunAndRemember")}
                    disabled={!current.online || current.write.busy}
                    onPress={() => void rerun(step.id, true)}
                  />
                )}
                <Button
                  title={shared("routines.blockedSteps.rerun")}
                  disabled={!current.online || current.write.busy}
                  onPress={() => void rerun(step.id, false)}
                />
              </View>
            ) : (
              <Text style={{ color: colors.text2 }}>
                {shared(
                  step.status === "rerunning"
                    ? "routines.blockedSteps.rerunning"
                    : "routines.blockedSteps.resolved",
                )}
              </Text>
            )}
          </View>
        ))}
        {!current.online && <Banner text={t("approvalDetailOffline")} />}
        <ErrorLine text={current.write.error && t(current.write.error)} />
      </ListCard>
    </View>
  );
}
