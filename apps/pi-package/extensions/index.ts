/**
 * pibot-desktop: installs Pi Bot (https://pibot.space) with `pi install npm:pibot-desktop` and
 * opens it from pi with `/pibot`.
 *
 * Opening only asks the operating system to open a `pibot://open` link, which brings Pi Bot's
 * window to the front. Pi Bot accepts no data through that link, so nothing about this pi session,
 * its folder or its files is passed on. Installing (`../install.mjs`) downloads the app from
 * pibot.space and checks it against the published SHA-512; nothing else goes over the network.
 *
 * pi's own packages are deliberately not imported: the few members used are typed here, so the
 * package has no dependencies at all.
 */

interface ExecResult {
  code: number;
  stdout: string;
  stderr: string;
}

import {
  failureOf,
  findInstalled,
  type InstallFailure,
  installPiBot,
  launch,
  readStatus,
  writeStatus,
} from "../install.mjs";

interface CommandContext {
  hasUI: boolean;
  ui: {
    notify(message: string, type?: "info" | "warning" | "error"): void;
    confirm(title: string, message: string): Promise<boolean>;
    setStatus(key: string, text: string | undefined): void;
  };
}

interface PiApi {
  registerCommand(
    name: string,
    command: { description: string; handler(args: string, ctx: CommandContext): Promise<void> },
  ): void;
  on(
    event: "session_start",
    handler: (event: { reason: string }, ctx: CommandContext) => unknown,
  ): void;
  exec(
    command: string,
    args: string[],
    options?: { timeout?: number; signal?: AbortSignal },
  ): Promise<ExecResult>;
}

const LINK = "pibot://open";
const DOWNLOAD = "https://pibot.space";

/**
 * How to open Pi Bot on each system, or why it cannot be opened. Openers differ in how they fail
 * when nothing has registered `pibot://`: `open` and PowerShell (with -ErrorAction Stop) exit
 * non-zero, but some Linux desktops hand an unknown scheme to the browser and report success, so
 * Linux asks the MIME database for a handler first.
 */
async function openPiBot(pi: PiApi): Promise<"opened" | "missing" | "unsupported"> {
  const run = async (command: string, args: string[]) => {
    try {
      return await pi.exec(command, args, { timeout: 15_000 });
    } catch {
      // The opener itself is missing (e.g. no xdg-utils): treated like a missing Pi Bot.
      return undefined;
    }
  };
  if (process.platform === "darwin")
    return (await run("open", [LINK]))?.code === 0 ? "opened" : "missing";
  if (process.platform === "win32") {
    const result = await run("powershell.exe", [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      `Start-Process '${LINK}' -ErrorAction Stop`,
    ]);
    return result?.code === 0 ? "opened" : "missing";
  }
  if (process.platform === "linux") {
    const handler = await run("xdg-mime", ["query", "default", "x-scheme-handler/pibot"]);
    if (handler?.code !== 0 || !handler.stdout.trim()) return "missing";
    return (await run("xdg-open", [LINK]))?.code === 0 ? "opened" : "missing";
  }
  return "unsupported";
}

function chinese(): boolean {
  const locale =
    process.env.LC_ALL ||
    process.env.LC_MESSAGES ||
    process.env.LANG ||
    Intl.DateTimeFormat().resolvedOptions().locale;
  return /^zh/i.test(locale ?? "");
}

const text = {
  opened: {
    en: "Opened Pi Bot. To bring your pi skills over, open Connections and choose Bring over from other AI tools.",
    zh: "已打开 Pi Bot。要把 pi 的技能带过去，在 Pi Bot 的「连接」里点「从其他 AI 工具带过来」。",
  },
  missing: {
    en: `Pi Bot is not installed (or has not been opened once yet). Run /pibot in pi's interactive mode to install it, or download it from ${DOWNLOAD}.`,
    zh: `这台电脑上还没有 Pi Bot（或者装好后还没打开过）。在 pi 的交互界面里输入 /pibot 安装，或从 ${DOWNLOAD} 下载。`,
  },
  installed: {
    en: "Pi Bot is installed and open. Run /pibot in pi any time to bring it to the front.",
    zh: "Pi Bot 已经装好并打开了。以后在 pi 里输入 /pibot 就能把它调出来。",
  },
  confirmTitle: { en: "Install Pi Bot?", zh: "安装 Pi Bot？" },
  confirmBody: {
    en: "Pi Bot is not on this computer yet. Download it from pibot.space (about 300 MB), check it against the published SHA-512 and install it for you? An installed Pi Bot is never replaced.",
    zh: "这台电脑上还没有 Pi Bot。要从 pibot.space 下载（约 300 MB），按官网公布的 SHA-512 校验后自动装好吗？已经装了的 Pi Bot 不会被覆盖。",
  },
  later: {
    en: "OK. Run /pibot whenever you want to install Pi Bot.",
    zh: "好的。想装的时候在 pi 里输入 /pibot。",
  },
  downloading: { en: "Pi Bot: downloading {percent}%", zh: "Pi Bot：正在下载 {percent}%" },
  unsupported: {
    en: `This system cannot open Pi Bot links. Pi Bot runs on macOS, Windows and Linux: ${DOWNLOAD}`,
    zh: `这个系统打不开 Pi Bot 的链接。Pi Bot 支持 macOS、Windows 和 Linux：${DOWNLOAD}`,
  },
} as const;

