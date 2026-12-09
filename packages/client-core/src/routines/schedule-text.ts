import { createTranslator, type Language } from "@pibot/i18n";
import type { RoutineDraft } from "@pibot/protocol";

/**
 * Routine times read like the rest of the app: date plus 24-hour minutes, no seconds. The bare
 * toLocaleString default showed "11/14/2026, 8:30:00 AM" next to the chat's "17:09".
 */
export function routineTime(value: string | number | Date, language: string, timeZone?: string) {
  return new Date(value).toLocaleString(language, {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    ...(timeZone ? { timeZone } : {}),
  });
}

export function onceText(at: string, timezone: string, language: string) {
  return `${at ? routineTime(at, language, timezone) : "…"} · ${timezone}`;
}

// Human text never predicts the next occurrence; scheduler remains authoritative for DST/intervals.
export function cronText(expr: string, timezone: string, language: Language): string {
  const t = createTranslator(language);
  const [minute = "", hour = "", day = "", month = "", weekday = ""] = expr.trim().split(/\s+/);
  if (
    minute === "0" &&
    /^\d+(,\d+)+$/.test(hour ?? "") &&
    hour.split(",").every((h) => Number(h) < 24) &&
    day === "*" &&
    month === "*" &&
    (weekday === "*" || weekday === "1-5")
  ) {
    return t("routines.cronHours", {
      days: t(weekday === "1-5" ? "routines.preset.weekdays" : "routines.everyDay"),
      hours: hour
        .split(",")
        .map((h) => h.padStart(2, "0"))
        .join(", "),
      timezone,
    });
  }
  if (
    /^\d+$/.test(minute ?? "") &&
    /^\d+$/.test(hour ?? "") &&
    Number(minute) < 60 &&
    Number(hour) < 24 &&
    month === "*"
  ) {
    const time = `${hour.padStart(2, "0")}:${minute.padStart(2, "0")}`;
    let text: string | undefined;
    if (day === "*" && weekday === "*") text = t("routines.cronDaily", { time });
    else if (day === "*" && weekday === "1-5") text = t("routines.cronWeekdays", { time });
    else if (/^\d+$/.test(day ?? "") && weekday === "*")
      text = t("routines.cronMonthly", { day, time });
    else if (day === "*" && /^[0-6](,[0-6])*$/.test(weekday ?? ""))
      text = t("routines.cronWeekly", {
        days: weekday
          .split(",")
          .map((d) => t(`routines.day.${Number(d) as 0 | 1 | 2 | 3 | 4 | 5 | 6}`))
          .join(language === "zh" ? "、" : ", "),
        time,
      });
    if (text) return `${text} · ${timezone}`;
  }
  return t("routines.cronAdvanced", { expr, timezone });
}

/**
 * One trigger in plain words with its time zone, as the desktop proposal card lists it. Shared
 * so the phone's read-only proposal summary says exactly what the computer's card says.
 */
export function routineScheduleText(
  trigger: RoutineDraft["triggers"][number],
  language: Language,
): string {
  const t = createTranslator(language);
  if (trigger.kind === "cron") return cronText(trigger.expr, trigger.timezone, language);
  if (trigger.kind === "once")
    return `${t("routines.once")} · ${onceText(trigger.at, trigger.timezone, language)}`;
  if (trigger.kind === "folder") return `${t("routines.folder")} · ${trigger.path}`;
  if (trigger.kind === "connection")
    return `${t("routines.connection")} · ${t(`routines.check.${trigger.check}`)}`;
  if (trigger.kind === "calendar")
    return `${t("routines.calendar")} · ${
      trigger.event === "before_start"
        ? t("routines.calendar.beforeSummary", { minutes: trigger.minutesBefore })
        : t("routines.calendar.event.new_event")
    }`;
  return `${t("routines.github")} · ${trigger.repository}`;
}
