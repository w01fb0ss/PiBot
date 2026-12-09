import type { MethodResults } from "@pibot/protocol";

type Projections = { [K in keyof MethodResults]?: (value: MethodResults[K]) => void };

/**
 * Strip run-origin fields for older mobile clients that did not negotiate the feature
 * in `devices.self`, so strict result schemas on those clients keep validating cleanly.
 */
const withoutOrigin: Projections = {
  "chat.runs": (rows) => {
    for (const run of rows) {
      delete run.origin;
      delete run.originChannel;
      delete run.originDeviceId;
      delete run.originLabel;
      delete run.originBotId;
      delete run.originRoutineId;
    }
  },
  "runs.receipt": (receipt) => {
    delete receipt.origin;
    delete receipt.runnerDevice;
  },
  "audit.list": (rows) => {
    for (const { detail } of rows) {
      delete detail.origin;
      delete detail.originChannel;
      delete detail.originDeviceId;
      delete detail.originDeviceName;
      delete detail.originLabel;
      delete detail.originBotId;
      delete detail.originRoutineId;
    }
  },
};

/** A v1 phone knows external origins (webhook), but has no messaging-platform variant. */
const withoutChannel: Projections = {
  "chat.runs": (rows) => {
    for (const run of rows) {
      if (run.origin === "channel") {
        run.origin = "webhook";
        delete run.originLabel;
      }
      delete run.originChannel;
    }
  },
  "runs.receipt": (receipt) => {
    if (receipt.origin?.kind === "channel") receipt.origin = { kind: "webhook" };
    else if (receipt.origin) delete receipt.origin.channel;
  },
  "audit.list": (rows) => {
    for (const { detail } of rows) {
      if (detail.origin === "channel") {
        detail.origin = "webhook";
        delete detail.originLabel;
      }
      delete detail.originChannel;
    }
  },
};

export function projectLegacyOriginResult<K extends keyof MethodResults>(
  method: K,
  value: MethodResults[K],
  version: 0 | 1,
): void {
  (version === 0 ? withoutOrigin : withoutChannel)[method]?.(value);
}
