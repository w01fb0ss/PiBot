import type { LocalService } from "@pibot/brain/kit";
import { RpcError } from "@pibot/protocol";
import { describe, expect, it } from "vitest";
import { validateRoutineTriggers } from "./validation.ts";

const stubLocal = {
  deps: { dataDir: "/nonexistent" },
} as unknown as LocalService;

describe("validateRoutineTriggers cron validation", () => {
  it("maps impossible multi-month cron dates to routine_cron_syntax RpcError", async () => {
    let caught: unknown;
    try {
      await validateRoutineTriggers(
        stubLocal,
        [{ kind: "cron", expr: "0 9 31 4,6,9,11 *", timezone: "UTC" }],
        5 * 60_000,
        AbortSignal.timeout(5_000),
      );
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(RpcError);
    expect((caught as RpcError).code).toBe(-32602);
    expect((caught as RpcError).message).toBe("routine_cron_syntax");
  });
});
