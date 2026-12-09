import { groupAcceptanceLabel } from "@pibot/client-core";
import { useEffect, useState } from "react";
import { Image, Pressable, Text, View } from "react-native";
import { useLinkState, useRuntime, useSharedText, useText } from "../../../runtime/context.tsx";
import { type } from "../../../theme/scale.ts";
import { useColors } from "../../../theme/use-theme.ts";
import { Button, ListCard, Separator } from "../../../ui/controls.tsx";
import { Icon } from "../../../ui/icons.tsx";
import { SheetLabel, SheetText } from "../../../ui/sheet.tsx";
import { useTimeText } from "../../../ui/time.ts";
import {
  type GroupEvidenceCriterion,
  readGroupEvidence,
  readGroupEvidenceThumbnail,
} from "../controls/group-evidence.ts";
import { useRemoteValue } from "../controls/use-remote-value.ts";
import type { OpenGroupScreenshot, ScreenshotScope } from "./GroupScreenshotViewer.tsx";

function StatusTag({ status }: { status: "pass" | "fail" | "unverified" }) {
  const colors = useColors();
  const shared = useSharedText();
  const [fg, bg] =
    status === "pass"
      ? [colors.ok, colors.okBg]
      : status === "fail"
        ? [colors.danger, colors.dangerBg]
        : [colors.warn, colors.warnBg];
  return (
    <View
      style={{ borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2, backgroundColor: bg }}
    >
      <Text style={[type.small, { color: fg, fontWeight: "500" }]}>
        {shared(`group.collaboration.${status}`)}
      </Text>
    </View>
  );
}

interface CriterionFact {
  id: string;
  label?: string;
  programCheck?: { relativeFile: string | null };
}
/**
 * The evidence list names a criterion only by id and an optional label, so a program check read
 * "通过 exists". The plan progress the sheet already holds carries the program check, which the
 * desktop words for the same row; the plan's own criterion text is the last fallback before the id.
 * No wire change, so no version of either side has to understand a new field.
 */
function criterionLabel(
  item: Pick<GroupEvidenceCriterion, "id" | "label">,
  fact: CriterionFact | undefined,
  planText: string | undefined,
  shared: ReturnType<typeof useSharedText>,
) {
  const label = item.label ?? fact?.label;
  if (!label && !fact?.programCheck && item.id !== "verdict") return planText ?? item.id;
  return groupAcceptanceLabel(
    {
      id: item.id,
      ...(label ? { label } : {}),
      ...(fact?.programCheck ? { programCheck: fact.programCheck } : {}),
    },
    shared,
  );
}

