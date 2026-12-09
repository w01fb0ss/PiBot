# pibot-desktop

**Install [Pi Bot](https://pibot.space) from [pi](https://pi.dev), then open it with `/pibot`.**

Pi Bot is an open-source desktop app built on pi. Instead of one agent in one terminal, a team of
named Bots works on your own computer: you chat with them one to one or in groups, they hand work
to each other, and risky steps wait for your approval, on the desktop or on your phone.

![A Pi Bot team working in a group chat](https://pibot.space/assets/shots/team-en-light.jpg)

## Install

```bash
pi install npm:pibot-desktop
```

This installs the Pi Bot desktop app too, if it is not on this computer yet:

| System | What happens |
|---|---|
| macOS | Pi Bot is copied into Applications (or your own `~/Applications` without admin rights) and opened |
| Windows | The installer runs silently for your user only, without administrator rights, and Pi Bot opens |
| Linux (x64) | `Pi-Bot.AppImage` goes into `~/Applications` with a menu entry, and Pi Bot opens. Ubuntu 24.04 and later need the `.deb` instead; pi tells you where to get it |

The download is about 300 MB, so `pi install` takes a minute or two. The installer comes from
pibot.space and is checked against the SHA-512 published there before anything is installed. An
installed Pi Bot is never replaced; it updates itself from inside the app. pi reports the outcome
the next time it starts.

Using pnpm or bun for pi packages (they skip install scripts)? pi asks once at its next start
whether to install Pi Bot. To install only the `/pibot` command, set `PIBOT_DESKTOP_NO_APP=1`
before `pi install`.

Then type `/pibot` in pi:

| On this computer | What `/pibot` does |
|---|---|
| Pi Bot is installed | Brings Pi Bot's window to the front |
| Pi Bot is not installed | Asks, then downloads, checks and installs it |

## What you get in Pi Bot

- **A team, not a single agent.** Named Bots with their own roles, models, memory and folders.
  Put them in a group and a coordinator splits the work into a plan; each step shows who does it
  and how far it got.
- **Your coding agents in the same group.** Claude Code, Codex, Cursor, OpenCode and Antigravity
  join as Bots and work next to the others, under the same permission rules.
- **Approvals you can read.** Commands run in a sandbox; anything risky, outside the work folder
  or sent out stops on a card that says why. Answer it on the desktop or on the Android app.
- **Your browser, your computer.** Bots can work in your own Chrome or ego lite through the Pi Bot
  extension, operate desktop apps, run routines on a schedule, and use connected apps and MCP.
- **Bring your pi setup along.** In Pi Bot, open **Connections** and choose **Bring over from other
  AI tools** to bring over skills from pi, Claude Code, Codex and others.
- **Local first.** The brain runs on your machine with the model you choose (your own API key, a
  ChatGPT subscription or a local model). No telemetry; Pi Bot's own servers never see your chats
  or files.

![A group plan with steps, owners and progress](https://pibot.space/assets/shots/plan-en-light.jpg)

Pi Bot runs on macOS 13 or later, Windows 10 / 11 and 64-bit Linux, with an optional Android app.
Download: <https://pibot.space> · Source: <https://github.com/w01fb0ss/PiBot>

## Privacy

`/pibot` only asks your operating system to open a `pibot://open` link. Pi Bot accepts no data
through that link, so nothing about your pi session, folder or files is passed on.

Installing talks only to pibot.space: it reads the release manifest (`/updates/stable.json`), the
update feed with each installer's SHA-512 and size, and downloads the installer. Those are plain
file requests; nothing about this computer, pi or your sessions is sent. The extension has no
dependencies; all of it is in `extensions/index.ts` and `install.mjs`.

## License

Apache-2.0. Source: `apps/pi-package` in the [Pi Bot repository](https://github.com/w01fb0ss/PiBot).
