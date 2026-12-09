import { RpcError } from "@pibot/protocol-base";
import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Modal, Pressable, StatusBar, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { MobileKey } from "../../../i18n/messages.ts";
import { useRuntime, useText } from "../../../runtime/context.tsx";
import { DisplayAppearance } from "../../../theme/display.tsx";
import { type } from "../../../theme/scale.ts";
import { useColors } from "../../../theme/use-theme.ts";
import { Button, CheckMark } from "../../../ui/controls.tsx";
import { IconButton, TextAction } from "../../../ui/headers.tsx";
import { Icon } from "../../../ui/icons.tsx";
import {
  auditGroupEvidenceExport,
  isGroupEvidenceUnavailable,
  readGroupEvidenceScreenshot,
  verifyGroupEvidenceScreenshot,
} from "../controls/group-evidence.ts";
import { ScreenshotCanvas } from "./ScreenshotCanvas.tsx";
import { MAX_SCREENSHOT_MASKS, ScreenshotError, type ScreenshotMask } from "./screenshot-png.ts";
import {
  type ReviewedScreenshot,
  reviewScreenshot,
  shareRedactedScreenshot,
} from "./share-screenshot.ts";

export type ScreenshotScope = Parameters<typeof readGroupEvidenceScreenshot>[1];
export type OpenGroupScreenshot = { scope: ScreenshotScope; title: string };

type PictureState =
  | { kind: "loading" }
  | { kind: "unavailable"; reason: MobileKey }
  | { kind: "source"; value: ReviewedScreenshot };

function errorText(error: unknown, fallback: MobileKey): MobileKey {
  if (error instanceof RpcError) {
    if (error.message === "group_evidence_too_large") return "gpEvidenceImageTooLarge";
    if (error.message === "group_evidence_format_unavailable") return "gpEvidenceImageInvalid";
    if (error.message === "group_evidence_changed") return "gpEvidenceImageChanged";
  }
  if (!(error instanceof ScreenshotError)) return fallback;
  const messages = {
    image_invalid: "gpEvidenceImageInvalid",
    image_too_large: "gpEvidenceImageTooLarge",
    image_changed: "gpEvidenceImageChanged",
    invalid_masks: "gpEvidenceMasksInvalid",
    share_unavailable: "gpEvidenceShareUnavailable",
    share_failed: "gpEvidenceShareFailed",
    share_not_shown: "gpEvidenceShareNotShown",
  } as const;
  return messages[error.code];
}

function sourceUnavailable(error: unknown) {
  return (
    isGroupEvidenceUnavailable(error) ||
    (error instanceof RpcError &&
      (error.message === "group_evidence_too_large" ||
        error.message === "group_evidence_format_unavailable"))
  );
}

export function GroupScreenshotViewer(props: {
  shot: OpenGroupScreenshot;
  computerId: string;
  onClose: () => void;
}) {
  return (
    <DisplayAppearance scheme="dark">
      <ScreenshotViewer {...props} />
    </DisplayAppearance>
  );
}

