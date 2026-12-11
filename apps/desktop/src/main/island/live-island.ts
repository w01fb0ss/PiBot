import { activeToolLabel, toolTarget } from "@pibot/client-core";
import type { GuardRenderState, GuardWindow } from "@pibot/computer-use/host";
import { createTranslator, type Language, pickLocalized } from "@pibot/i18n";
import type { Logger } from "@pibot/observability";
import {
  DEFAULT_LIVE_ISLAND_OPACITY,
  LIVE_ISLAND_KINDS,
  type LiveActivity,
  type LiveActivityItem,
  MIN_COMPUTER_USE_ISLAND_OPACITY,
  type Settings,
  type UiNavigation,
} from "@pibot/protocol";
import { type IslandPresentation, liveIslandSupport } from "../../shared/live-island.ts";
import { writeIslandPosition } from "./island-state.ts";
import { createIslandWindow } from "./island-window.ts";

type Translate = ReturnType<typeof createTranslator>;

function compactApprovalTitle(title: string, botName: string) {
  // The card can prefix the request with a routine name. The island already labels its Bot.
  const divider = " · ";
  const dividerAt = title.indexOf(divider);
  const nestedStart = dividerAt + divider.length;
  const start = dividerAt >= 0 && title.startsWith(botName, nestedStart) ? nestedStart : 0;
  if (!title.startsWith(botName, start)) return title;
  const suffix = title.slice(start + botName.length);
  return /^(?:\s|想|请求)/u.test(suffix) ? title.slice(0, start) + suffix.trimStart() : title;
}

function statusText(item: LiveActivityItem, language: Language, t: Translate) {
  const title = item.localizedTitle ? pickLocalized(item.localizedTitle, language) : item.title;
  if (item.kind === "waiting")
    return title
      ? t("liveIsland.status.waitingNamed", { title: compactApprovalTitle(title, item.botName) })
      : t("liveIsland.status.waiting");
  if (item.step) {
    const [tool = "unknown_tool"] = item.step.split(": ", 1);
    return activeToolLabel(tool, toolTarget(tool, item.step), t);
  }
  if (item.replying) return t("liveIsland.status.replying");
  if (item.kind === "routine")
    return title ? t("liveIsland.status.routineNamed", { title }) : t("liveIsland.status.routine");
  return title ?? t(item.kind === "group" ? "liveIsland.status.group" : "liveIsland.status.chat");
}

/**
 * Decides when the live island shows and what it says. Inputs arrive from the brain (busy Bots,
 * settings), the GUI (whether the Pi Bot window is in front) and the computer-use guard (which
 * takes top priority in the island with a 60% opacity floor and remains visible even if the user
 * turned the live island off). The brain owner can keep a window of its own while the GUI is
 * closed. Wayland cannot pin windows at the top, so normal live-island activity stays off there
 * while active computer-use still degrades to an unpinned safety control bar.
 */
