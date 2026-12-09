/*
 * Main ↔ live-island window contract. The island page has no script of its own; its sandboxed
 * preload draws what main sends and reports clicks and its measured size. Both directions are
 * parsed with these schemas where they arrive.
 */
import {
  MAX_LIVE_ISLAND_OPACITY,
  MIN_COMPUTER_USE_ISLAND_OPACITY,
  MIN_LIVE_ISLAND_OPACITY,
} from "@pibot/protocol";
import { z } from "zod";

export const LIVE_ISLAND_STATE = "pibot-island:state";
export const LIVE_ISLAND_READY = "pibot-island:ready";
export const LIVE_ISLAND_ACTION = "pibot-island:action";

const line = z.string().min(1).max(400);
export const IslandAvatarSchema = z.strictObject({
  shape: z.string().max(64),
  color: z.string().max(64),
  eyes: z.string().max(64),
  image: z
    .string()
    .max(200_000)
    .regex(/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/u)
    .nullable(),
});
export const IslandItemSchema = z.strictObject({
  key: z.string().min(1).max(200),
  name: line,
  text: line,
  /** Localized location of a run on a paired device. */
  runner: line.optional(),
  /** Accessible name of the row's open button. */
  open: line,
  avatar: IslandAvatarSchema,
  startedAt: z.number().int().nonnegative(),
  /** Waiting for the user (an approval): the avatars-only island shows who and what. */
  waiting: z.boolean().optional(),
});
export const IslandGuardRowSchema = z.strictObject({
  botId: z.string().min(1).max(200),
  avatar: IslandAvatarSchema,
  color: z
    .string()
    .regex(/^[a-z]{1,20}$/)
    .optional(),
  mode: z.enum(["background", "foreground", "paused", "waiting"]),
  text: line,
  canPause: z.boolean(),
  canResume: z.boolean(),
  showEscHint: z.boolean(),
  confirm: z
    .strictObject({
      requestId: z.string().min(1).max(200),
      text: line,
      allowLabel: line.optional(),
    })
    .nullable(),
});
export const IslandGuardStateSchema = z.strictObject({
  labels: z.strictObject({
    pause: line,
    resume: line,
    stop: line,
    allow: line,
    skip: line,
    escHint: line,
    hint: line,
  }),
  rows: z.array(IslandGuardRowSchema).min(1).max(20),
});
const IslandViewObjectSchema = z.strictObject({
  mode: z.enum(["full", "avatars"]),
  opacity: z.number().int().min(MIN_LIVE_ISLAND_OPACITY).max(MAX_LIVE_ISLAND_OPACITY),
  labels: z.strictObject({
    previous: line,
    next: line,
    /** Templates with `{count}`. */
    working: line,
    /** Template with `{count}` and `{summary}` for concurrent Bots tucked under computer-use. */
    othersWorking: line,
    cycle: line,
    seconds: line,
    minutes: line,
    hours: line,
  }),
  items: z.array(IslandItemSchema).max(20),
  guard: IslandGuardStateSchema.optional(),
});
export const IslandStateSchema = IslandViewObjectSchema.extend({
  theme: z.enum(["light", "dark"]),
})
  .refine((view) => view.items.length > 0 || view.guard !== undefined)
  .refine((view) => !view.guard || view.opacity >= MIN_COMPUTER_USE_ISLAND_OPACITY);
export type IslandState = z.infer<typeof IslandStateSchema>;
export type IslandPresentation = { title: string; view: z.infer<typeof IslandViewObjectSchema> };
export const IslandGuardActionSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.enum(["pause", "resume", "stop"]),
    botId: z.string().min(1).max(200),
  }),
  z.strictObject({ kind: z.literal("stopAll") }),
  z.strictObject({
    kind: z.literal("foreground"),
    requestId: z.string().min(1).max(200),
    allow: z.boolean(),
  }),
]);
export const IslandActionSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("open"), key: z.string().min(1).max(200) }),
  // The pill's laid-out size, so the window covers only the pill and not the screen around it.
  z.strictObject({
    kind: z.literal("size"),
    width: z.number().int().min(1).max(1200),
    height: z.number().int().min(1).max(480),
  }),
  z.strictObject({
    kind: z.literal("drag"),
    phase: z.enum(["start", "move", "end"]),
  }),
  z.strictObject({
    kind: z.literal("guard"),
    action: IslandGuardActionSchema,
  }),
]);
export type IslandSupport = "supported" | "wayland" | "no_display";
/**
 * Whether this session can keep a small non-focusable window on top at a chosen position.
 * Electron runs natively on Wayland there, and Wayland lets neither place nor raise windows.
 */
export function liveIslandSupport(
  platform: NodeJS.Platform,
  env: Readonly<Record<string, string | undefined>>,
): IslandSupport {
  if (platform !== "linux") return "supported";
  if (env.XDG_SESSION_TYPE === "wayland" || env.WAYLAND_DISPLAY) return "wayland";
  return env.DISPLAY ? "supported" : "no_display";
}