const failures: Record<string, { en: string; zh: string }> = {
  network: {
    en: "Pi Bot could not be downloaded: pibot.space is unreachable. Check the network, then run /pibot to try again.",
    zh: "Pi Bot 没下载下来：连不上 pibot.space。检查网络后在 pi 里输入 /pibot 重试。",
  },
  server: {
    en: `pibot.space did not offer an installer just now ({status}). Run /pibot later to try again, or download it from ${DOWNLOAD}.`,
    zh: `pibot.space 暂时没给出安装包（{status}）。稍后输入 /pibot 重试，或从 ${DOWNLOAD} 下载。`,
  },
  corrupt: {
    en: "The downloaded installer did not match the published SHA-512 (an interrupted or altered download) and was deleted. Run /pibot to download it again.",
    zh: "下载的安装包和官网公布的 SHA-512 对不上（下载中断或被改动），已删除。输入 /pibot 重新下载。",
  },
  install: {
    en: `Pi Bot was downloaded but not installed. Run /pibot to try again, or install it from ${DOWNLOAD}.`,
    zh: `Pi Bot 下载好了但没装上。输入 /pibot 重试，或从 ${DOWNLOAD} 下载手动安装。`,
  },
  needs_deb: {
    en: "This Linux (Ubuntu 24.04 or later) needs the .deb build of Pi Bot: download {url}, then run sudo apt install ./ followed by the file name.",
    zh: "这台 Linux（Ubuntu 24.04 及以后）要用 .deb 版的 Pi Bot：下载 {url}，然后运行 sudo apt install ./加上文件名。",
  },
  unsupported: text.unsupported,
  aborted: { en: "Pi Bot download cancelled.", zh: "已取消下载 Pi Bot。" },
};

function lang(): "zh" | "en" {
  return chinese() ? "zh" : "en";
}

function failureText(failure: InstallFailure): string {
  const entry = failures[failure.code] ?? failures.install ?? text.missing;
  return Object.entries(failure.detail).reduce(
    (message, [key, value]) => message.replaceAll(`{${key}}`, value),
    entry[lang()],
  );
}

/** Downloads and installs with a progress line in pi's footer; returns whether Pi Bot is now there. */
async function installWithProgress(ctx: CommandContext): Promise<boolean> {
  let shown = -1;
  try {
    const result = await installPiBot({
      onProgress(done, total) {
        const percent = Math.floor((done / total) * 100);
        if (percent === shown) return;
        shown = percent;
        ctx.ui.setStatus("pibot", text.downloading[lang()].replace("{percent}", String(percent)));
      },
    });
    writeStatus({ ...result, reported: true });
    if (result.state === "already") launch(result.path);
    ctx.ui.notify(text.installed[lang()], "info");
    return true;
  } catch (error) {
    const failure = failureOf(error);
    writeStatus({ state: "failed", ...failure, reported: true });
    ctx.ui.notify(failureText(failure), "warning");
    return false;
  } finally {
    ctx.ui.setStatus("pibot", undefined);
  }
}

/**
 * At pi's first start after `pi install`: report what the install script did, or, when the
 * package manager skipped install scripts (pnpm, bun, ignore-scripts), offer the install once.
 */
async function onStartup(ctx: CommandContext): Promise<void> {
  if (!ctx.hasUI) return;
  const status = readStatus();
  if (status && !status.reported) {
    writeStatus({ ...status, reported: true });
    if (status.state === "installed") ctx.ui.notify(text.installed[lang()], "info");
    else if (status.state === "failed" && status.code)
      ctx.ui.notify(failureText({ code: status.code, detail: status.detail ?? {} }), "warning");
    return;
  }
  if (status) return;
  writeStatus({ state: "skipped", reported: true });
  if (await findInstalled()) return;
  if (await ctx.ui.confirm(text.confirmTitle[lang()], text.confirmBody[lang()]))
    await installWithProgress(ctx);
  else ctx.ui.notify(text.later[lang()], "info");
}

export default function pibot(pi: PiApi): void {
  pi.on("session_start", (event, ctx) => {
    if (event.reason !== "startup") return;
    // Never block pi's start on the network or a dialog.
    void onStartup(ctx).catch(() => undefined);
  });
  pi.registerCommand("pibot", {
    description: "Open Pi Bot, the desktop app for teams of Bots built on pi",
    async handler(_args, ctx) {
      const say = (key: keyof typeof text, type: "info" | "warning") => {
        const message = text[key][lang()];
        if (ctx.hasUI) ctx.ui.notify(message, type);
        else console.log(message);
      };
      const outcome = await openPiBot(pi);
      if (outcome === "missing" && ctx.hasUI) {
        // Installed but its link not registered yet (first start pending): just start it.
        const installed = await findInstalled();
        if (installed && installed !== "registered") {
          launch(installed);
          say("opened", "info");
          return;
        }
        if (await ctx.ui.confirm(text.confirmTitle[lang()], text.confirmBody[lang()]))
          await installWithProgress(ctx);
        else say("later", "info");
        return;
      }
      say(outcome, outcome === "opened" ? "info" : "warning");
    },
  });
}