/** Each read stays inside the selected plan step and its authenticated evidence. */
export function GroupEvidenceSection({
  groupId,
  workflowRunId,
  stepId,
  attemptId,
  waitingCriteria,
  facts,
  stepTitle,
  member,
  onOpen,
}: Omit<ScreenshotScope, "id"> & {
  attemptId?: string;
  waitingCriteria: readonly Pick<GroupEvidenceCriterion, "id" | "label">[];
  /** The same attempt's criteria from the plan progress the sheet already read. */
  facts?: readonly CriterionFact[];
  stepTitle: string;
  member: string;
  onOpen: (shot: OpenGroupScreenshot) => void;
}) {
  const runtime = useRuntime();
  const link = useLinkState();
  const colors = useColors();
  const t = useText();
  const shared = useSharedText();
  const timeText = useTimeText();
  const supported = runtime.supportsGroupEvidence();
  const evidence = useRemoteValue(
    supported ? `groupEvidence:${groupId}:${workflowRunId}:${stepId}:${attemptId}` : undefined,
    (signal) => readGroupEvidence(runtime, { groupId, workflowRunId, stepId }, signal),
    ["group.task", "groups.plan.changed"],
  );
  const criteria =
    !attemptId && evidence.value?.length === 0
      ? waitingCriteria.map(
          (item): GroupEvidenceCriterion => ({ ...item, status: "unverified", screenshots: [] }),
        )
      : evidence.value;
  const thumbnailIds = JSON.stringify([
    ...new Set(
      criteria?.flatMap((item) =>
        item.screenshots.filter((shot) => shot.available).map(({ id }) => id),
      ),
    ),
  ]);
  const [thumbnails, setThumbnails] = useState<ReadonlyMap<string, string>>(() => new Map());
  useEffect(() => {
    setThumbnails(new Map());
    if (!supported || link.status !== "online" || !link.selectedId) return;
    const computerId = link.selectedId;
    const pending = new AbortController();
    const ids: string[] = JSON.parse(thumbnailIds);
    const load = async () => {
      // The rows stay usable while thumbnails load, one bounded transfer at a time.
      for (const id of ids) {
        if (pending.signal.aborted || runtime.getSnapshot().selectedId !== computerId) return;
        try {
          const file = await readGroupEvidenceThumbnail(
            runtime,
            { groupId, workflowRunId, stepId, id },
            pending.signal,
          );
          if (file && !pending.signal.aborted && runtime.getSnapshot().selectedId === computerId)
            setThumbnails((images) =>
              new Map(images).set(id, `data:${file.mimeType};base64,${file.data}`),
            );
        } catch {
          // An unavailable thumbnail leaves the screenshot icon; opening the row can retry.
        }
      }
    };
    void load();
    return () => pending.abort();
  }, [
    groupId,
    link.selectedId,
    link.status,
    runtime,
    stepId,
    supported,
    thumbnailIds,
    workflowRunId,
  ]);

  if (!supported) return null;
  if (!criteria?.length) {
    if (!evidence.action.busy && !evidence.action.error) return null;
    return (
      <>
        <SheetLabel text={t("gpEvidenceTitle")} />
        <SheetText text={t(evidence.action.error ? "gpEvidenceFailed" : "gpEvidenceLoading")} />
        {evidence.action.error && (
          <Button variant="ghost" title={t("gpRetry")} onPress={() => void evidence.load()} />
        )}
      </>
    );
  }
  return (
    <>
      <SheetLabel text={t("gpEvidenceTitle")} />
      <ListCard flush>
        {criteria.map((item, index) => (
          <View key={item.id}>
            {index > 0 && <Separator />}
            <View style={{ paddingHorizontal: 14, paddingVertical: 12, gap: 10 }}>
              <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 8 }}>
                <StatusTag status={item.status} />
                <Text style={{ flex: 1, fontSize: 14.5, lineHeight: 21, color: colors.text }}>
                  {criterionLabel(
                    item,
                    facts?.find((fact) => fact.id === item.id),
                    waitingCriteria.find((criterion) => criterion.id === item.id)?.label,
                    shared,
                  )}
                </Text>
              </View>
              {item.screenshots.map(({ id, createdAt }) => {
                const time = Number.isFinite(Date.parse(createdAt))
                  ? timeText.clock(createdAt)
                  : "";
                const thumb = thumbnails.get(id);
                return (
                  <Pressable
                    key={id}
                    accessibilityRole="button"
                    onPress={() =>
                      onOpen({
                        scope: { groupId, workflowRunId, stepId, id },
                        title: [stepTitle, member, time].filter(Boolean).join(" · "),
                      })
                    }
                    style={({ pressed }) => ({
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 12,
                      padding: 8,
                      borderRadius: 12,
                      backgroundColor: pressed ? colors.hover : colors.tert,
                    })}
                  >
                    {thumb && (
                      <Image
                        source={{ uri: thumb }}
                        resizeMode="cover"
                        style={{
                          width: 40,
                          height: 56,
                          borderRadius: 6,
                          borderWidth: 1,
                          borderColor: colors.b2,
                        }}
                      />
                    )}
                    <View style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 6 }}>
                      <Icon name="image" color={colors.text2} size={16} />
                      <Text style={[type.rowValue, { flex: 1, color: colors.text }]}>
                        {time ? t("gpEvidenceScreenshotTime", { time }) : t("gpEvidenceScreenshot")}
                      </Text>
                    </View>
                    <Icon name="chevronRight" color={colors.text2} size={16} />
                  </Pressable>
                );
              })}
            </View>
          </View>
        ))}
      </ListCard>
    </>
  );
}
