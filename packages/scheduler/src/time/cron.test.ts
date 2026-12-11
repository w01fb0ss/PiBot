import { describe, expect, it } from "vitest";
import { CronInputError, validateCron } from "./cron.ts";

const NOW = Date.parse("2026-12-09T12:00:00.000Z");
const FIVE_MINUTES = 5 * 60_000;

async function expectCronError(
  expr: string,
  timezone: string,
  code: "invalid_cron" | "cron_too_frequent" | "invalid_timezone",
  now = NOW,
) {
  let caught: unknown;
  try {
    await validateCron(expr, timezone, FIVE_MINUTES, AbortSignal.timeout(5_000), now);
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(CronInputError);
  expect((caught as Error).message).toBe(code);
}

describe("validateCron", () => {
  it("rejects impossible multi-month day-of-month expressions with CronInputError", async () => {
    for (const [expr, timezone] of [
      ["0 9 31 4,6,9,11 *", "UTC"],
      ["0 9 31 4,6,9,11 *", "America/New_York"],
      ["0 9 31 2,4 *", "UTC"],
      ["0 9 31 2,4,6,9,11 *", "UTC"],
      ["0 9 31 4-6/2 *", "UTC"],
      ["0,59 0,23 31 4,6 *", "UTC"],
      ["0,2 9 31 4,6 *", "UTC"],
      ["0 9 30 2 *", "UTC"],
    ] as const) {
      await expectCronError(expr, timezone, "invalid_cron");
    }
  });

  it("accepts multi-month expressions that match at least one calendar day or weekday", async () => {
    expect(
      await validateCron("0 9 30 2,4 *", "UTC", FIVE_MINUTES, AbortSignal.timeout(5_000), NOW),
    ).toBe(Date.parse("2027-04-30T09:00:00.000Z"));
    expect(
      await validateCron("0 9 30,31 2,4 *", "UTC", FIVE_MINUTES, AbortSignal.timeout(5_000), NOW),
    ).toBe(Date.parse("2027-04-30T09:00:00.000Z"));
    expect(
      await validateCron("0 9 31 1,4 *", "UTC", FIVE_MINUTES, AbortSignal.timeout(5_000), NOW),
    ).toBe(Date.parse("2027-01-31T09:00:00.000Z"));
    expect(
      await validateCron("0 9 29 2 *", "UTC", FIVE_MINUTES, AbortSignal.timeout(5_000), NOW),
    ).toBe(Date.parse("2028-02-29T09:00:00.000Z"));
    expect(
      await validateCron(
        "0 9 29 2 *",
        "UTC",
        FIVE_MINUTES,
        AbortSignal.timeout(5_000),
        Date.parse("2096-03-01T00:00:00.000Z"),
      ),
    ).toBe(Date.parse("2104-02-29T09:00:00.000Z"));
    // Restricted day-of-week combines with day-of-month via OR in cron.
    expect(
      await validateCron("0 9 31 4,6,9,11 1", "UTC", FIVE_MINUTES, AbortSignal.timeout(5_000), NOW),
    ).toBe(Date.parse("2027-04-05T09:00:00.000Z"));
    expect(
      await validateCron("0 9 31 4,6 0-6", "UTC", FIVE_MINUTES, AbortSignal.timeout(5_000), NOW),
    ).toBe(Date.parse("2027-04-01T09:00:00.000Z"));
  });

  it("still enforces minimum spacing across midnight and DST transitions", async () => {
    await expectCronError("0,2 9 * * *", "UTC", "cron_too_frequent");
    await expectCronError("0,58 0,23 * * *", "UTC", "cron_too_frequent");
    await expectCronError("2,59 1,3 * * *", "America/New_York", "cron_too_frequent");
    await expectCronError("0 9 * * *", "Invalid/Zone", "invalid_timezone");

    // Non-consecutive weekdays never trigger the midnight gap.
    expect(
      await validateCron(
        "0,58 0,23 * * 1,3,5",
        "UTC",
        FIVE_MINUTES,
        AbortSignal.timeout(5_000),
        NOW,
      ),
    ).toBe(Date.parse("2026-12-09T23:00:00.000Z"));
  });
});
