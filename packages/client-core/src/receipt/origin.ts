import { type createTranslator, type TranslationKey, zh } from "@pibot/i18n";
import type { ReceiptOrigin, Run, RunReceipt } from "@pibot/protocol";
import { safeAuditText } from "../audit/facts.ts";

type T = ReturnType<typeof createTranslator>;
type Provenance = Pick<RunReceipt, "origin" | "runnerDevice">;

export function storedRunOrigin(
  run: Pick<Run, "origin" | "originLabel" | "originChannel">,
  deviceName?: string,
): ReceiptOrigin | undefined {
  if (run.origin === "channel")
    return {
      kind: "channel",
      ...(run.originChannel ? { channel: run.originChannel } : {}),
      ...(run.originLabel ? { label: run.originLabel } : {}),
    };
  return run.origin ? { kind: run.origin, label: deviceName || run.originLabel } : undefined;
}

function originName(origin: ReceiptOrigin) {
  return safeAuditText(
    origin.deviceName ?? origin.routineName ?? origin.botName ?? origin.label,
    200,
  );
}

function originValue(origin: ReceiptOrigin, t: T) {
  if (origin.kind === "channel") {
    const key = `channels.platform.${origin.channel}`;
    const platform = Object.hasOwn(zh, key)
      ? t(key as TranslationKey)
      : t("receipt.origin.channel");
    const name = originName(origin);
    return [platform, name].filter(Boolean).join(" · ");
  }
  const name = originName(origin);
  const kind = t(`receipt.origin.${origin.kind}`);
  return name ? t("receipt.origin.named", { kind, name }) : kind;
}

export function runOriginFacts({ origin, runnerDevice }: Provenance, t: T) {
  return [
    ...(origin ? [{ label: t("receipt.origin.label"), value: originValue(origin, t) }] : []),
    ...(runnerDevice
      ? [
          {
            label: t("receipt.runnerDevice"),
            value: safeAuditText(runnerDevice.name, 200) || t("receipt.origin.runner"),
          },
        ]
      : []),
  ];
}

function originSentence(origin: ReceiptOrigin, t: T) {
  const name = originName(origin);
  if (origin.kind === "bot")
    return name ? t("receipt.origin.assignedBy", { name }) : t("receipt.origin.assigned");
  if (origin.kind === "routine")
    return name ? t("receipt.origin.routineNamed", { name }) : t("receipt.origin.routineStarted");
  if (origin.kind === "system") return t("receipt.origin.systemStarted");
  if (origin.kind === "channel") {
    const platform = originValue({ ...origin, label: undefined }, t);
    return [t("receipt.origin.by", { origin: platform }), name].filter(Boolean).join(" · ");
  }
  return t("receipt.origin.by", { origin: originValue(origin, t) });
}

export function runOriginLine({ origin, runnerDevice }: Provenance, t: T) {
  const source = origin ? originSentence(origin, t) : undefined;
  const runnerName = safeAuditText(runnerDevice?.name, 200);
  const runner = runnerDevice
    ? runnerName
      ? t("receipt.runnerDevice.on", { name: runnerName })
      : t("receipt.runnerDevice.onUnnamed")
    : undefined;
  return [source, runner].filter(Boolean).join(" · ");
}
