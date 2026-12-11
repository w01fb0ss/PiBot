# Pi Bot

**Tell Pi what you need. A team of AI Bots plans it and does it on your own computer, and every
risky step waits for your OK, even from your phone.** Open source, local-first, on macOS,
Windows and Linux, with an Android app. Built on the [pi](https://github.com/earendil-works/pi)
agent kernel.

- **Safe by default.** Commands run in a sandbox, every tool call goes through one policy engine,
  and every change is listed for review; on macOS it rolls back from automatic checkpoints.
- **Approve from anywhere.** The Android app links to your computer over an end-to-end
  encrypted connection. Approve a step from your phone and the Bots finish and send the result back.
- **Bring your coding agents.** Claude Code, Codex, Cursor, OpenCode and Antigravity join as Bots
  next to your own, in direct and group chats, behind the same approvals.
- **Yours.** Apache-2.0, no telemetry, local models through Ollama or your own API keys.

<p align="center">
  <a href="LICENSE"><img alt="License: Apache-2.0" src="https://img.shields.io/badge/license-Apache--2.0-blue"></a>
  <a href="https://github.com/w01fb0ss/PiBot/releases"><img alt="Latest release" src="https://img.shields.io/github/v/release/w01fb0ss/PiBot?include_prereleases"></a>
  <img alt="Platforms" src="https://img.shields.io/badge/platform-macOS%20%7C%20Windows%20%7C%20Linux%20%7C%20Android-lightgrey">
  <a href="https://pibot.space"><img alt="Website" src="https://img.shields.io/badge/website-pibot.space-8b5cf6"></a>
  <a href="https://pibot.space/en/guides/"><img alt="Docs" src="https://img.shields.io/badge/docs-pibot.space%2Fen%2Fguides-0ea5e9"></a>
</p>

<p align="center">
  <a href="docs/assets/pibot-intro-60s.mp4"><img src="docs/assets/pibot-intro-15s.gif" width="800" alt="Pi Bot in 15 seconds (click for the 60-second video with sound)"></a>
</p>

<p align="center">▶ <a href="docs/assets/pibot-intro-60s.mp4">Watch the 60-second video</a> · <a href="https://pibot.space">Download</a> · <a href="docs/guide/README.md">User guide</a> · <a href="https://pibot.space/en/guides/">Online docs</a></p>

[English](README.md) · [中文](README.zh-CN.md) · [日本語](README.ja.md) · [Türkçe](README.tr.md)

Pi Bot is a desktop app in which a team of named Bots works on your own computer. You chat with a
Bot directly or put several in a group chat, give them a working folder, and they plan, run
commands, edit files and hand work to each other, while every risky step waits for your approval.
The "brain" runs on your machine too: chats, files, memory and keys stay local, and only the
model provider you choose sees the prompts you send.

Website and downloads: <https://pibot.space> · User guide: [docs/guide](docs/guide/README.md) · Online docs: <https://pibot.space/en/guides/>

## Sponsors

<a href="https://modelgo.ai/?utm_source=pibot&amp;utm_medium=sponsorship&amp;utm_content=readme&amp;campaign_id=pibot&amp;ad_group_id=readme" target="_blank" rel="noopener noreferrer">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/sponsors/modelgo-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/sponsors/modelgo-light.svg" />
    <img src="docs/assets/sponsors/modelgo-light.svg" alt="ModelGo" height="36" />
  </picture>
</a>

One API key, every model.

## What's new

**v0.2.1**
- **Interface language packs:** beyond 中文 and English, export the English text in Settings ›
  General › Language packs, translate it and import it back (the phone follows), or ask Pi to
  switch, import, remove or make a pack; approval, permission and key wording stays in English.
- **Your own browser first:** name Chrome, Edge or Firefox and the Bot works there through the
  Pi Bot extension with your sign-ins (typing, shortcuts, uploads, waiting for requests, controls a
  site draws itself); only what the extension can't do falls back to computer use, decided before
  any card.
- **Models:** connect OpenRouter in one click with no key to copy (free accounts start on a free
  model), set the thinking level per topic or group task right beside the model, and add DeepSeek
  Harness as an external agent Bot (preview) behind Pi Bot's approvals.
- **Safer files, smoother runs:** Bots move deleted files to the Trash / Recycle Bin so you can
  restore them; routines reuse the access tokens you allowed for them; long chats show which part
  is being organized; finished group plan steps list the files they delivered.
- **More:** old Office files (`.doc`/`.xls`/`.ppt`/`.rtf`) on all three platforms, Windows
  included; an "Updating Pi Bot…" window on Windows; SMS codes that arrive just before the Bot
  asks are no longer missed; notarized Mac installers; community fixes for Windows paths,
  OpenCode, schedules and folder watching.

**v0.2.0**
- **Messaging apps:** connect Telegram, Feishu/Lark, WeCom, DingTalk, Slack and Discord in Settings ›
  Remote access to chat with Bots, switch with `/`, tap approvals and send images or files directly
  from your computer (no Pi Bot server in between).
- **Phone approvals & iOS:** approve computer use, sign-in accounts, outgoing drafts and routines
  from your phone; the iOS app is in public beta on [TestFlight](https://testflight.apple.com/join/uUHRmfsu).
- **Routines ask less:** approvals default to "Always allow for this routine" with a plain-word
  permission list you can revoke one by one, per-routine Auto-approve, single-app computer use
  (such as Calendar only), first-run trial promotion and one-click rerun for a blocked step.
- **Coding agents, Pi & memory:** every Codex command goes through Pi Bot's approval cards (with
  outside-sandbox fallback and usage receipts); Pi builds Bots from a sentence, image or video with
  built-in image generation; local memory adds a memory graph, plain "Will remember" cards and
  reference-layer spillover; Live Island adds Pause/Stop and `Esc` stop during computer use;
  groups keep going and post finished files directly in the chat.
- **More:** built-in read-only Douyin connection, old Office files (`.doc`/`.xls`/`.ppt`) on macOS
  and Linux, optional You.com web search, macOS Developer ID signing & notarization, and Windows /
  Ubuntu 24.04 fixes.

**v0.1.3**
- External agents (Claude Code, Codex, Antigravity, Cursor) get the same Pi Bot tools as other
  Bots, under the same permissions and audit log.
- Approval cards say why they ask and add "Allow for this round"; Pi's dispatch card can
  auto-approve actions in one task.
- Group plans can run writer → pictures → video: pictures in the requested ratio, video settings
  fitted to the model, clips joined into one film, and one-click retry for a failed video.
- Phone and Runner links show direct or relay, why, and the measured latency, and recover after
  sleep. The iOS app is adapted and documented: [build it yourself](apps/mobile/docs/ios-build.md).

**v0.1.2**
- The Live Island can be dragged anywhere on screen and remembers where you put it; set its
  opacity in Settings.
- Groups are no longer capped at six members, on desktop and Android.
- Third-party MCP tools with richer parameter schemas (such as email servers) work, and group
  plans recover and report more reliably.

**v0.1.1**
- Local Magpie gateways can serve image and video models; Keenable is available as a web search
  provider.
- Larger skill imports, an "All Bots" switch for skills and fixes for the Live Island and the
  browser extension on Windows.

**v0.1.0**, the first public beta: import ChatGPT, Claude and Gemini exports or Claude Code,
Codex, Cursor, OpenCode and Antigravity sessions; Pi assigns work to Bots and groups; the Live
Island and the Pi Bot Browser extension; images, video and the Media Desk.

[All releases](https://github.com/w01fb0ss/PiBot/releases) ·
[Release notes on the website](https://pibot.space/en/releases/)

## What it does

- **Bots and roles.** Create Bots with a name, a role (developer, researcher, writer, translator,
  …), their own model, skills, permissions and memory.
- **Direct and group chats.** A group has a coordinator that plans, hands steps to members and
  collects the results; you confirm the plan before it runs.
- **Working folders and changes.** Bots work inside folders you choose. Every change is listed,
  reviewable and, on macOS, restorable from automatic checkpoints.
- **Approvals and permissions.** Every tool call goes through one policy engine. Commands run in
  a sandbox ([`@anthropic-ai/sandbox-runtime`](https://github.com/anthropics/sandbox-runtime)),
  and approvals, commands and anything sent outward are written to an audit log.
- **Routines and to-dos.** Scheduled, folder-triggered and connection-triggered tasks.
- **Connections.** Apps, MCP servers, skills and knowledge bases.
- **Models.** Local models through Ollama, OpenRouter, your own API keys, and supported
  subscription sign-ins.
- **More devices, optional.** An Android app, runners on other computers or servers, a relay you
  can host yourself, and use from editors over ACP.

Pi Bot runs on macOS 13 Ventura or later, Windows 10 / 11 and 64-bit Linux. It has no telemetry,
and Pi Bot's own servers never receive your chats or files. Besides the model provider you choose,
it connects only for update checks, the websites and searches your Bots use, and features you turn
on (phone, runners, connections), each explained first. See
[docs/privacy](docs/privacy/en/outbound-connections.md) for every outbound connection.

## Install

Download the desktop app from <https://pibot.space>, then follow
[Getting started](docs/guide/en/01-getting-started.md).

- **macOS:** from 0.2.1, the DMG on the website is signed with an Apple Developer ID and notarized.
  An installed 0.2.0 still updates in the app as usual. Your data always stays; the first time it
  runs as the notarized build (after installing the DMG over an older version, or after the later
  in-app update that switches over), choose **Always Allow** if macOS asks for Keychain access, and
  re-enable Accessibility and Screen Recording in Settings › Computer use; if Pi Bot already shows
  as on in System Settings but Pi Bot still says off, remove it from that list with − and add it
  back with +.
- **Windows:** releases are not yet signed with a Windows code-signing certificate; if SmartScreen
  appears, click **More info › Run anyway**. Windows and Linux (AppImage) update from inside the app.

The Android app downloads from the same site. The iOS app is in public beta: install Apple's
TestFlight on your iPhone, then open https://testflight.apple.com/join/uUHRmfsu, or
[build it yourself](apps/mobile/docs/ios-build.md) with a Mac and Xcode.

Every installer is built from this repository by GitHub Actions, with `SHA256SUMS` to check it.

## Build from source

Requirements: Node from [`.nvmrc`](.nvmrc) and pnpm 12.

```sh
git clone https://github.com/w01fb0ss/PiBot.git
cd PiBot
nvm use
pnpm install
pnpm dev        # start the desktop app in development
```

Set `PIBOT_DATA_DIR` to keep development data apart from an installed Pi Bot. Other commands:

| Command | Purpose |
|---|---|
| `pnpm check` | Frozen install, typecheck, lint, policy matrix and tests |
| `pnpm check:changed [base]` | The same checks limited to what changed |
| `pnpm verify` | `check`, build, renderer smoke test and the end-to-end acceptance suites |
| `pnpm build` | electron-vite build (no installer) |

## Repository layout

| Path | Contents |
|---|---|
| `apps/desktop` | The Electron app (main process, renderer, packaging) |
| `apps/mobile` | The Android app (React Native + Expo) |
| `apps/relay` | The relay for phone and runner connections (Cloudflare Worker) |
| `apps/runner`, `apps/cli` | The headless runner and command-line entry |
| `apps/plugins` | Bundled plugins (MCP and/or skills) |
| `packages/teams/builtin` | The roles and groups bundled for offline use; the full role library is [pibot-roles](https://github.com/w01fb0ss/pibot-roles) |
| `packages/*` | The brain and its capabilities, in five layers; see [AGENTS.md](AGENTS.md) |
| `docs/guide`, `docs/privacy` | User guide and outbound-connection notes |
| `tests`, `tools` | End-to-end suites, the fake model and development tools |

The agent kernel is [pi](https://github.com/earendil-works/pi), pinned as an npm dependency and
used only in `packages/agent`. The brain does not depend on Electron, so the same code runs
headless.

## Community

Join the Pi Bot Telegram group to ask questions, share what your Bots are doing and hear about new releases first: [t.me/+zzEe3q-8QflkOTJl](https://t.me/+zzEe3q-8QflkOTJl)

Thanks to [LINUX DO](https://linux.do/) for supporting open-source projects and giving developers
a place to share and discuss them.

## Contributing

Issues and pull requests are welcome. Please read [CONTRIBUTING.md](CONTRIBUTING.md) and the rules
in [AGENTS.md](AGENTS.md) first; report security problems as described in
[SECURITY.md](SECURITY.md), not in public issues.

## Contributors

Thank you to everyone who has contributed to Pi Bot. See the
[contribution activity](https://github.com/w01fb0ss/PiBot/graphs/contributors) on GitHub.

<!-- CONTRIBUTORS:START -->
<table>
  <tbody>
    <tr>
      <td align="center" valign="top"><a href="https://github.com/w01fb0ss"><img src="https://github.com/w01fb0ss.png?size=96" width="64" height="64" alt="@w01fb0ss" /><br /><sub><b>@w01fb0ss</b></sub></a></td>
      <td align="center" valign="top"><a href="https://github.com/Pybsama"><img src="https://github.com/Pybsama.png?size=96" width="64" height="64" alt="@Pybsama" /><br /><sub><b>@Pybsama</b></sub></a></td>
      <td align="center" valign="top"><a href="https://github.com/agooll"><img src="https://github.com/agooll.png?size=96" width="64" height="64" alt="@agooll" /><br /><sub><b>@agooll</b></sub></a></td>
      <td align="center" valign="top"><a href="https://github.com/rajnishmanitiwari"><img src="https://github.com/rajnishmanitiwari.png?size=96" width="64" height="64" alt="@rajnishmanitiwari" /><br /><sub><b>@rajnishmanitiwari</b></sub></a></td>
      <td align="center" valign="top"><a href="https://github.com/brainsparker"><img src="https://github.com/brainsparker.png?size=96" width="64" height="64" alt="@brainsparker" /><br /><sub><b>@brainsparker</b></sub></a></td>
      <td align="center" valign="top"><a href="https://github.com/yuearc"><img src="https://github.com/yuearc.png?size=96" width="64" height="64" alt="@yuearc" /><br /><sub><b>@yuearc</b></sub></a></td>
    </tr>
    <tr>
      <td align="center" valign="top"><a href="https://github.com/juemimgcd"><img src="https://github.com/juemimgcd.png?size=96" width="64" height="64" alt="@juemimgcd" /><br /><sub><b>@juemimgcd</b></sub></a></td>
      <td align="center" valign="top"><a href="https://github.com/coolpope"><img src="https://github.com/coolpope.png?size=96" width="64" height="64" alt="@coolpope" /><br /><sub><b>@coolpope</b></sub></a></td>
      <td align="center" valign="top"><a href="https://github.com/Burakceliks"><img src="https://github.com/Burakceliks.png?size=96" width="64" height="64" alt="@Burakceliks" /><br /><sub><b>@Burakceliks</b></sub></a></td>
      <td align="center" valign="top"><a href="https://github.com/eltociear"><img src="https://github.com/eltociear.png?size=96" width="64" height="64" alt="@eltociear" /><br /><sub><b>@eltociear</b></sub></a></td>
      <td align="center" valign="top"><a href="https://github.com/KGKallasmaa"><img src="https://github.com/KGKallasmaa.png?size=96" width="64" height="64" alt="@KGKallasmaa" /><br /><sub><b>@KGKallasmaa</b></sub></a></td>
    </tr>
  </tbody>
</table>
<!-- CONTRIBUTORS:END -->

## Star History

<a href="https://www.star-history.com/#w01fb0ss/PiBot&Date">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=w01fb0ss/PiBot&type=Date&theme=dark" />
    <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/svg?repos=w01fb0ss/PiBot&type=Date" />
    <img alt="Star History Chart" src="https://api.star-history.com/svg?repos=w01fb0ss/PiBot&type=Date" />
  </picture>
</a>

## License

[Apache License 2.0](LICENSE). See [NOTICE](NOTICE) and
[THIRD_PARTY_NOTICES](THIRD_PARTY_NOTICES) for attributions.
