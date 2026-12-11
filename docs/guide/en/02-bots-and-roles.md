# 2 · Bots and roles

Each Bot has its own name, persona, model, skills, permissions and memory. Pi is the default main Bot; you can create more Bots from roles so each one owns an area, and put several into a group to split work (see [6 · Group chats](06-groups.md)).

On this page:

- [Create a Bot](#create-a-bot)
- [The Bot profile panel](#the-bot-profile-panel)
- [Memory](#memory)
- [External agents](#external-agents)
- [Import and sidebar groups](#import-and-sidebar-groups)
- [Let Pi manage Bots and assign work](#let-pi-manage-bots-and-assign-work)
- [Let Pi change settings](#let-pi-change-settings)
- [Let Pi check for and repair stuck state](#let-pi-check-for-and-repair-stuck-state)

## Create a Bot

Click "+" at the top of the sidebar and choose **New Bot** (⌘1 / Ctrl+1).

![New menu](../images/en/new-menu.png)

### From a role

![Pick a role](../images/en/role-picker.png)

"Pick a role" lists the roles you can use; filter by category (Engineering, Product & design, Data & research, Content & marketing, Office & operations, General) or search. A role brings working norms, skills and default permissions. All roles:

- **Engineering**: Backend Developer, Frontend Developer, Full-stack Developer, Code Reviewer, DevOps / Ops, QA Engineer, Technical Writer, Plugin Builder
- **Product & design**: Product Manager, UI / UX Designer, Image Designer
- **Data & research**: Researcher, Data Analyst, Tutor
- **Content & marketing**: Copywriter, Social Media Manager, Presentation Designer, Translator, Video Scriptwriter
- **Office & operations**: Personal Assistant, Project Manager, Recruiter / HR, Proactive Assistant
- **General**: General Assistant

The installer ships the common ones (such as Full-stack Developer, QA Engineer, Code Reviewer, Researcher, Social Media Manager, Presentation Designer and Plugin Builder), which work offline. The other roles and group templates live in the **role library**: they appear next to the bundled ones and are downloaded the first time you pick them, after their official signature is checked. **Check role library** and **Refresh role library** above the list fetch the latest roles and new versions. You can also browse every role and group template in the [role library](https://pibot.space/en/roles/) on the website and click **Open in Pi Bot** to add one (needs Pi Bot 0.0.3 or later; the app asks you before adding it).

The **Proactive Assistant** (Wren) checks your calendar and to-dos on the schedule you set and only alerts you when something needs you; otherwise it stays quiet. It only reads and organizes, and never replies or changes your calendar for you. A mail connection comes in a later version.

The Image Designer needs a model that can generate images, set up in Settings › Models & API keys; until then it can't be created.

After you click a role you can change the name and add an extra description (for example which project it covers; this is reference, not instructions), and see its model, default permissions, built-in skills and working norms. Click **Create Bot**.

![New Bot from a role](../images/en/new-bot-from-role.png)

### Describe your own

The last item, **General (describe it yourself)**: write a job description and Pi Bot generates a name and persona.

## The Bot profile panel

Click the Bot's name or avatar at the top of the chat to open its profile on the right. The panel has four tabs: Profile, Topics, Skills, Permissions. Changes save when you leave a field.

### Profile

![Profile](../images/en/bot-profile.png)

- **Name, Its job**: shown in the sidebar and in chats.
- **Model, Thinking level**: a new Bot starts with the default model in Settings › Models & API keys. Each Bot can use its own model. The available levels are Off, Low, Medium, High, Extra high and Max, depending on the model. Phone apps on 0.1.2 or earlier don't know Extra high and Max and show them as High; changing the Bot's other settings from such a phone keeps the level saved on the computer.
- **From role**: Bots created from a role show the role and its version.
- **Code review**: **Default reviewer** decides which Bot handles "Ask … to review" in the changes panel (automatic recommendation looks for a Code Reviewer Bot first, then a Bot on a different model). **Ask for a review after changing code** only applies to turns that changed files; reviews are read-only.
- **Automatic actions**: run formatting after writing (still approved per your permissions); notify on completion (no chat text in the notification).
- **Persona & working norms**: edited separately.
- **Used folders**: folders this Bot has worked in. Folders belong to topics and are picked at the top of the chat.
- **Where to find me**: when messaging apps are connected, set a lowercase alias (letters, digits, underscores, such as `xiaoyan`) for `/switch` and quick mentions (see [17 · Messaging apps](17-messaging-apps.md)).
- **Command log retention**: days to keep and a size cap, per Bot.
- **Run limits (including the cost cap)**: limits for the next run.

### Topics

![Topics](../images/en/bot-topics.png)

This Bot's routines (you can create one here with **New routine**) and all its topics, including archived and imported conversations.

### Skills

![Skills and memory](../images/en/bot-skills-memory.png)

- **Skills**: the skills this Bot can use, with on/off switches. Mention the task in chat and the Bot uses the matching skill; disabled skills stay out of its prompt. **Add** gives it more skills.
- **Saved plans**: a group plan whose steps all passed can be saved with **Save as a reusable plan** on its completion message and run again directly.
- **Connections it can use**: apps and MCP servers it has access to.
- **Memory**: see below.

### Permissions

![Permissions](../images/en/bot-permissions.png)

By default a Bot follows the global permissions in Settings › Permissions. Anything changed is marked **Set for this Bot**; **Reset** returns it to the global setting. You can also toggle the Bot browser's **Google compatibility mode**, **Clear browsing data**, and **View activity log**. What each permission means: [5 · Approvals and permissions](05-approvals-and-permissions.md).

## Memory

Bots remember your preferences and agreements and use them next time. There are four kinds of memory, told apart by who can use them:

| Memory | Who uses it | What goes in | Where to see and edit it |
|---|---|---|---|
| **User memory** (About you) | Every Bot, in group chats too | Facts about you: who you are, personal preferences, habits, how you like to communicate | Avatar menu › **About you** |
| **Bot memory** | Only this Bot | This Bot's work, its ways of working, task progress | The **Skills** tab of the Bot's profile panel |
| **Group memory** | Only this group | The group's roles, agreements and work | The **Skills** tab of the group's profile panel |
| **Project memory** | Every Bot and group working in this folder | The project's conventions, build commands and layout | The folder menu at the top of the chat › **Project memory for this folder** |

Project memory belongs to the working folder: only a project folder you chose has it; a Bot's own folder and folders on a runner don't. Before a new project note is saved, the Bot asks you on a card (in every memory mode). When you choose **Remember**, it is written into this folder's `AGENTS.md`, in a section marked "Pi Bot 记下的项目背景" (project background noted by Pi Bot), and the rest of the file is left as you wrote it. The note then travels with the project: Bots, groups and other coding tools working in this folder can read it. Lines you add to that section become project notes; to drop a note, delete its line from the file. Personal preferences, secrets and short-lived task progress are never written to project files.

When a Bot saves a memory it picks the kind itself: facts about you go to user memory, project conventions to project memory (only while it works in a project folder), and other work to Bot memory in a direct chat or group memory in a group.

![About you](../images/en/about-you.png)

Ways to add memory:

- Tell a Bot "remember that I prefer…".
- In a memory list click **+ Add**, write the memory and pick a category (About you, Work, How to work, Other).
- Turn on **Extract memories from conversations**. Pi Bot schedules extraction when you switch topics, after about 30 minutes without new messages, or after a group plan or routine with input from you finishes. Pending extraction is saved when you quit and can resume when you next open Pi Bot.

When you mention a lasting fact about yourself in chat (your job, a standing preference), the Bot remembers it on the spot and tells you in its reply what it saved; anything that needs your confirmation is explained in the conversation. You can also correct a Bot directly, for example by saying “Put the conclusion first in future reports.” With extraction on and **Remember** selected, Pi Bot prioritizes corrections and lasting preferences it recognizes. Once saved, **Remembered** appears under the original reply, where you can choose **Undo**. If the model is busy, this may take longer. With **Ask first**, you get a suggestion to confirm.

**When it learns something new** can be **Remember** or **Ask first**. With Ask first, the Bot shows a plain-language memory approval card ("Will remember…") spelling out what will be saved and where, waiting for you to click **Remember** or **Deny**. **Sort into place** in About you moves memories that belong to one Bot's work back to that Bot; the move proposals appear in the Inbox for you to confirm one by one. A move you declined on purpose isn't proposed again; one that failed because of an error is offered once more the next time you choose **Sort into place**.

![Plain-language memory approval card](../images/en/memory-approval.png)

Local memory in 0.2.0 also adds:

- **Organize without a model & semantic search on-device**: you can organize memories without calling a cloud model and search by meaning with the built-in on-device model or Ollama.
- **Memory graph**: switch About you or the memory panel to the graph view to inspect memories by type (Preference, Fact, Experience, Method, Constraint) and relationship (revised, same source, used together, similar meaning, possible conflict).
- **Reference-layer spillover**: when memory fills up, older entries spill into the reference layer automatically; imports that exceed the limit split across both layers instead of failing as a batch.

![Local memory graph](../images/en/memory-graph.png)

Memory is stored only on this computer and can be edited or deleted any time. Each run's work receipt lists which memories it used (see [3 · Chatting](03-chatting.md#work-receipts)).

## External agents

Coding agents already installed on your computer (Codex, Claude Agent, Cursor, OpenCode, Antigravity, DeepSeek Harness (a developer preview), or any agent that supports ACP) can join Pi Bot as Bots. In "Pick a role", choose the **External agents** category: Pi Bot checks which ones are installed (only their paths and versions; it never reads their accounts or chats). Pick one and follow **Add … as a Bot**.

- It uses its own sign-in and billing; Pi Bot never reads or stores its tokens.
- It runs in Pi Bot's sandbox and can only write to the topic's working folder. Windows has no command sandbox, so the card is marked **Runs without sandbox**.
- It gets the same Pi Bot tools as an ordinary Bot: files, browser, memory, routines and so on. Creating a routine shows a card for you to confirm; Claude Code's own scheduler stays off.
- Every request it makes is judged by Pi Bot's permission rules, every Codex and DeepSeek Harness command goes through Pi Bot's approval cards, and the commands it runs go into the activity records. When isolation blocks a command, Pi Bot asks whether to run it once outside the sandbox, or writes files outside the working folder for the agent after you allow it and reports back. A command blocked only because it tried to reach a website is rerun inside Pi Bot's own sandbox instead, reaching only the websites it names, under your usual website rules and cards.
- **DeepSeek Harness** (DeepSeek's `dsh`): models you set up in dsh web, such as OpenRouter, are available to the Bot too. Save each provider's key in dsh web (Settings › Models); Pi Bot doesn't pass your terminal's environment variables to it, so if a key lives only there, the chat tells you how to save it in dsh web, then send again.
- The `/` menu also lists Pi Bot's apps, MCP tools and skills; usage reported by the external agent (steps, commands, files changed, approvals — counts only) is recorded in the work receipt.

![External coding agent (Codex) command approval card](../images/en/codex-approval.png)
- Before you switch it to a mode that stops asking (in its settings, under **Mode**), Pi Bot asks you to confirm: in that mode it edits files and runs commands without asking Pi Bot first, so approval cards can't stop those actions, though its commands and changes are still recorded. On macOS and Linux it stays in the sandbox; Windows has no sandbox, so it acts on this computer's files and programs as you. You can switch back at any time.
- Sign-in or plan problems show up early: the profile and chat show **Sign in needed** or **Plan limited** with the sign-in command to run in a terminal (**Copy command**). Fix it, then click **Check again**, instead of finding out when a run fails.

## Import and sidebar groups

![Open the sidebar plus menu to find import and grouping options](../images/en/new-menu.png)

- **Import a .pibot file**: "+" › **Import a .pibot file**; you preview before importing. Multi-Bot or group templates import as a whole, as previewed.
- **New sidebar group**: "+" › **New sidebar group** to organize the sidebar.

## Let Pi manage Bots and assign work

The default Pi is your chief of staff. In your direct chat with Pi, describe the Bot you want — or even send Pi a picture or video as reference — and say things like "set up someone for the bookkeeping", "make a group with Fin and Dev" or "have the reviewer check the contracts": Pi builds the matching Bot (with built-in image generation available), edits, archives or restores Bots, creates groups, adds or removes members, archives or restores groups, and hands tasks to a Bot or group.

- When Pi asks you to confirm, the card shows what will change or who gets the task. Ticking **Don't ask again** sets the matching row on Pi's permissions tab to **Always**. auto-approve mode in Pi's topic can skip eligible cards. A row set to **Never** still refuses.
- Pi's **Permissions** tab starts with **Manage, assign, repair and configure · Pi only**: **Manage Bots and groups**, **Assign work to Bots and groups**, **Check and repair stuck state** and **Change settings** can each be **Never**, **Ask** (default) or **Always**. No other Bot has these rows or the tools behind them.
- Pi can archive and restore Bots or groups. Deleting them is unavailable. For settings and permissions, see [Let Pi change settings](#let-pi-change-settings).
- Assigned work opens a new topic marked **From Pi** at the receiver, which works under its own permissions; a group plans it through its coordinator as usual. When it finishes, fails, stops or needs you, a receipt card appears in Pi's chat (result, summary, outputs, **Open topic**) and Pi tells you in a sentence or two.
- **Auto-approve this task** on the hand-off card is ticked by default: the Bot that takes the task doesn't ask you step by step in it, while raising privileges and changing Pi Bot's own data are still blocked. The task topic's header shows **Auto-approve · not asking**, and you can turn it off there at any time. The card's model line names the provider.
- For small jobs that need only one reply, Pi answers itself instead of handing them out; when you install a Bot from the role library, Pi waits until you have picked one.
- When handing off work, you can tell Pi which folder the receiver should work in; it applies once you confirm. That folder is used only for the topic opened for this task and does not replace the folder the receiver uses for its later topics.
- At most 3 hand-offs per turn; a Bot or group working on Pi's task cannot hand work on, or back to Pi.
- This works only in your direct chat with Pi: on the computer, or from your paired phone through the computer (cards and receipts show there too, including **Don't ask again**). Not with the phone's own offline model, an editor (ACP), groups or routines.

## Let Pi change settings

In your direct chat with the default Pi, ask it to check or change a setting, such as “switch to dark mode” or “change Dev's model.” Pi checks the current value. When confirmation is required, the card shows the old and new values. Changes use the same controls as Settings and appear in the activity log.

- **Ordinary settings** include language, appearance, chat text size, live island, tray icon, routine sleep and away rules, automatic memory Dream and memory budgets. Pi can also change a Bot's model, thinking level, memory options and current working folder. It can change the generation mode for image Bots and editable, non-secret fields on installed connections. To switch to a project folder, the topic must be idle and the folder must already be set up for the Bot on this computer.
- **Ordinary approvals** follow Pi's **Change settings** permission. **Ask** is the default. When allowing a card, tick **Allow Pi to change ordinary settings next time** to switch to **Always**. **Always** or auto-approve mode in Pi's topic lets ordinary changes go through without a card.
- **Security settings** include global and per-Bot permission levels, command network access and allowed websites, revoking a Bot's remembered permissions, and asking each time a Bot sends something out. Pi can also change sandbox settings on supported systems, phone link settings, browser extension controls and whether memory Dream uses only a local model. For connections, Pi can change access, confirmation rules, allowed domains and tool permissions. Pi can propose changing auto-approve mode for its current topic. To change auto-approve mode in another topic, use that topic's header.
- **Security approvals** show one change and a risk note per card. Confirm each one yourself. **Always** and auto-approve mode do not skip these cards, and you cannot save the approval for next time.
- Set **Change settings** to **Never** to block all changes through this feature. Pi can still read the supported settings, including whether model credentials are set. The feature gives Pi no access to read or change keys, passwords, tokens or saved sign-ins. Manage those in Settings. On desktop, a credential refusal can include an **Open Settings** button.
- Pi can remove remembered sandbox exceptions or withdraw the Windows auto-approve consent. Adding remembered exceptions and granting the Windows auto-approve consent require the app's own controls. Pi can only propose settings changes from its allowed list.
- Pi checks the proposed change against the current values again before saving. If they have changed, it stops. Use this feature on the computer or on a connected, paired phone. It is unavailable in the phone's offline mode, an ACP editor, group chats, routines, unattended runs or on a runner.

## Let Pi check for and repair stuck state

When a Bot or group keeps saying it waits for you, will not take a message, has a plan that stopped moving, or a connection that will not connect, tell Pi in your direct chat "my group is stuck" or "see what is wrong with Dev". Pi runs a check first (read-only; it changes nothing and can look at one Bot or group only) and lists every stuck item in its reply: where, since when, why it is stuck and the suggested fix. When nothing is stuck it says so.

Pi looks for: approvals that can no longer be answered (a newer turn came after them, or no run waits on them); runs that say running but have no process, and runs queued with nothing to start them; topics that refuse new messages with nothing running behind them; plans and steps waiting for your choice (continue the remaining steps, accept as is, retry or skip, end the plan); tasks open for a long time with no activity; failed connections; background commands whose process is gone.

- Tap one of the fixes under an item in the list (for example **Stop the run** or **Continue the remaining steps**), or tell Pi which item to fix. Pi repairs an item only once you agree, and each repair shows a card first that says what will change and what cannot be undone. Every fix uses the same path as the app's own buttons; Pi never edits the database or data files and never deletes Bots, groups, messages or snapshots.
- Pi checks the item again right before it acts; if it changed meanwhile, Pi says "the state changed; run the check again" and changes nothing.
- With **Check and repair stuck state** set to **Always**, or auto-approve mode on, ordinary repairs skip the card; stopping a run that still has a live process, ending a plan and closing a task always ask.
- Every check (counts only) and every repair is written to the audit log.
- As above, this works only in your direct chat with Pi (on the computer, or from your paired phone through the computer). A damaged database itself is not something Pi repairs: restore from a backup instead.
