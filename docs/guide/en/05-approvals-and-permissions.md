# 5 · Approvals and permissions

Every tool a Bot calls goes through a permission check: allowed actions run, actions that need asking show an approval card, and disallowed actions are refused. Every approval, command run and outgoing send is written to the activity records.

On this page:

- [Permission settings](#permission-settings)
- [Approval cards](#approval-cards)
- [Remembered permissions](#remembered-permissions)
- [Auto-approve mode](#auto-approve-mode)
- [Command isolation (sandbox)](#command-isolation-sandbox)
- [Computer use](#computer-use)
- [Activity records](#activity-records)
- [Sandbox doctor](#sandbox-doctor)
- [Example: approve a command once for this project](#example-approve-a-command-once-for-this-project)

## Permission settings

Open Settings › Permissions. These are the default permissions for every Bot; each Bot can change them on the Permissions tab of its profile (see [2 · Bots and roles](02-bots-and-roles.md#permissions)).

![Permissions (top)](../images/en/settings-permissions-1.png)

Each item has three levels: **Never**, **Ask**, **Always** (some have only the first two).

| Group | Item | Default behaviour |
|---|---|---|
| Local operations | Run commands | Approval follows the permission level. For Windows rules, see Command isolation below |
| | Read files | Files outside the work location ask first |
| | List folders | See what is in a folder, find files, search file contents |
| | Write files | Writes outside the work location are confirmed each time |
| Network | Visit websites | Visiting and reading public pages are allowed by default. Choose Ask for prompts. The first automatic sign-in or form submission on each site still asks |
| | Commands run by bots can access the network | When off, commands can only reach the Allowed websites list |
| Use computer | Use computer | Each task asks with an approval card first |
| Connections and sending | Use plugins | Read-only tools follow this level; writes go through a draft |
| | Send externally | Sending as you is confirmed every time |
| | Read other AI tool settings | Approved each time; contents are redacted first |
| | Read messages | Its own topics and permitted group history |

![Permissions (middle)](../images/en/settings-permissions-2.png)

![Permissions (bottom)](../images/en/settings-permissions-3.png)

The same page also has:

- **Command environment**: Command search paths (Pi Bot reads your computer's PATH at every start: the terminal shell on macOS and Linux, the system environment variables on Windows; add folders only for programs installed somewhere else), Local Docker (high privilege, off by default; OrbStack or Docker Desktop), SSH hosts (your `~/.ssh/config` is never changed).
- **Saved accounts**: the Bot browser signs in to websites with these; neither Bots nor models see the passwords.
- **Advanced**: Strict sandbox, and commands that always run outside the sandbox.

## Approval cards

When your consent is needed, an approval card appears in the chat and the sidebar **Inbox** shows a count.

![Command approval card](../images/en/approval-command.png)

The card first says in one line why it asks, then spells out what will happen: the exact command, working directory, program and notices (for example "Runs in the background"). External agents' tools are named in plain words too. When auto-approve mode is on and a card still appears, it says why this action can't be approved automatically. Expand **Why am I asked?** to see which rule required approval:

![Why am I asked?](../images/en/approval-why.png)

Buttons:

- **Deny**: don't do it; the Bot finds another way or tells you it can't.
- **Allow this time**: allow just this once.
- **Allow for this round** (for commands): don't ask again about this kind of action until this round ends. Risky, paid and sent-as-you steps still ask. Nothing is remembered.
- **Always allow**: don't ask again for this kind of action (the scope is shown on the card).
- **Allow this website in this conversation** (for websites): valid only in this conversation, until restart.

![Website approval card](../images/en/approval-web.png)

**Scripts are judged by their content**: when a Bot wants to run a script (for example `python tidy.py`), Pi Bot reads the script first. A script that only reads and does nothing risky runs without a card; a risky one asks, and the card says "A script checked by its content (asks again if it changes)". If the script changes after the check, the command isn't run.

If a card in a chat isn't answered within 10 minutes, the task pauses and waits for you (shortly before that, a paired phone gets one reminder). Approvals from routines go to the Inbox and are denied automatically after 24 hours. A message you send while an approval is pending is sent as a new request once the approval is handled.

## Remembered permissions

Permissions granted with **Always allow** are stored on that Bot; review and revoke them on the Permissions tab of its profile. Routines also have **Preauthorizations for this routine**, which apply only to that routine (see [7 · Routines and to-dos](07-routines-and-todos.md#preauthorizations-and-how-it-runs)).

![Open the Bot’s Permissions tab before managing saved approvals](../images/en/bot-permissions.png)

## Auto-approve mode

Turn on **Auto-approve mode** from "…" at the top right of a chat. Actions that can be approved automatically then run without asking in this conversation. While it is on, the header shows **Auto-approve · not asking**; click it to turn it off.

![Turn on auto-approve mode](../images/en/yolo.png)

- It only affects this conversation: a new topic starts with it off, and other conversations and routines are not affected.
- **Allowed without asking**: running commands (including configured Docker), reading and writing files, visiting sites and submitting forms, first-use search prompts, operating the computer, sending things out, logging in with a single saved account.
- **Still asks or refuses**: paid image and video generation, security setting changes proposed by Pi, permissions set to Never, privilege escalation (such as sudo), dangerous operations, writes outside working folders, apps that can't be operated, unauthorized local network and loopback addresses, protected skill and data folders, read-only reference folders.
- Actions allowed by auto-approve appear in the activity records. Turning it off restores the usual permission rules. On macOS and Linux, commands still run in the sandbox.
- When Pi hands out work, **Auto-approve this task** (ticked by default) does the same in the receiving Bot's task topic; see [2 · Bots and roles](02-bots-and-roles.md#let-pi-manage-bots-and-assign-work).

## Command isolation (sandbox)

On platforms with command isolation, Bots’ commands run in the sandbox by default. They can write only to working folders, and network access is limited by the Allowed websites list.

- **macOS**: uses the system's built-in sandbox; nothing to install.
- **Linux**: needs `bubblewrap` and `socat` (see [1 · Install](01-getting-started.md#linux)).
- **Windows**: Commands run directly as your Windows user without a command sandbox. Pi Bot can run commands without asking when it can verify they are read-only and within your file permissions. Examples in the work location include listing files with `dir` or `Get-ChildItem`, reading a file with `type`, and searching files with `Select-String`. Other ordinary commands normally ask.

The first time you turn on auto-approve mode for a topic on Windows, Pi Bot explains that there is no command sandbox and asks for your consent. After that, topics with auto-approve mode on can run read-only commands with variables or pipes and deletes inside the Bot's own folder directly; other deletes, writes, dangerous commands, network shares and protected locations still require confirmation or can be blocked. To withdraw consent, go to **Settings › Permissions** and choose **Withdraw** next to **Auto-approve runs commands directly on Windows**. Ordinary commands then ask again. Use the usual stop button for a command that is already running.

When the sandbox blocks a command, the Bot explains why and can ask you to confirm running it once outside the sandbox (shown as a dangerous-action card that always requires explicit confirmation). If you never want that offer, turn on **Strict sandbox** in Settings › Permissions › Advanced.

![Confirmation card for running a command outside the sandbox](../images/en/approval-outside-sandbox.png)

## Computer use

Bots can operate apps on your computer the way a person does (press buttons, fill in fields, take screenshots). Each task asks with an approval card first, where you tick the apps it may use and how long the grant lasts; choosing **Always allow** for an app sticks for later runs. **Ask me before taking over the foreground** is ticked by default: when a step needs the foreground, moves your mouse, or needs to pull forward a minimized or Stage Manager window, the Bot asks first and you choose **Allow** or **Skip this step**. If the window is on another desktop or behind a full-screen app, the Bot tells you to switch to it.

While a Bot operates your computer, **Pause** and **Stop** buttons sit in the **Live Island** at the top of the screen (even if you turned the Live Island off in General settings), and you can press **`Esc`** to stop at any time. The settings are in Settings › Computer use:

![Computer use](../images/en/settings-computer-use-1.png)

- **In use now**: which Bot is operating the computer, with a way to stop it.
- **System permissions** (macOS): Accessibility, Screen Recording, Automation. Windows needs no extra permission, but windows running as administrator can't be controlled. Linux needs none on X11; on Wayland screenshots are confirmed once per session and position clicks are limited.
- **Stop anytime**: a **Global shortcut** (⌃⌥⌘. on macOS) stops all computer work by every Bot and revokes the current permission.
- **Apps Bots can't use**: password managers, terminals and system security apps are **Always blocked**; chat and mail apps are in **Added by you** by default and can be removed; **Add app** adds more.
- **Step screenshots**: keep for 3, 7 or 30 days; they're deleted automatically when they expire.

![Apps Bots can't use](../images/en/settings-computer-use-2.png)

## Activity records

**Log** in the sidebar opens the activity records: every approval, run and outgoing action is written here in plain language (including where each run started and which device ran it), only on this computer, and records remain after a Bot is deleted. Filter by Bot, time and type, and toggle **Show internal events** when troubleshooting.

![Activity records](../images/en/activity-log.png)

Audit records are kept for 90 days. To send logs to the developers, use your avatar › Report a problem › Export logs (no chat content or keys).

## Sandbox doctor

For blocked commands, certificate errors or network failures, run the installed app from a terminal. This opens no window, starts no brain database writer, and does not change permissions, logins or settings. Your running Pi Bot can stay open.

macOS (invoke the executable directly to see output):

```sh
"/Applications/Pi Bot.app/Contents/MacOS/Pi Bot" --sandbox-doctor
```

Windows (PowerShell; adjust the installation path; the pipeline waits for the report):

```powershell
& "$env:LOCALAPPDATA\Programs\Pi Bot\Pi Bot.exe" --sandbox-doctor | Out-String
```

Linux (`pi-bot` after installing the `.deb`; otherwise from the extracted app directory, or substitute your downloaded AppImage filename):

```sh
./pi-bot --sandbox-doctor
# Or
./Pi-Bot.AppImage --sandbox-doctor
```

The report lists pass, fail or skip, duration, denial rules and fixed error features. It checks command isolation, HTTPS certificates, macOS system proxy lookup, scratch workspace writes, protected names and domain denials. Names are resolved by the sandbox proxy; the HTTPS check covers that resolution and connection path, with no separate direct DNS check. It uses its own temporary folder and a fixed network profile allowing only `example.com`, with an attempt to reach `example.org` to verify blocking. It does not read your network settings or establish whether a particular Bot's permissions are correct. These public test sites receive diagnostic requests, with no chat, file content or keys; no tools are installed. Windows has no command isolation: containment checks are skipped, and other passing checks do not prove isolation.

The report contains fixed codes and features, without raw commands, PATH, accounts, chat or file content, and can be copied to developers. Network, proxy or test-site outages can also cause failures. Temporary files are deleted after confirmed cleanup; if process cleanup cannot be confirmed, the command fails and retains its temporary folder instead of deleting files still in use. Exit code `0` means no failed items; `1` means a failed or incomplete check. Interrupting stops and cleans up this check.

## Example: approve a command once for this project

![Review the project folder and command before allowing this run](../images/en/approval-command.png)

1. Verify the test project in the conversation's working-folder selector. Add reference-only directories as read-only.
2. Set Run commands to Ask under Settings → Permissions. Check the Bot's Permissions tab for a saved approval that could apply.
3. State the task and scope. For example: “List changes in the current Git working tree. Tell me what command you plan to run first. Leave the files alone.”
4. If an approval card appears, expand Why am I asked? Check the exact command, working directory, and program. Choose Allow this time for one run. Decline if the scope is wider than expected, then tell the Bot what is acceptable.
5. Open Activity records and filter by Bot and action type to find the decision. For file changes, open Changes to inspect the actual diff.

### When an approval card does not appear

- **The action completed immediately.** Check its recorded decision, saved approvals for the Bot, and auto-approve mode for the conversation. To return to interactive approval, revoke the relevant approval and check the conversation mode.
- **The Bot is waiting.** Look for a card in the chat, or open Todos for approvals generated by a routine. Check that the request still belongs to the task before deciding.
- **The action was denied immediately.** Review whether a permission or a system limitation applied. Group permissions can narrow a member's permissions, and remote approval depends on the request. Then request an action within the allowed scope.
