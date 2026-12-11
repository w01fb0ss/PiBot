# 12 · Updates and data

On this page:

- [Check for and install updates](#check-for-and-install-updates)
- [Where your data is stored](#where-your-data-is-stored)
- [Clear caches and old records](#clear-caches-and-old-records)
- [Report a problem and export logs](#report-a-problem-and-export-logs)
- [About Pi Bot](#about-pi-bot)

## Check for and install updates

After it starts and every few hours while running, Pi Bot asks pibot.space for the latest version. Only version information is read; the request carries just the app version and platform, with no identifier or usage data. The first automatic check of each day adds one fixed marker so the server can count how many installs are in use per day; no IP is kept (see the [outbound connections list](../../privacy/en/outbound-connections.md#update-checks)). Downloading and installing always wait for you.

To check yourself: your avatar › **Check for updates**.

![Check for updates dialog with Retry when offline](../images/en/check-updates.png)

When a new version is available:

1. The dialog shows the new version and what it changes.
2. Click **Update** to download. Updates download only what changed; you can **Cancel download**.
3. When the download finishes, choose **Restart now** (closes Pi Bot and the background service, installs, and reopens) or **Later** (installs automatically the next time you quit Pi Bot).

Per platform:

| System | In-app updates |
|---|---|
| macOS | Pi Bot must be in the Applications folder; otherwise download the new version from the website |
| Windows | Supported; installs in place, with a small "Updating Pi Bot…" window on screen until the new version opens |
| Linux | Only the AppImage updates in-app; download other formats from the website |

If an update fails, retry, or click **Open download** to get the installer from the website and install over the current version; your data is kept.

**Going back one version**: your data is migrated automatically when you upgrade. From 0.1.3 on, each version keeps a data format the previous version can still open, so if a new version gives you trouble you can download the previous one from [GitHub Releases](https://github.com/w01fb0ss/PiBot/releases) and install it over the top. You can go back one version only; 0.1.3 cannot go back to 0.1.2, and 0.2.1 cannot go back to 0.2.0.

## Where your data is stored

Chats, settings, Bots, memory and audit records are stored in the local data folder:

| System | Location |
|---|---|
| macOS | `~/Library/Application Support/Pi Bot` |
| Windows | `%APPDATA%\Pi Bot` |
| Linux | `~/.local/share/pi-bot` (or under `XDG_DATA_HOME` if set) |

API keys and sign-in tokens are encrypted with the system secret store and don't appear in plain text in the data folder. Uninstalling Pi Bot doesn't delete the data folder; to remove everything, quit Pi Bot and delete that folder yourself.

To bring in settings from other AI tools, use **Bring over from other AI tools** on the Connections page. To bring in chats, use **Import from another AI** in the avatar menu. These actions read the source settings or conversations without changing them. If you choose to import project notes too, Pi Bot shows the proposed change to the destination folder before writing it.

## Clear caches and old records

Settings › General › Data & storage:

![General settings](../images/en/settings-general-2.png)

- **Clear interface cache**: removes locally saved sidebar and recent message previews, and pauses saving until next launch.
- **Clean up old run records**: removes run events, result files, session files and execution records older than the chosen number of days. Chats stay; audit records still follow the 90-day policy.

Each Bot's command log retention (days and size cap) is set in its profile panel (see [2 · Bots and roles](02-bots-and-roles.md#profile)).

## Report a problem and export logs

Pi Bot never reports anything automatically. When something goes wrong: your avatar › **Report a problem**.

![Report a problem](../images/en/report-problem.png)

1. Describe what went wrong (what you did, what you expected, what happened) and add a title.
2. Choose one:
   - **Open on GitHub**: opens a prefilled issue draft in your browser (title, description, version and OS). You decide on GitHub whether to post it.
   - **Copy feedback**: copies it to the clipboard to paste wherever you like.
   - **Export logs**: saves the logs to a file. Exported logs are redacted and contain no chat text, file contents or keys.

Check the description for keys and private details before posting.

## About Pi Bot

Your avatar › **About Pi Bot** shows the version, the pi engine version, and the searchable list of third-party dependencies and licenses.

![About Pi Bot](../images/en/about.png)

Settings › General also has language, appearance, startup at sign-in, the tray icon, the network proxy and the background command time limit. Under Language & appearance, **Language packs** › **Manage language packs** adds interface languages besides 中文 and English (see [8 · Connections](08-connections.md#language-packs)):

![General settings](../images/en/settings-general-1.png)
