# 8 · Connections: apps, MCP, skills and knowledge

The **Connections** page (bottom left) manages the outside capabilities your Bots can use, all installed on this computer:

- **Apps**: the local calendar, local contacts, interface language packs and so on.
- **MCP**: MCP servers (Model Context Protocol) that add tools.
- **Skills**: written step-by-step methods a Bot follows when they fit the task.
- **Knowledge**: an Obsidian vault or Notion, read only by default.

On this page:

- [Apps](#apps)
- [Language packs](#language-packs)
- [The Add menu](#the-add-menu)
- [MCP](#mcp)
- [Skills](#skills)
- [Write a skill](#write-a-skill)
- [Import skills and plugin packages](#import-skills-and-plugin-packages)
- [Knowledge](#knowledge)
- [Access tokens](#access-tokens)
- [Mail](#mail)

## Apps

![Connections · Apps](../images/en/connections-apps.png)

Click **Connect** on **Local calendar** (read and create events) or **Local contacts** (find contacts). The data stays on this computer. Once connected, Bots reading or writing events and contacts still go through your permissions, and the local calendar can trigger routines.

**Douyin (read-only)**: built-in connection backed by Douyin's official read-only program; scan a QR code to let Bots read your own videos, captions and favorites. It asks for confirmation before running and removes the program when you disconnect. If a connection has no authentication configured yet, Pi Bot says so clearly instead of prompting sign-in repeatedly.

### Language packs

Besides 中文 and English, Pi Bot can show its interface in other languages through **Language packs**, a built-in app under Connections › Apps (marked **Built in**). You can also reach it from Settings › General › Language & appearance › **Language packs** › **Manage language packs**.

A language pack is a translation file that only changes the text you see. To add a language:

1. Open **Language packs** and choose **Export English text**. Pi Bot saves a JSON file with all the interface text, including the phone app's.
2. Translate the text in that file (a Bot can do it for you) and set its `locale` to the language's code, for example `ja` for Japanese (not `zh` or `en`).
3. Choose **Import language pack** and pick the translated file (up to 4 MB). Before importing, Pi Bot shows how much of the interface it translates, and how many lines it will ignore; choose **Import**.
4. Under **Imported languages**, choose **Use** to switch to it; the one in use is marked **In use**. **Remove** deletes a pack; if it was in use, the interface goes back to following the system language.

Imported languages also appear in the language choices of Settings › General and your avatar menu. A paired phone shows the same language and keeps it while the computer is away.

For safety, wording about approvals, permissions and keys is never replaced: it stays in English, so a bad translation can't make a risky step look harmless. Lines that try to change that wording have no effect, and anything not translated yet, or that doesn't match the original, stays in English.

**Ask Pi instead**: you can tell Pi "switch the interface to Japanese", "import this language pack" (with the file), "remove the Japanese pack" or "make a Korean language pack". Switching between languages that are already imported happens right away. Importing, removing and making a pack each show a card you confirm yourself. To make a pack, Pi translates the English text in batches with the current model; the card shows how many lines, the model, and the estimated tokens and time first, and Pi asks again before importing the finished pack. If you ask for a language that isn't imported yet, Pi says so: import its pack first, or have Pi make one.

> Screenshot to be added: the Language packs panel with an imported language.

## The Add menu

Click **Add** at the top right:

![Add menu](../images/en/connections-add.png)

- **Bring over from other AI tools**: Pi Bot looks at the MCP servers, skills and plugins set up in Claude Code, Codex, Cursor, pi and OpenCode on this computer. It reads only names and settings, never changes their files and uploads nothing.
- **Add MCP**: paste a command or URL.
- **Import a plugin package from a folder**: choose a folder or zip.
- **Import from link**: paste a GitHub repository or zip link.
- **Write a skill**: write the steps and choose who uses it.
- **Notion**, **Obsidian vault**: add a knowledge source.

## MCP

![Connections · MCP](../images/en/connections-mcp.png)

With no MCP servers yet, the page offers **See what's there** (bring over from other AI tools) or **Add one yourself**.

Before anything is brought over or added, you get a preview and nothing is imported until you confirm; the source tool's files stay read-only. If keys are needed, you're asked to fill them in. Imported items aren't given to any Bot yet: back in the list, click **Give to a Bot** to choose which Bots may use them.

If an MCP server's start command matches a high-risk rule, it's flagged as a dangerous command; check the source and command before deciding. Importing doesn't authorize running it: Bots using it still go through permission and isolation checks.

On macOS and Linux, a local MCP running in the sandbox can reach the public websites declared by the connection. When a tool needs a new website, the chat shows a card with the hostname. **Allow, don't ask again** saves the website for this connection and lets the waiting request continue. A denial or timed-out approval suppresses further prompts for that website until Pi Bot quits, you choose **Undo denial**, or you allow the website in the connection's settings. If nobody is available, the blocked website also appears in settings so you can allow it for future calls. Each connection can show one card at a time, up to two for a tool call and four in any rolling minute.

Use **Advanced › Manually edit allowed websites** to change the extra websites you have allowed. Use hostnames. A bare hostname covers ports 80 and 443, and other ports are authorized individually, such as `api.your-service.com:8443`. The sandbox blocks IP literals, local and private destinations, and cloud metadata. auto-approve mode cannot add a new website to the list. Windows local MCPs and MCPs explicitly moved outside the sandbox have no sandbox website list. A remote MCP uses its configured server address, shown under **Declared by the connection**.

## Skills

![Connections · Skills](../images/en/connections-skills.png)

The list shows each skill's description and where it came from (Built in, From a group template, Added by you). Click a skill for details:

![Skill details](../images/en/skill-detail.png)

- **Edit**: change the skill. Built-in skills can only be viewed and assigned; skills you wrote, imported, brought over from other AI tools or got with a group template can be edited.
- **Source and version**.
- **Runtime and CLI programs**: some skills include scripts or need npm / PyPI programs (such as `lark-cli`). After you confirm, Pi Bot installs those programs and builds a separate runtime inside Pi Bot's own folder (for Python, a `uv` managed by Pi Bot is downloaded on demand and checksum-verified) without touching your system environment. Later you can **Prepare again** or **Remove environment**.
- **Compatibility**: **Check compatibility** to see whether the skill works properly in Pi Bot.
- **Who can use it**: click a Bot's avatar to give it the skill (a copy goes into that Bot's skills); taking it away only turns that copy off. Turn on the **All Bots** switch to give it to every existing Bot at once; turning it off takes it away from all of them.

## Write a skill

1. **Add** › **Write a skill**.
2. In `SKILL.md`, put `name` (the skill name) and `description` (when to use it; the Bot decides from this) between the two `---` lines, and the steps below. Values that change each time are written as `{parameter}`; defaults go in `pibot-params` under `metadata`.
3. Optionally add scripts or material with **New file**, **Upload file** or **Upload folder**.
4. Choose Bots under **Who can use it** (you can leave it empty and give it to Bots later from the skill details).
5. Click **Save**.

![Write a skill](../images/en/skill-write.png)

Example:

```markdown
---
name: pre-launch-check
description: Use when the user says "ready to launch" or "pre-launch check" for a web page
---

# Pre-launch check

## Steps
1. Check that {page} has a title, description and favicon.
2. View it at 360px and 1280px wide and note anything misaligned.
3. Check that every link, phone number and email is clickable.
4. Write the results as a checklist, failed items first.

## Notes
- Only check and report; don't change files until the user confirms.
```

Then say "do a pre-launch check" in a chat and the Bot follows the skill. Each Bot's skills can be switched on and off on the Skills tab of its profile.

## Import skills and plugin packages

When bringing over many skills at once from Claude Code or Codex, Pi Bot starts with one summary page where you can pick a target project, and linked skills keep working. **Import a plugin package from a folder** and **Import from link** bring in ready-made skill packages (compatible with the Claude Code plugin format), including large skills with scripts and dependencies. You preview before importing; a package containing links or files that can't be imported for safety reasons is refused with the reason. A skill package can be up to 2 GB uncompressed with up to 50,000 files, and no single file larger than 1 GB; if it goes over, the message says which limit. When importing from a link whose size isn't known in advance, the download stops once it passes a limit.

![Import from a folder or link using the Add menu in Connections](../images/en/connections-add.png)

## Knowledge

![Connections · Knowledge](../images/en/connections-knowledge.png)

- **Add an Obsidian folder**: pick a vault folder; it's read on this computer only. If Obsidian is installed, the page lists the vaults it found (only the folder paths are read, not the notes) and you click **Add**.
- **Connect Notion**: sign in with Notion.

Bots can search and read assigned libraries. To let them create, edit, or delete notes, turn on **Bots can edit this library** in that library’s drawer. Deletions always ask you first and move the note to Trash.

## Access tokens

**Access tokens** at the top right manages the tokens connections use (for example ones brought over from other tools).

1. Open Connections, then choose **Access tokens** at the top right. The dialog lists tokens used by connections and tokens you added yourself; with none yet it shows **No access tokens yet**.

   ![The Access tokens dialog](../images/en/connections-tokens.png)

2. To add or replace a connection's token, check which connection the entry belongs to and use the button on that entry. After you save the new value, Pi Bot reconnects with it.
3. To add a separate token for commands, choose **New token** and enter a name and value. Tokens are stored encrypted on this computer; you can replace a value later but not view the original.

   ![The New token form](../images/en/connections-token-form.png)

Manage model API keys under **Settings → Models & API keys** and website credentials under **Settings → Permissions → Saved accounts**.

## Mail

This version has no built-in mail connection (Gmail and others) yet; it comes in a later version. Until then, paste mail into the chat or connect your own mail MCP server.
