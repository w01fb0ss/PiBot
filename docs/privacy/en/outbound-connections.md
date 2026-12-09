# Outbound connections

[中文](../zh/outbound-connections.md)

This page lists every network connection Pi Bot can make: the desktop app, the phone app (Android and iPhone / iPad) and the runner. For each one it says who receives it, what is sent, when it happens, whether it is on by default, and how to turn it off. The list is taken from the source code (Pi Bot 0.0.3); when a change adds or changes a connection, this page changes in the same release.

## In short

- **No telemetry.** Pi Bot has no analytics, no usage tracking, no automatic crash reports and no Pi Bot account. Problem reports are only sent by you (see [Problem reports](#problem-reports)).
- **Your content stays on your computer.** Chats, files, memory, settings and keys are stored locally. Content leaves only for a service you picked for the work at hand: the model provider, the search service, the websites a Bot opens, and the apps and MCP servers you connect.
- **Pi Bot's own servers never receive your chats or files.** They are `pibot.space` (updates), `roles.pibot.space` (role library), `relay.pibot.space` (phone and runner relay, end-to-end encrypted) and `auth.pibot.space` (only for Gmail's Google sign-in).
- **Third-party components stay quiet.** The pi agent kernel inside Pi Bot runs with its model catalog download, version check and telemetry switched off, and the computer-use driver runs with its telemetry and update check switched off.

## Overview

| Connection | Receiver | On by default? |
|---|---|---|
| [Update checks](#update-checks) | `pibot.space` | Yes |
| [Role library](#role-library) | `roles.pibot.space` | Only when you use it |
| [Model providers](#model-providers) | The provider you configure | Only after you set up a model |
| [Import memory distillation](#import-memory-distillation) | The provider and model named in the preview | Off. Opt in for each import. |
| [ChatGPT plan](#chatgpt-plan) | `auth.openai.com`, `api.openai.com` or `chatgpt.com` | When signing in, refreshing sign-in or using a signed-in model |
| [Web search](#web-search) | DuckDuckGo, Bing, Brave, Tavily, Keenable, You.com or your SearXNG | Yes, asks on first use |
| [Websites Bots visit](#websites-bots-visit) | The sites themselves | Yes |
| [Commands Bots run](#commands-bots-run) | Package registries, your allowed sites, your SSH hosts | Yes, limited |
| [MCP servers and connected apps](#mcp-servers-and-connected-apps) | The services you connect | No |
| [Douyin (official CLI)](#douyin-official-cli) | ByteDance / Douyin (`lf-aihub.douyinpic.com`, `open.douyin.com`, `api.amemv.com`) | No |
| [Gmail](#gmail) (not released yet) | Google, `auth.pibot.space` | No |
| [Skills](#skills) | GitHub, PyPI, npm | Only when you import or prepare one |
| [External agents](#external-agents) | npm, then the agent's own vendor | No |
| [Phone and runners: relay](#relay) | `relay.pibot.space` or your own relay | No |
| [Phone and runners: direct connection](#direct-connection-stun) | `stun.cloudflare.com`, `stun.chat.bilibili.com` (STUN) | Yes, once the relay is on |
| [Phone notifications](#phone-notifications) | Expo, Google Firebase (Android), Apple Push Notification service (iPhone) | Only if the phone allows notifications |
| [Phone offline replies](#phone-offline-replies) | The model provider, from the phone | No |
| [Messaging apps](#messaging-apps) | Telegram, Feishu / Lark, DingTalk, WeCom, Slack, Discord (only platforms you enable) | No |
| [Problem reports](#problem-reports) | GitHub, in your browser | Only when you click |
| [Other](#other) | Links you open, spell-check dictionaries, the sandbox doctor | See below |

Pi Bot's own servers are reached only over HTTPS or WSS. STUN is a small UDP query that carries no content.

## Pi Bot's own servers

### Update checks

- **Receiver:** `pibot.space` (`/updates/` for version information, `/downloads/` for the update itself).
- **What is sent:** an ordinary request for the latest version information. The User-Agent carries only the app version, the operating system and the CPU type, for example `PiBot/0.0.3 (darwin; arm64)`. The update library normally adds a persistent random ID; Pi Bot replaces it with a fixed all-zero value, so no request can be linked to one installation. From 0.1.3, the first automatic check of each day (UTC) also carries one fixed header, `x-pibot-daily: 1`, so the server can count how many installations ran that day; the app keeps only the date of that last check, in its data folder. The server counts checks per day by version and platform (and, separately, those first-of-the-day checks), and these counts are the only thing it keeps. This is not telemetry: nothing about what you do in Pi Bot is sent, no request carries an identifier, and no extra request is made. Like any web server it sees your IP address; it does not store it.
- **When:** about one minute after the app starts, then every four hours while it runs, and whenever you click **Check for updates**. An update is downloaded only when you click **Update**, and installed only when you restart or quit.
- **Default:** on, in the installed app.
- **To stop it:** there is no setting for automatic checks. They only ever read version information; if you want none at all, block `pibot.space` in your firewall and update by downloading new versions yourself.

**Android phone app (from 0.1.0).** The app sends a plain HTTPS GET to `https://pibot.space/updates/android.json` without account, device or installation identifiers. The server can see your IP address and does not store it; it counts these requests per day, which is how phone use is estimated. Automatic checks are on by default and run at app startup, at most once a day. You can also check on demand from **Devices**. Offline mode skips these checks. The app downloads the APK from `pibot.space` only when you choose to download and install the update.

**iPhone and iPad app.** It makes no update checks and does not contact `pibot.space`: the App Store handles updates.

### Role library

- **Receiver:** `roles.pibot.space`.
- **What is sent:** requests for the signed list of roles and group templates, and for the packs you install. No cookie, account or identifier is sent. Pi Bot checks the list's signature against keys built into the app, and each pack's size and SHA-256 against the list, before using anything.
- **When:** only when you click **Check role library** or **Refresh role library**, install or update a role or template from it, or open a link to a role version your saved copy of the list doesn't have yet. Opening the role picker doesn't connect.
- **Default:** no request until you do one of these.
- **To stop it:** don't use the role library; the built-in roles and templates work without it.

The relay (`relay.pibot.space`) and `auth.pibot.space` are described under [Phone and runners](#phone-and-runners) and [Gmail](#gmail).

## Models

### Model providers

- **Receiver:** the provider you set up in Settings › Models & API keys: OpenAI, Anthropic, Google, DeepSeek, OpenRouter, ModelGo (`api.modelgo.ai`), a cloud platform (Amazon Bedrock, Azure, Google Vertex AI, Cloudflare), a custom gateway, and so on. Each Bot can use a different one. ModelGo is off by default and only contacted if you configure it.
- **What is sent:** what the model needs to reply: the conversation, the Bot's persona and instructions, the memories it uses, file excerpts and web content it has read, tool results, and the images you attach. Your API key goes only to that provider. Requests name the app as "Pi Bot" (with the address pibot.space) for the provider's app attribution; no user identifier is added. For providers that support it, Pi Bot asks for longer prompt caching (up to 24 hours on some OpenAI models, 1 hour on Anthropic), which makes replies faster and cheaper; the provider's own terms govern that cache.
- **Auxiliary model:** Context compaction, handoffs, translation, persona drafts, and extracting information from web pages send the relevant content to the auxiliary model’s provider. By default this is the main model.
- **Memory maintenance:** Extracting memories from chats, sorting shared memories and Dream send relevant excerpts or memories to the configured auxiliary model. With no auxiliary model, maintenance uses the default text model. If that provider stays busy, Pi Bot may send the same content to another configured model provider. Dream’s local-only option limits cleanup to this machine.
- **When:** every time a Bot replies or uses a model. **Save & test** sends one short test request; **Fetch models** asks that provider (or your custom address) for its model list. Cloud platforms also contact their sign-in service, for example `oauth2.googleapis.com` for Google Vertex AI.
- **OpenRouter model list:** **Refresh model list** on the OpenRouter page downloads OpenRouter's public model list from `openrouter.ai`, without your key.
- **OpenRouter video generation:** When you have an OpenRouter API key saved and open the OpenRouter settings page, Pi Bot queries `openrouter.ai/api/v1/videos/models` with your key to list available video models and prices. When you confirm a video generation request on OpenRouter, the video prompt and any selected first-frame or reference image go to OpenRouter (`openrouter.ai`) and the chosen model's upstream provider, and the finished MP4 is downloaded from OpenRouter or its signed storage URL.
- **Default:** nothing is sent until you set up a model.
- **To run locally:** configure only local model providers. Ollama, LM Studio and vLLM can run on your computer, where Pi Bot talks to them at `127.0.0.1`. The welcome flow looks for Ollama at `127.0.0.1:11434`, which also stays on the machine.
- **Proxy:** if you enter a proxy in Settings › General › Network proxy, all provider traffic goes through it (except model servers on this computer). Pi Bot never picks up the system proxy by itself.

### Import memory distillation

Off by default. The preview names the model. For cloud models, it also shows estimated tokens and cost. If Ollama is available on this computer with cloud features disabled, distillation stays on this computer and is free. Otherwise, enabling **Distill memories** for this import allows Pi Bot to send redacted message text from the selected conversations to the named provider and model. Conversations marked sensitive or excluded are skipped. A one-time budget is the estimate plus 20%; when prices are unknown, the limit is in tokens. The import job and audit record the consent and model metadata without message text. Long-message attachments stay on the device. Distillation uses the message text shown in the imported chat.

### ChatGPT plan

- **Receiver:** Both options use `auth.openai.com` for sign-in and token refresh. **ChatGPT plan** model requests go to `api.openai.com`. **ChatGPT (Codex sign-in)** model requests go to `chatgpt.com`.
- **What is sent:** You sign in on OpenAI’s website. When you use a model, the conversation content it needs goes directly to OpenAI. Sign-in tokens are encrypted on this computer.
- **When:** When you choose to sign in, use a signed-in model, or the app refreshes the sign-in.
- **To stop it:** Open the relevant subscription under **Models & API keys** and choose **Disconnect**. You can disconnect each sign-in separately.

## What Bots do while working

### Web search

- **Receiver:** the search service chosen in Settings › Models & API keys › Web search:
  - **No API key (automatic)**, the default: DuckDuckGo (`html.duckduckgo.com`), falling back to Bing (`cn.bing.com` or `www.bing.com`) when DuckDuckGo can't be reached.
  - **DuckDuckGo** or **Bing** on their own.
  - **Brave Search API** (`api.search.brave.com`), **Tavily** (`api.tavily.com`) or **Keenable** (`api.keenable.ai`), with your API key.
  - **You.com**: `api.you.com` without a key (about 100 free requests per day), or `ydc-index.io` when you save an API key. An API key is optional.
  - **Self-hosted SearXNG**: only the address you enter.
- **What is sent:** the search terms the Bot writes, plus your key for Brave, Tavily, Keenable or You.com (when you have saved one). Pi Bot also sends the app name `Pi Bot` in the `X-Keenable-Title` header on Keenable requests, and a User-Agent of `youdotcom-integration/w01fb0ss-pibot` only on You.com requests, and nothing about you or your device. Keenable logs search requests (the query and the results, with the request's IP address and user agent) under its default data policy; adding a key does not turn that off. Only an Enterprise zero-data-retention agreement with Keenable changes it. See [Keenable's data and privacy page](https://docs.keenable.ai/data-privacy). See [You.com's privacy policy](https://you.com/privacy).
- **When:** when a Bot searches the web. The keyless services ask in the chat the first time.
- **To stop it:** set **Visit websites** to **Never** in Settings › Permissions (for all Bots or for one Bot). This also blocks web search.

### Websites Bots visit

- **Receiver:** the websites a Bot opens, in its own browser or by fetching a page.
- **What is sent:** ordinary web requests. The Bot's browser is separate from yours and has none of your browser's sign-ins; it signs in only where you sign in for it or with an account you saved, and the first automatic sign-in and first form submission on each site ask you. By default it can't open addresses on this computer or your private network.
- **Pi Bot's browser extension:** if you install it (Chrome, Edge or Firefox), a Bot can work in your own browser, with that browser's sign-ins. The extension talks to the desktop app only through the browser's local native messaging; it sends nothing to Pi Bot's servers. The browser store installs and updates it.
- **Images in chat:** images that a reply links from the web aren't loaded automatically. Each one is fetched only when you click it.
- **Default:** allowed.
- **To stop it:** set **Visit websites** to **Ask** or **Never** in Settings › Permissions.

### Commands Bots run

- **Receiver:** package registries (`registry.npmjs.org`, `pypi.org`, `files.pythonhosted.org`), the sites on your **Allowed websites** list, and servers you set up yourself: SSH hosts in the command environment, and Git remotes when you push or pull from the Changes panel.
- **What is sent:** whatever the command sends. On macOS and Linux commands run in a sandbox: commands that run without asking can reach only the package registries and your list; with **Commands run by bots can access the network** turned on, commands you approve can use the network more widely. Windows has no command sandbox. Verified read-only commands within your permissions can run without asking, and ordinary commands can run in YOLO topics after you consent. The sandbox network list does not limit the commands themselves.
- **Default:** on, within these limits.
- **To limit it:** On macOS and Linux, turn off **Commands run by bots can access the network** to narrow what commands can reach from the sandbox. On Windows, you can withdraw YOLO command consent or restrict **Run commands**. See [Approvals and permissions](../../guide/en/05-approvals-and-permissions.md#command-isolation-sandbox).

## Apps, MCP and skills

### MCP servers and connected apps

- **Receiver:** the service you connect.
  - **MCP by URL:** that address, and its sign-in page if it uses one.
  - **MCP started with `npx` or `uvx`:** the first start downloads the package from `registry.npmjs.org` or from PyPI. The server then runs in the sandbox and can reach only the domains it declares.
  - **Notion:** Notion's hosted MCP server (`mcp.notion.com`); you sign in with Notion in your browser. Read only.
  - **Local calendar, local contacts, Obsidian:** read on this computer, with no network.
- **What is sent:** what each call to that service needs. Writes and outgoing sends are confirmed each time.
- **When / default:** only after you add a connection and give it to a Bot. **Bring over from other AI tools** only reads settings on this computer.
- **To stop it:** remove the connection, or take it away from the Bot.

### Douyin (official CLI)

- **Receiver:**
  - **Program download:** on first use (or after disconnect), Pi Bot downloads the pinned release (`1.0.12`) over HTTPS from `lf-aihub.douyinpic.com` only, verifies its built-in byte length and SHA-256 digest, and stores it read-only inside Pi Bot’s own plugin data folder.
  - **Sign-in and reads:** `open.douyin.com` (Open Platform API requests and version checks) and `api.amemv.com` (QR sign-in, polling and token refresh). Traffic goes directly between your computer and Douyin and never passes through Pi Bot’s servers.
  - **Telemetry and metrics note:** Pi Bot launches the official CLI with `DOUYIN_OPEN_CLI_TELEMETRY=0` and `METRICS_LOG_LEVEL=none` to disable event reporting (`mcs.zijieapi.com`); however, Douyin’s closed-source binary may still attempt to contact its metrics endpoint (`bytetsd-router.byted.org`).
- **What is sent:** during sign-in and refresh, the CLI’s built-in device component sends device information to ByteDance; after sign-in, only read requests for your videos, video text and favourites are sent. Sign-in credentials stay in your system Keychain (or Windows DPAPI encrypted storage) where Pi Bot cannot read them. Sign-in QR codes appear only in the desktop connection details and never enter chat, logs, audit, mobile or messaging apps.
- **Proxy:** if you configure a proxy in Settings › General › Network proxy, both the release download and CLI requests use it.
- **When / default:** off by default. No network requests occur until you click Connect on Douyin in Connections after reviewing its notice, download the pinned binary, and scan the QR code in connection details. Because the official program cannot sign in inside the sandbox, it runs outside the sandbox as you (pinned version, verified before every run, and audited).
- **To stop it:** click **Sign out** or **Delete program** in Douyin's connection details, or ask a Bot to disconnect Douyin: Pi Bot signs out when possible and deletes the downloaded program and plugin state folder.

### Gmail

The Gmail plugin is not in current releases yet; this is how it will connect once it ships, and none of it happens today.

The Gmail plugin has two sign-in methods:

- **Google authorization:** you sign in to Google in your system browser. Google requires a client secret that a desktop app can't keep, so the token exchange goes through Pi Bot's sign-in service `auth.pibot.space`:
  - On connecting, Pi Bot sends `auth.pibot.space` the sign-in parameters: the requested permissions, a one-time PKCE code and the local return address (`127.0.0.1`). Your refresh token comes back encrypted with a key only your computer holds.
  - Each time the plugin uses Gmail, it sends `auth.pibot.space` your refresh token and the client ID to get a short-lived access token. The access token is never saved.
  - Mail itself goes directly between your computer and Google (`gmail.googleapis.com`); `auth.pibot.space` never sees mail content.
- **App password:** Pi Bot talks to `imap.gmail.com` and `smtp.gmail.com` directly, with no Pi Bot server involved.
- **Default:** off until you connect Gmail.
- **To stop it:** disconnect Gmail in the plugin: the token is revoked directly with Google (`oauth2.googleapis.com`) and deleted. Or use the app password method.

### Skills

- **Import from link:** downloads the package from the link you paste: `github.com`, `codeload.github.com` and `api.github.com` for GitHub repositories, or the host of a `.zip` link. Checking a skill for updates from its source contacts the same place.
- **Prepare runtime** (for skills with Python or Node scripts): with your consent, Pi Bot downloads a fixed version of uv from GitHub (`github.com` and GitHub's file hosts), checks its SHA-256, and uses it to download Python (also from GitHub) and the skill's packages from PyPI (`pypi.org`, `files.pythonhosted.org`). Node packages come from `registry.npmjs.org`.
- **What is sent:** ordinary download requests; nothing about you or your files.
- **When / default:** only when you import, check for updates or prepare a runtime.

### External agents

- **Codex and Claude Agent:** when you click **Download and create**, Pi Bot downloads their ACP adapter from `registry.npmjs.org` at fixed versions, checking every file's SHA-256.
- **Running:** once an external agent (Codex, Claude Agent, Cursor, OpenCode, Antigravity) joins as a Bot, it uses its own account and talks to its own vendor, for example `api.openai.com` and `chatgpt.com` for Codex, `api.anthropic.com` and `claude.ai` for Claude, `cursor.com` for Cursor, `opencode.ai` plus the provider you set in OpenCode, and `daily-cloudcode-pa.googleapis.com` and `aicode.googleapis.com` plus Google sign-in (`www.googleapis.com`, `oauth2.googleapis.com`) for Antigravity. On macOS and Linux Pi Bot limits each agent to its vendor's domains. What it sends follows that vendor's terms.
- **Default:** off until you add one.

## Phone and runners

### Relay

- **Receiver:** the official relay `relay.pibot.space` (on Cloudflare), or your own relay if you set one up (see [Self-hosting the relay](../../guide/en/15-self-hosting-relay.md)).
- **What is sent:** end-to-end encrypted data between your computer, paired phones and runners; the relay can't read it and stores no chats. It sees IP addresses, connection times, frame sizes and which devices are online. The official relay counts accepted connections per day by device kind (computer, phone, runner), with no room ID, device or IP address.
- **When:** while **Allow paired devices to connect** is on (Settings › Devices), and during pairing. A runner connects to the relay it was paired with.
- **Default:** off.
- **To stop it:** turn off **Allow paired devices to connect**, or choose a self-hosted relay under **Advanced**.

### Direct connection (STUN)

- **Receiver:** the service chosen under **Public address lookup (STUN)**. With **Auto** (the default for new installs), the computer asks both Cloudflare's (`stun:stun.cloudflare.com:3478`) and Bilibili's (`stun:stun.chat.bilibili.com:3478`) public STUN once on each network, compares which answered faster, and from then on the computer, phone and runners use only the faster one (compared again every 6 hours on the same network). With **Cloudflare** (the earlier default, kept after upgrading), **Bilibili** or a **Custom** address, only that one is asked. **Test speed** sends one query from the computer to each service.
- **What is sent:** a small STUN query from your computer and from the phone or runner, so each learns its public IP address and port and they can try connecting directly. STUN sees only that public address; it never carries chats, files or other data.
- **On your local network:** devices find each other with mDNS (**Local network discovery**) and connect directly; that traffic never leaves your network. A runner started with `--listen` can also be reached at that address.
- **When:** while remote access is on and devices connect.
- **Default:** **Direct connection** is **Across networks (automatic)**; the text you accept before pairing a phone mentions it.
- **To stop it:** set **Direct connection** to **Same network only** (Settings › Devices › Advanced); devices then connect directly only on the same network, use the relay otherwise, and contact no STUN service. You can also pick a single service or enter your own STUN address. **Local network discovery** can be turned off there too.

### Phone notifications

- **Receiver:** Expo's push service (`exp.host`), and the service that delivers the notification: Google Firebase Cloud Messaging on Android, Apple Push Notification service (APNs) on iPhone and iPad.
- **What is sent:** the phone gets a push token from Expo (to issue it, Expo receives the push token the system gave this phone and a random installation ID, with no account or personal details). When a Bot needs approval or a task finishes or fails, your computer asks the relay to send a push through Expo. It contains only a fixed sentence ("Approval requested", "Task completed", "Task failed") and an encrypted reference that only your phone can read: no chat, approval content or Bot output. To wake the phone app when the computer needs one of the phone's capabilities, a push with no visible text is sent the same way (Android only).
- **Default:** only if you allow notifications on the phone.
- **To stop it:** turn off notifications for Pi Bot in the phone's settings, or unpair the phone.

### Phone offline replies

- **Receiver:** the model provider of each Bot you allow, called directly from the phone.
- **What is sent:** the same kind of content as on the computer: the conversation, the Bot's persona and the memories you selected. The keys sync to the phone only after you turn this on. The phone's privacy ledger lists each request (provider, model, number of messages, never the content).
- **When:** only while the computer is offline.
- **Default:** off; turn it on per phone in Settings › Remote access › Phones & computers › that phone › **When this computer is offline**.
- **To stop it:** turn it off there, revoke the phone or unpair; the keys on the phone are deleted.

### Messaging apps

- **Receiver:** only the official servers of the platforms you explicitly connect in Settings › Remote access › Messaging apps (outbound connections directly from your computer; traffic never passes through Pi Bot's relay or any Pi Bot server):
  - **Telegram:** `api.telegram.org` (long polling and Bot API).
  - **Feishu / Lark:** Feishu Open Platform (`open.feishu.cn`) or Lark (`open.larksuite.com`) persistent connection and OpenAPI.
  - **DingTalk:** DingTalk Open Platform (`api.dingtalk.com`) Stream mode and OpenAPI.
  - **WeCom:** WeCom Smart Bot persistent connection and API (`qyapi.weixin.qq.com`).
  - **Slack:** Slack Socket Mode and Web API (`slack.com`, `wss-primary.slack.com`).
  - **Discord:** Discord Gateway and REST API (`discord.com`, `gateway.discord.gg`).
- **What is sent:** messages (including images and files) you and authorized people send to Pi in that app, Bot replies, approval cards, and notifications you turn on. Images and files you send to a Bot are downloaded to Pi Bot's data folder on this computer. Notifications about conversations started on your computer or phone send only a short line (such as "Mia: reply finished") by default; summaries are sent only if you enable **Include a short summary**. Bot tokens and secrets stay in your system keychain and never enter logs or model prompts. Message text and attachment contents are not stored in channel routing tables or audit logs (audit records only platform, conversation, Bot, text length, attachment count and total size, pairing, access changes and approval outcomes).
- **Proxy:** if you configure a proxy in Settings › General › Network proxy, messaging app connections use it.
- **When:** only after you review the disclosure, paste credentials, and enable that platform while this computer is running. Pi does not reply while your computer sleeps or is off.
- **Default:** all off.
- **To stop it:** toggle the platform off in Settings › Remote access › Messaging apps to disconnect immediately, or click **Remove** to delete its saved credentials, paired people and group mappings (your Pi Bot chat history stays).

## Problem reports

- **Open on GitHub** (your avatar › **Report a problem**) opens a prefilled issue on Pi Bot's GitHub repository in your browser. The address carries only the title and description you wrote, the app version and the operating system. Nothing is sent until you post it on GitHub yourself.
- **Export logs** saves redacted logs to a file on your computer. They contain no chat text, file contents or keys; you decide whether to send them to anyone.

## Other

- **Links you open:** buttons such as the website, **Open download**, browser extension store pages, provider sign-up pages or **Manage usage** for a ChatGPT plan open in your default browser, and only when you click them.
- **Spell-check dictionaries:** on Windows and Linux, the spell checker built into the app's text fields (part of Electron) may download a dictionary for your language from Google's servers. Only the dictionary file is requested. On macOS the system spell checker is used.
- **Sandbox doctor:** running the app with `--sandbox-doctor` (see [Approvals and permissions](../../guide/en/05-approvals-and-permissions.md#sandbox-doctor)) sends test requests to `example.com` and `example.org`, with no chat, file content or keys.

## Using Pi Bot fully offline

Choose a local model, set **Visit websites** to **Never** and turn off **Commands run by bots can access the network**; conversations and files then stay on this computer. Desktop update checks and anything you start yourself (role library, skill imports, plugins) still connect as described above. See [Privacy and security](../../guide/en/13-privacy-and-security.md#fully-offline-use).