function ScreenshotViewer({
  shot,
  computerId,
  onClose,
}: Parameters<typeof GroupScreenshotViewer>[0]) {
  const colors = useColors();
  const t = useText();
  const runtime = useRuntime();
  const insets = useSafeAreaInsets();
  const [picture, setPicture] = useState<PictureState>({ kind: "loading" });
  const [masking, setMasking] = useState(false);
  const [masks, setMasks] = useState<ScreenshotMask[]>([]);
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<MobileKey>();
  const pendingRead = useRef<AbortController | undefined>(undefined);
  const pendingExport = useRef<AbortController | undefined>(undefined);
  const reviewConfirmed = useRef(false);

  const read = useCallback(async () => {
    pendingRead.current?.abort();
    const controller = new AbortController();
    pendingRead.current = controller;
    setPicture({ kind: "loading" });
    setMasking(false);
    setMasks([]);
    reviewConfirmed.current = false;
    setChecked(false);
    setError(undefined);
    try {
      if (runtime.getSnapshot().selectedId !== computerId) return;
      const source = await readGroupEvidenceScreenshot(runtime, shot.scope, controller.signal);
      const value = await reviewScreenshot(source.data);
      if (value.digest !== source.digest) throw new ScreenshotError("image_changed");
      if (!controller.signal.aborted && runtime.getSnapshot().selectedId === computerId)
        setPicture({ kind: "source", value });
    } catch (failure) {
      if (controller.signal.aborted) return;
      const fallback = sourceUnavailable(failure)
        ? "gpEvidenceUnavailableHint"
        : "gpEvidenceLinkUnavailable";
      setPicture({ kind: "unavailable", reason: errorText(failure, fallback) });
    }
  }, [computerId, runtime, shot.scope]);
  useEffect(() => {
    void read();
    return () => {
      pendingRead.current?.abort();
      pendingExport.current?.abort();
    };
  }, [read]);

  const editMasks = (next: ScreenshotMask[]) => {
    setMasks(next);
    reviewConfirmed.current = false;
    setChecked(false);
    setError(undefined);
  };
  const cancelMasks = () => {
    editMasks([]);
    setMasking(false);
  };
  const close = () => {
    if (pendingExport.current) return;
    if (masking) cancelMasks();
    else onClose();
  };
  const exportCopy = async () => {
    if (
      picture.kind !== "source" ||
      pendingExport.current ||
      !reviewConfirmed.current ||
      !masks.length
    )
      return;
    const controller = new AbortController();
    pendingExport.current = controller;
    setBusy(true);
    setError(undefined);
    let result: "presented" | "failed" = "failed";
    let verifying = false;
    try {
      const link = runtime.getSnapshot();
      if (link.selectedId !== computerId) return;
      if (link.status === "online") {
        verifying = true;
        await verifyGroupEvidenceScreenshot(
          runtime,
          shot.scope,
          picture.value.digest,
          controller.signal,
        );
        verifying = false;
      }
      if (runtime.getSnapshot().selectedId !== computerId) return;
      // With the computer offline, the codec still verifies the exact snapshot already reviewed.
      await shareRedactedScreenshot(picture.value, masks, { signal: controller.signal });
      result = "presented";
    } catch (failure) {
      const invalidated =
        (verifying && sourceUnavailable(failure)) ||
        (failure instanceof ScreenshotError && failure.code === "image_changed");
      if (!controller.signal.aborted && invalidated) {
        cancelMasks();
        setPicture({
          kind: "unavailable",
          reason: errorText(failure, "gpEvidenceUnavailableHint"),
        });
      } else if (!controller.signal.aborted) {
        setError(
          errorText(failure, verifying ? "gpEvidenceVerifyFailed" : "gpEvidenceShareFailed"),
        );
      }
    } finally {
      try {
        await auditGroupEvidenceExport(runtime, computerId, shot.scope, result);
      } catch {
        if (!controller.signal.aborted) setError("gpEvidenceAuditFailed");
      } finally {
        pendingExport.current = undefined;
        if (!controller.signal.aborted) setBusy(false);
      }
    }
  };

  return (
    <Modal
      visible
      animationType="fade"
      presentationStyle="fullScreen"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={close}
    >
      <View
        accessibilityViewIsModal
        style={{ flex: 1, paddingTop: insets.top, backgroundColor: colors.bg }}
      >
        <StatusBar barStyle="light-content" />
        <View
          style={{
            minHeight: 56,
            paddingLeft: Math.max(6, insets.left),
            paddingRight: Math.max(6, insets.right),
            flexDirection: "row",
            alignItems: "center",
          }}
        >
          {masking ? (
            <>
              <TextAction plain title={t("cancel")} disabled={busy} onPress={cancelMasks} />
              <Text
                accessibilityRole="header"
                style={[type.headName, { flex: 1, color: colors.text, textAlign: "center" }]}
              >
                {t("gpEvidenceDrag")}
              </Text>
              <TextAction
                plain
                title={t("gpEvidenceUndo")}
                disabled={!masks.length || busy}
                onPress={() => editMasks(masks.slice(0, -1))}
              />
              <TextAction
                plain
                title={t("gpEvidenceClear")}
                disabled={!masks.length || busy}
                onPress={() => editMasks([])}
              />
            </>
          ) : (
            <>
              <IconButton icon="close" label={t("close")} onPress={close} />
              {picture.kind !== "unavailable" && (
                <Text
                  accessibilityRole="header"
                  numberOfLines={1}
                  style={[type.headName, { flex: 1, color: colors.text }]}
                >
                  {shot.title}
                </Text>
              )}
            </>
          )}
        </View>
        {picture.kind === "source" ? (
          <ScreenshotCanvas
            key={masking ? "mask" : "view"}
            previewUri={`data:image/png;base64,${picture.value.previewBase64}`}
            imageSize={picture.value}
            masks={masking ? masks : []}
            drawing={masking}
            disabled={busy}
            onDraw={(mask) => {
              if (masks.length >= MAX_SCREENSHOT_MASKS) setError("gpEvidenceMaskLimit");
              else editMasks([...masks, mask]);
            }}
            onError={() => {
              cancelMasks();
              setPicture({ kind: "unavailable", reason: "gpEvidenceImageInvalid" });
            }}
          />
        ) : (
          <View
            style={{
              flex: 1,
              alignItems: "center",
              justifyContent: "center",
              padding: 32,
              gap: 12,
            }}
          >
            {picture.kind === "loading" ? (
              <>
                <ActivityIndicator color={colors.text2} />
                <Text style={{ color: colors.text2 }}>{t("gpEvidenceViewLoading")}</Text>
              </>
            ) : (
              <>
                <Icon name="image" color={colors.text2} size={44} strokeWidth={1.4} />
                <Text style={[type.emptyTitle, { color: colors.text }]}>
                  {t("gpEvidenceUnavailable")}
                </Text>
                <Text
                  style={{ fontSize: 14, lineHeight: 21, color: colors.text2, textAlign: "center" }}
                >
                  {t(picture.reason)}
                </Text>
              </>
            )}
          </View>
        )}
        <View
          style={{
            paddingLeft: Math.max(16, insets.left),
            paddingRight: Math.max(16, insets.right),
            paddingTop: 12,
            paddingBottom: Math.max(insets.bottom, 16) + 10,
            gap: 12,
          }}
        >
          {picture.kind === "unavailable" && (
            <>
              <Button size="lg" variant="prim" title={t("gpEvidenceReturn")} onPress={onClose} />
              <Button size="lg" variant="ghost" title={t("gpRetry")} onPress={() => void read()} />
            </>
          )}
          {picture.kind === "source" && !masking && (
            <Button
              size="lg"
              variant="prim"
              title={t("gpEvidenceRedact")}
              onPress={() => setMasking(true)}
            />
          )}
          {picture.kind === "source" && masking && (
            <>
              <Text style={{ fontSize: 13.5, lineHeight: 20, color: colors.text2 }}>
                {t("gpEvidenceConfirmHint")}
              </Text>
              <Pressable
                accessibilityRole="checkbox"
                accessibilityState={{ checked, disabled: !masks.length || busy }}
                disabled={!masks.length || busy}
                onPress={() => {
                  reviewConfirmed.current = !reviewConfirmed.current;
                  setChecked(reviewConfirmed.current);
                }}
                style={{ minHeight: 44, flexDirection: "row", alignItems: "center", gap: 10 }}
              >
                <CheckMark on={checked} />
                <Text style={[type.body, { flex: 1, color: colors.text }]}>
                  {t("gpEvidenceConfirm")}
                </Text>
              </Pressable>
              <Button
                size="lg"
                variant="prim"
                icon="share"
                title={t(busy ? "gpEvidenceExporting" : "gpEvidenceExport")}
                disabled={!checked || !masks.length || busy}
                onPress={() => void exportCopy()}
              />
            </>
          )}
          {error && (
            <Text accessibilityRole="alert" style={{ color: colors.danger }}>
              {t(error)}
            </Text>
          )}
        </View>
      </View>
    </Modal>
  );
}
