import { RpcError, RpcErrorCodes } from "@pibot/protocol";
import { useFocusEffect } from "expo-router";
import { useCallback, useRef } from "react";
import { Text, View } from "react-native";
import { useLinkState, useRuntime, useSharedText, useText } from "../../runtime/context.tsx";
import { confirmLocally } from "../../runtime/local-auth.ts";
import { space } from "../../theme/scale.ts";
import { useColors } from "../../theme/use-theme.ts";
import { Banner, Button, ErrorLine, ListCard } from "../../ui/controls.tsx";
import { useRemoteValue } from "../chat/controls/use-remote-value.ts";

export function useComputerRequests() {
  const runtime = useRuntime();
  const { peer } = useLinkState();
  const unsupported = useRef<typeof peer>(undefined);
  const foreground = useRemoteValue("computer-foreground", async (signal) => {
    if (unsupported.current === peer) return [];
    try {
      return await runtime.call("computer.status", undefined, signal);
    } catch (error) {
      if (!(error instanceof RpcError) || error.code !== RpcErrorCodes.methodNotFound) throw error;
      unsupported.current = peer;
      return [];
    }
  });
  const handoff = useRemoteValue(
    "computer-handoff",
    (signal) => runtime.call("inbox.list", { kind: "computer_handoff", limit: 20 }, signal),
    ["inbox.changed", "chat.dependencyNotice"],
  );
  // Foreground prompts are ephemeral desktop run state and don't write into the inbox.
  // Read only while the approvals screen is visible. No additional event goes to old phones.
  useFocusEffect(
    // biome-ignore lint/correctness/useExhaustiveDependencies: the focus listener is recreated for each connection.
    useCallback(() => {
      if (!peer || !foreground.online) return;
      void foreground.load();
      const timer = setInterval(() => {
        if (unsupported.current !== peer) void foreground.load();
      }, 4000);
      return () => clearInterval(timer);
    }, [peer, foreground.online]),
  );
  const requests = foreground.online
    ? (foreground.value ?? []).flatMap((state) =>
        state.foreground?.status === "asking" ? [state.foreground] : [],
      )
    : [];
  const notices = handoff.online
    ? (handoff.value ?? []).flatMap((item) =>
        item.kind === "computer_handoff" && item.notice.status === "pending" ? [item.notice] : [],
      )
    : [];
  return { foreground, requests, notices };
}

export function ComputerRequests({ view }: { view: ReturnType<typeof useComputerRequests> }) {
  const runtime = useRuntime();
  const shared = useSharedText();
  const t = useText();
  const colors = useColors();
  const { foreground, requests, notices } = view;
  const answer = (requestId: string, allow: boolean) =>
    foreground.write.run(async (signal) => {
      if (allow) await confirmLocally(t("unlockApproval"), t("cancel"), signal);
      await runtime.call("computer.foreground.resolve", { requestId, allow }, signal);
      foreground.setValue(
        foreground.value?.filter((state) => state.foreground?.requestId !== requestId),
      );
      void foreground.load();
    });

  return (
    <>
      <ErrorLine text={foreground.write.error && t(foreground.write.error)} />
      {requests.map((request) => (
        <ListCard
          key={request.requestId}
          style={{ marginHorizontal: space.page, padding: 12, gap: 10 }}
        >
          <Text style={{ color: colors.text }}>
            {shared(
              request.visibilityReason
                ? "computerUse.foreground.bringAsk"
                : "computerUse.foreground.ask",
              {
                app: request.app.name,
                action: request.action,
              },
            )}
          </Text>
          <View
            style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", gap: 8 }}
          >
            <Button
              title={shared("computerUse.foreground.skip")}
              disabled={foreground.write.busy}
              onPress={() => void answer(request.requestId, false)}
            />
            <Button
              variant="prim"
              title={shared(
                request.visibilityReason
                  ? "computerUse.foreground.bringAllow"
                  : "computerUse.foreground.allow",
              )}
              disabled={foreground.write.busy}
              onPress={() => void answer(request.requestId, true)}
            />
          </View>
        </ListCard>
      ))}
      {notices.map((notice) => (
        <ListCard key={notice.id} style={{ marginHorizontal: space.page, padding: 12, gap: 10 }}>
          <Text style={{ color: colors.text }}>{notice.app.name}</Text>
          <Banner tone="warn" icon="laptop" text={t("desktopOnly")} />
        </ListCard>
      ))}
    </>
  );
}