export function createLiveIsland(options: {
  dataDir?: string;
  outputDir: string;
  logger: Logger;
  platform: NodeJS.Platform;
  env: Readonly<Record<string, string | undefined>>;
  /** Bring the main window forward and open this place. */
  open(target: UiNavigation): void | Promise<void>;
}) {
  const support = liveIslandSupport(options.platform, options.env);
  if (support !== "supported")
    options.logger.info(JSON.stringify({ module: "live-island", event: "unsupported", support }));
  let window: ReturnType<typeof createIslandWindow> | undefined;
  let items: LiveActivityItem[] = [];
  let settings: Settings | undefined;
  let language: Language = "zh";
  let foreground = false;
  let guardState: GuardRenderState | undefined;
  let guardTitle: string | undefined;
  let guardAction: ((raw: unknown) => void) | undefined;
  let waylandGuardLogged = false;
  let disposed = false;
  let shown: LiveActivityItem[] = [];
  let reported: string | undefined;
  const target = (key: string) => shown.find((entry) => entry.key === key)?.target;

  const ensureWindow = () => {
    window ??= createIslandWindow({
      dataDir: options.dataDir,
      outputDir: options.outputDir,
      logger: options.logger,
      open: (key) => {
        const navigation = target(key);
        if (navigation) return options.open(navigation);
      },
      onGuardAction: (action) => guardAction?.(action),
    });
    return window;
  };

  const toIslandItems = (list: LiveActivityItem[], t: Translate) =>
    list.map((item) => ({
      key: item.key,
      name: item.botName,
      text: statusText(item, language, t),
      ...(item.runnerName ? { runner: t("liveIsland.onRunner", { name: item.runnerName }) } : {}),
      open: t("liveIsland.open", { bot: item.botName }),
      avatar: item.avatar,
      startedAt: Math.max(0, Date.parse(item.startedAt) || 0),
      ...(item.kind === "waiting" ? { waiting: true } : {}),
    }));

  const labels = (t: Translate): IslandPresentation["view"]["labels"] => ({
    previous: t("liveIsland.previous"),
    next: t("liveIsland.next"),
    // Templates: the window fills in the count, summary and running time itself.
    working: t("liveIsland.working"),
    othersWorking: t("liveIsland.othersWorking"),
    cycle: t("liveIsland.cycle"),
    seconds: t("liveIsland.seconds"),
    minutes: t("liveIsland.minutes"),
    hours: t("liveIsland.hours"),
  });

  const render = () => {
    if (disposed || support === "no_display") return;
    const kinds = new Set(settings?.liveIslandKinds ?? LIVE_ISLAND_KINDS);
    shown = items.filter((item) => kinds.has(item.kind));
    const activeGuard = guardState && guardState.rows.length > 0 ? guardState : undefined;

    if (activeGuard) {
      if (support === "wayland" && !waylandGuardLogged) {
        waylandGuardLogged = true;
        options.logger.info(
          JSON.stringify({ module: "live-island", event: "wayland_guard_unpinned" }),
        );
      }
      const t = createTranslator(language);
      const guardBots = new Set(activeGuard.rows.map((row) => row.botId));
      const islandEnabled = settings?.liveIsland !== false;
      const otherItems =
        islandEnabled && support === "supported"
          ? shown.filter((item) => !guardBots.has(item.botId))
          : [];
      const configuredOpacity = settings?.liveIslandOpacity ?? DEFAULT_LIVE_ISLAND_OPACITY;
      const opacity = islandEnabled
        ? Math.max(MIN_COMPUTER_USE_ISLAND_OPACITY, configuredOpacity)
        : DEFAULT_LIVE_ISLAND_OPACITY;
      const presentation: IslandPresentation = {
        title: guardTitle ?? t("liveIsland.windowTitle"),
        view: {
          mode: settings?.liveIslandContent ?? "full",
          opacity,
          labels: labels(t),
          items: toIslandItems(otherItems, t),
          guard: activeGuard,
        },
      };
      if (reported !== "computer_guard" && options.platform === "win32")
        options.logger.info(
          JSON.stringify({
            module: "live-island",
            event: "present",
            platform: options.platform,
            reason: "computer_guard",
          }),
        );
      reported = "computer_guard";
      ensureWindow().show(presentation, "guard");
      return;
    }

    if (support !== "supported") {
      window?.hide();
      return;
    }
    const hidden = !settings
      ? "settings_pending"
      : settings.liveIsland === false
        ? "disabled"
        : !shown.length
          ? "activity_filtered"
          : foreground
            ? "gui_focused"
            : undefined;
    const reason = items.length ? (hidden ?? "owner_presenter") : undefined;
    if (reason && reason !== reported && options.platform === "win32")
      options.logger.info(
        JSON.stringify({
          module: "live-island",
          event: hidden ? "hidden" : "present",
          platform: options.platform,
          reason,
        }),
      );
    reported = reason;
    if (hidden) {
      window?.hide();
      return;
    }
    const t = createTranslator(language);
    const presentation: IslandPresentation = {
      title: t("liveIsland.windowTitle"),
      view: {
        mode: settings?.liveIslandContent ?? "full",
        opacity: settings?.liveIslandOpacity ?? DEFAULT_LIVE_ISLAND_OPACITY,
        labels: labels(t),
        items: toIslandItems(shown, t),
      },
    };
    ensureWindow().show(presentation, "normal");
  };

  return {
    support,
    activity(value: LiveActivity) {
      items = value.items;
      render();
    },
    settings(next: Settings, nextLanguage: Language) {
      settings = next;
      language = nextLanguage;
      render();
    },
    foreground(value: boolean) {
      if (foreground === value) return;
      foreground = value;
      render();
    },
    createGuardWindow(input: {
      outputDir: string;
      title: string;
      onAction(raw: unknown): void;
    }): GuardWindow {
      guardTitle = input.title;
      guardAction = input.onAction;
      return {
        show(state: GuardRenderState) {
          guardState = state;
          render();
        },
        hide() {
          if (!guardState) return;
          guardState = undefined;
          render();
        },
        destroy() {
          guardState = undefined;
          guardAction = undefined;
          render();
        },
      };
    },
    withHiddenForScreenshot<T>(fn: () => Promise<T>): Promise<T> {
      return window ? window.withHiddenForScreenshot(fn) : fn();
    },
    resetPosition() {
      if (disposed) return;
      if (window) window.resetPosition();
      else if (options.dataDir) writeIslandPosition(options.dataDir, null, options.logger);
    },
    dispose() {
      disposed = true;
      guardState = undefined;
      guardAction = undefined;
      window?.destroy();
      window = undefined;
    },
  };
}
