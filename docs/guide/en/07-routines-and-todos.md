# 7 · Routines and to-dos

**Routines** let a Bot work automatically on a schedule, on folder changes or on connection events, for example writing an industry brief every Monday morning. The **Inbox** collects everything waiting for you: approvals, decisions, sign-ins, and your own personal to-dos.

On this page:

- [The Routines page](#the-routines-page)
- [Create a routine](#create-a-routine)
- [Triggers](#triggers)
- [Run once: the date and time picker](#run-once-the-date-and-time-picker)
- [Preauthorizations and how it runs](#preauthorizations-and-how-it-runs)
- [Run history](#run-history)
- [When the computer sleeps or Pi Bot quits](#when-the-computer-sleeps-or-pi-bot-quits)
- [Inbox](#inbox)
- [Personal to-dos](#personal-to-dos)
- [Example: summarize new files every weekday](#example-summarize-new-files-every-weekday)

## The Routines page

Click **Routines** in the sidebar.

![Routines](../images/en/routines-page.png)

- At the top is the **background service** status: tasks running, waiting and queued, and whether the computer is awake and on AC power.
- **Today's timeline**: completed runs, scheduled points and sleep intervals.
- **Tasks**: each card shows the assigned Bot, the trigger, the last and next run; the switch at the top right disables it.

Routines keep running when you close the window and stop when you quit completely (unless you choose to keep them running after quitting, below). You can also ask a Bot in chat to propose a recurring task; it's created once you confirm.

## Create a routine

Click **New routine** and fill in:

1. **Name**.
2. **Assigned Bot**.
3. **Instructions for each run**: what the Bot is told every time it runs.

![New routine](../images/en/routine-new.png)

Then set triggers, permissions and how it runs. Click **Save and run first time** to run a trial while you are at the computer — actions are asked once and remembered so later scheduled runs don't interrupt you — or click **Save only**.

## Triggers

A routine can have several triggers; add them with the buttons below the trigger list:

- **Schedule**: Daily, Weekdays, Weekly (multiple days), Day of month, Every N hours, or Advanced cron (standard five-field cron, minimum interval 5 minutes). Times use the 24-hour clock. New routines use the system time zone (IANA) at creation; you can search for another one.

  ![Schedule trigger](../images/en/routine-trigger.png)

- **Once at a specified time**: run once at a date and time (see below).
- **Folder changes**: run when a watched folder changes.
- **New in a connection**: run when a connection (such as an app you brought over) has something new. Bring one over in Connections first.
- **Calendar**: trigger from events in the local calendar. Connect the local calendar first.

## Run once: the date and time picker

After choosing **Once at a specified time**, click **Pick a date and time**:

![Date and time picker](../images/en/routine-once-picker.png)

- The left side is a month calendar with **Today**, **Tomorrow** and **Next Monday** shortcuts; past dates can't be picked.
- The right side is the time (24-hour): scroll the hour and minute columns, or click a quick time (09:00, 12:00, 18:00).
- The appointment runs automatically once; failures are not retried. Manual and trial runs don't use it up.

## Preauthorizations and how it runs

![Routine permissions: plain-word list, per-item revoke, Auto-approve and per-app computer use](../images/en/routine-permissions.png)

**What this routine can do (Permissions)**: you may be away when a routine runs. Its first run is the trial: approval cards default to **Always allow for this routine**, narrowed to a specific folder, command or website, so later scheduled runs run quietly. The routine editor lists every granted permission in plain words with a **Revoke** button beside each item that takes effect immediately. You can also:

- **Turn on Auto-approve per routine**: sandboxed actions for this routine run without asking; `sudo`, dangerous operations, and changes to Pi Bot's own data or keys are still blocked, and every auto-approved step goes into the activity log.
- **Access tokens**: when a command in the routine uses access tokens (see [8 · Connections](08-connections.md#access-tokens)), choosing **Always allow for this routine** also remembers those tokens for this routine; the card names them. Later runs of the same routine use the same tokens without asking. Another routine, another token or a changed token value still asks, and dangerous commands always ask. Each token is listed as "Use access token …" with its own **Revoke**.
- **Allow specific apps for computer use**: click **Choose apps** to let this routine operate only chosen apps (such as Calendar or Finder); any other app still asks.
- **Script content check**: if an allowed script changes later, the routine asks you again before running it.

These permissions apply only to this routine and never change chat permissions.

**One unanswered step doesn't block the rest**: if an approval goes unanswered during a scheduled run, only that step is held while independent steps finish; later you can click **Allow and rerun this step**.

**How it runs**:

- **Workplace**: only the main folder is writable; extra folders are read-only.
- **Include the previous result summary**: tells this run what the last one did.
- **Output folder**: each period's results go to their own folder (following the trigger time, or per day, week or month), and the next period gets the previous one for comparison; the previous folder is read-only for the new run.
- **Notify after runs**: Always, When attention is needed, Never.
- **Run limit**: 5–120 minutes, not counting time spent waiting for approval.
- **Tasks missed while the computer sleeps**: Follow global, Catch up once after waking, Skip, or ask you in the Inbox.

## Run history

Click a routine to open its details, where you can **Disable**, **Run now** or **Delete** it. Below is the **Run history**:

![Run history](../images/en/routine-history.png)

Each run shows its time, how it was triggered, status, a result summary and its work receipt. You can **Open task topic and message**, **Stop this run** while it's running, or expand the **Run ledger** for details. Actions that need your approval during a run appear in the Inbox.

## When the computer sleeps or Pi Bot quits

Settings › Routines:

![Routines settings](../images/en/settings-routines.png)

- **Tasks missed while the computer sleeps**: catch up once after waking / skip / ask.
- **Prevent idle sleep near routines**: On AC power / Always / Never. Closing the lid or sleeping manually may still pause tasks.
- **Pause after 7 days away and ask when I return**.
- **After you quit Pi Bot**: Stop, or Keep running schedules (chats and groups stop; signing out, sleep and shutdown still interrupt).
- **Background service**: status, and **Restart background service**.

To start routines in the background when you sign in to the computer, choose **Background only** in Settings › General › Startup.

## Inbox

**Inbox** in the sidebar opens "Needs you": everything unresolved from your Bots' chats in one place. The number on the sidebar button is how many are waiting.

![Needs you](../images/en/inbox-approval.png)

- The **To handle** tab: approval cards, decisions, websites waiting for you to sign in, and so on, filtered by All or Needs confirmation. Handle each card right there, or **Open chat** for context.
- Approvals from routines land here and are denied automatically after 24 hours.

## Personal to-dos

The **Personal to-dos** tab is your own to-do list.

1. Click **New to-do**.
2. Write the to-do, optionally with a **Due date** (the picker has **Today**, **Tomorrow**, **Next Monday** and **Clear**).
3. Click **Save**.

![New to-do](../images/en/todo-new.png)

![Personal to-dos](../images/en/todos.png)

Each to-do can be marked complete (**Mark complete**), edited (**Edit to-do**) or deleted (**Delete to-do**); filter by Open or Completed. Due dates don't create calendar notifications.

## Example: summarize new files every weekday

![Describe the work in New routine before selecting a trigger](../images/en/routine-new.png)

1. Put a few sample files in a test folder. Open Routines → New routine and choose a Bot.
2. Specify input and output. For example: “Read new documents in the working folder. Save a summary with filenames, key points, and any files you couldn't read. Leave originals intact.”
3. Verify the working folder and read-only references. Choose Schedule → Weekdays, set the time, and check the time zone.
4. Click **Save and run first time** for a trial run. Approve the read/write actions once (defaulting to **Always allow for this routine**), then check the work receipt for files read and the report path.
5. Later scheduled runs proceed quietly; inspect or revoke individual permissions in plain words any time, and use Run history to distinguish trial, manual and scheduled runs.
