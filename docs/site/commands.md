---
title: Commands
description: Full reference for all Workscribe CLI commands.
---

# Commands

## workscribe init

Set up Workscribe and install or update shell hooks.

```bash
workscribe init
workscribe init --shell pwsh
```

| Option | Description |
|---|---|
| `--shell <name>` | Install into this shell instead of the one you're in: `zsh`, `bash`, `fish`, `pwsh` (PowerShell 7) or `powershell` (Windows PowerShell 5.1). The PowerShell ones are Windows only |

Safe to re-run at any time — installs missing hooks, updates outdated ones, and skips everything already up to date.

On Windows, `init` supports PowerShell and Git Bash. WSL runs the Linux build with its own data: see [Windows and WSL](/troubleshooting#windows-and-wsl).

**What it does:**
- Creates `~/.workscribe/` with owner-only permissions. On Windows it creates `%LOCALAPPDATA%\Workscribe\` and `%APPDATA%\Workscribe\` instead, and stops with "… is inside OneDrive" if either, or the folder it leads to, is inside your OneDrive folder (see [troubleshooting](/troubleshooting#-is-inside-onedrive-when-running-workscribe-init-windows)); a Windows install that already keeps its data in `~\.workscribe\` or `~\.local\share\workscribe\` keeps using it
- Initialises the SQLite database
- Installs or updates the shell hook in `~/.zshrc` or `~/.bashrc`. An update keeps one header above the hook, removing copies earlier updates stacked up
- On Windows, when `$SHELL` isn't set (PowerShell or `cmd.exe`), installs the PowerShell hook into **each** edition that's installed, PowerShell 7 and Windows PowerShell 5.1. It writes the hook to `%LOCALAPPDATA%\Workscribe\shell\hook.ps1`, rewritten on every run, and adds one block to the edition's all-hosts profile (`$PROFILE.CurrentUserAllHosts`, which Workscribe asks PowerShell for, so a Documents folder moved to OneDrive is found) that loads it only if the file is there. The profile is read and written in its own encoding and line endings (Windows PowerShell often saves UTF-16), backed up before every change, and the block goes last, so a prompt tool (`oh-my-posh`, `starship`) added after it is moved above it the next time you run `init`. An edition whose execution policy is `Restricted` or `AllSigned` is skipped, since its profile would print an error at every start; `init` tells you the command that fixes it. Tab completion for `workscribe` is part of the PowerShell hook file, so it is installed, updated and removed with it; re-run `workscribe init` after upgrading to refresh it. From Git Bash on Windows, `init` installs a different bash hook (`$SHELL` is set there): it starts no process per command, so a prompt doesn't slow down, and instead appends each command to a file in the spool folder (`%LOCALAPPDATA%\Workscribe\spool`) that Workscribe imports within a minute. Those lines are not encrypted, since bash can't encrypt them; they are deleted once imported, and one that never is gets deleted unread after 24 hours the next time an import runs (the shell itself removes files from two days back). The hook needs bash 4.2 or newer (Git for Windows ships 5.2). A command run in a folder outside a drive (`/tmp`, `/usr`, `/cygdrive`) is captured with no project, and `exclude` does not apply to it. The hook checks the folder you are in, not the paths a command names: a command that names an excluded folder from another folder is written to the spool and dropped when it is imported. On macOS, Linux and WSL, `init` installs the usual bash hook.
- Offers to remove a leftover Chronicle hook (from Workscribe 0.2.1, before the rename), which errors at every prompt — defaults to yes. Your rc file is backed up first
- Installs shell completions, and rewrites the completion script on every run, so deleting the data folder doesn't break them. If your rc file has completions from Workscribe 2.0.0 or earlier, which print an error once the script is gone, offers to update them — defaults to yes
- Detects installed AI coding tools (Claude Code, Antigravity, Aider, etc.) and offers to install a session capture hook for each — opt-in, defaults to no. If a hook is already there but outdated (from an older version, or pinned to a Node.js version that's since been removed), offers to update it instead — defaults to yes, since you opted in before. On Windows the hook is written in the form of the shell the agent runs it in: Claude Code gets a `shell` field (`bash` when Git Bash is found, else `powershell`) and a matching command, Antigravity a `cmd.exe` command; none has the `test -x … || true` guard that macOS and Linux hooks carry. Running `init` again after you install or remove Git for Windows rewrites them
- Detects coding agents (Claude Code, Codex, GitHub Copilot, Cursor) and offers to install the [Workscribe agent skill](#agent-skill) for each — defaults to yes, and only asks when the skill is missing or outdated
- If your config still has AI provider settings from Workscribe 1.x (including an API key), offers to remove them — 2.0 doesn't use them
- Says that captured events are removed after 100 days (your limit, if you changed it) while summaries stay, and how to keep everything — see [How long data is kept](/privacy#how-long-data-is-kept)

**Shell hook updates:**

When a new version of Workscribe ships with an updated hook, re-running `workscribe init` detects the change and prompts you to update. Your rc file is backed up before any modification — the same goes for the completions block and `~/.claude/settings.json`.

---

## workscribe summary

Generate a work summary for today or a specific date with Workscribe's offline template engine. A session your coding agent already summarized with the [agent skill](#agent-skill) shows that summary instead. See [Summaries](/summaries).

```bash
workscribe summary
workscribe summary --date 2026-05-20
workscribe summary --week
workscribe summary --week --by day
workscribe summary --agent
workscribe summary --all
workscribe summary --project cli
workscribe summary --format text
workscribe summary --slack
workscribe summary --webhook <url>
```

| Option | Description |
|---|---|
| `--date <YYYY-MM-DD>` | Summarise a specific date instead of today |
| `--week` | Summarise Mon–today for the current week — the same as [`workscribe week`](#workscribe-week) |
| `--by <project\|day>` | With `--week`: lay the week out by project then branch (the default), or day by day |
| `--all` | Show the whole day, not only the work of the directory you are in (see [Scoped to where you are](#scoped-to-where-you-are)) |
| `--project <name>` | Show one project's work, from anywhere. The name can be its full name (`workscribe/cli`), the part after the slash (`cli`), an alias or the name of its folder; if two projects answer to it, give the full name |
| `--agent` | Show the summaries the agent skill saved for each session, and only those: a session with none says so, and the template never fills the gap. Not available with `--week` yet |
| `--fresh` | Accepted for older scripts. The plain command always tells the template, so it changes nothing |
| `--format <markdown\|json\|text>` | Print in this format, overriding `summary.format`. `text` is ready to paste: see [Plain text](#plain-text) |
| `--verbose` | Show all captured events, including those left out of the summary. Skipped with `json` and `text` |
| `--slack` | Post the summary to your configured Slack webhook |
| `--webhook <url>` | Post the summary to a custom webhook URL |

**Scoped to where you are:** run inside a project, `workscribe summary` shows that project's work; run in a folder above several projects (`~/sandbox/workscribe`), it shows every project under it; in `~`, or in a folder Workscribe has no record of, it shows the whole day, as before. The sections that are shown still say who worked alongside (`Alongside: web`), the time at the end is that of the work shown (`Time worked in workscribe/cli: 1h 5m`), and one line says what was left out: *3 other projects had activity today. Use --all to see them.* When nothing in the scope had activity, it says so and how many other projects did. An agent's `cd <repo> && …` run from a folder above the repo counts as that repo's work, and the section says where the session began (`Started in: workscribe/`). `--all` shows the whole day, and `summary.scope` set to `all` makes that the default (see [Configuration](/configuration#summary)). `workscribe week`, `summary --week` and `workscribe export` follow the same scope and take the same `--all` and `--project`. Posting with `--slack` or `--webhook` sends the whole day (or week) whichever directory you run it in, so a standup posted from inside one repo is never partial; add `--project <name>` to post only that project. Saved summaries are only hidden, never changed.

**Slack setup:**

1. Go to [api.slack.com/apps](https://api.slack.com/apps) → **Create New App** → **From scratch**
2. Name your app, select your workspace, and click **Create App**
3. In the left sidebar under **Features**, click **Incoming Webhooks**
4. Toggle **Activate Incoming Webhooks** to On
5. Click **Add New Webhook to Workspace**, choose a channel, and click **Allow**
6. Copy the webhook URL and configure workscribe:

```bash
workscribe config set integrations.slackWebhook https://hooks.slack.com/services/...
```

Works on all Slack plans including free. No admin role required — any workspace member can create an app.

Then run `workscribe summary --slack` to post. The summary is automatically formatted for Slack — headings are bolded and bullets are converted to `•`. Your OS username is prepended to the message so recipients know who sent it in shared channels.

**Output format:**

```
## api
- Note: blocked on staging credentials
### main
Claude Code (7e40d9):
- Committed: fix: token refresh race (385100a)
- Tests now passing
### feat/auth
Claude Code (7e40d9):
- Committed: feat: add auth middleware (c41e9d2)
- Added dependencies: bcrypt
- Pushed to origin/feat/auth
You:
- Changed README.md (+4 −1)
Alongside: web

## web
### main
Claude Code (b6a1f3):
- Committed: feat: login page (9be07f3)
Alongside: api

Time worked: 2h 30m
```

The day is told one section per project thread: each project's work inside a stretch of work between idle gaps, however you switched between repos (see [`workscribe sessions`](#workscribe-sessions)). Each gets its own heading, always generated from your captured data: the project's name. Under it, each branch it touched is a `### <branch>` line (in the order you worked on them), and under that the work is told by who did it: a part for each coding-agent session (`Claude Code (7e40d9)`, the agent's name and the start of its own session id) and one for you (`You:`), each with its commits, the files it changed, test and build results and branch moves. When you worked on several projects in the same stretch, each section ends with an `Alongside:` line naming the others, and the day ends with `Time worked:` — counted once across projects, never their sum, and the only time told. Commits come from what Workscribe captured and from `git log` in the session's repo (your commits only, looked up within 3 seconds per run); each shows its short hash when git returned it.

**Plain text:**

`--format text` prints the summary with nothing to clean up, ready to paste into a form or report. Headings become plain lines and bullets `- ` lines. Bold, inline code and links lose their markdown, with a link's address kept in brackets. There's no footer or note, and only the summary goes to stdout:

```
api
feat/auth
Claude Code (7e40d9):
- Committed: fix: token refresh race (385100a)
- Pushed to origin/feat/auth

Time worked: 2h 30m
```

It works for the day and the week. `--slack` and `--webhook` still send the markdown text.

**Saved summaries:**
- `workscribe summary` always tells the template, so work done after a summary was saved is never hidden. A line under it says how many sessions have a saved summary, and that `--agent` shows them
- `--agent` shows the summaries the agent skill saved instead, and only those (they are the same as the ones a 1.x AI provider wrote, which are still shown for their sessions). A session with none shows its heading and `No agent summary saved for this session.`, and when a summary is older than its session's work a line says how many events came after it
- With `--format json`, `--agent` adds `source` (`agent` or `none`) to each session, and `newerEvents` when the summary is older than the work
- `--slack` and `--webhook` post whichever one was shown
- Template summaries are rendered fresh every time and never stored

---

## workscribe week

Summarise Monday through today with the offline template engine, the way a weekly report is written: each project, then each branch you worked on, with the days you worked on it and what was done. `workscribe week` is `workscribe summary --week` under another name: same options, same output. The week is rendered fresh every time.

```bash
workscribe week
workscribe week --by day
workscribe week --fresh
workscribe week --format text
workscribe week --slack
workscribe week --webhook <url>
```

| Option | Description |
|---|---|
| `--by <project\|day>` | Each project then each branch (the default), or day by day |
| `--all` | Tell the whole week, not only the work of the directory you are in |
| `--project <name>` | Tell one project's week, from anywhere (and post only that project with `--slack` or `--webhook`) |
| `--format <markdown\|json\|text>` | Print in this format, overriding `summary.format`. See [Plain text](#plain-text) |
| `--fresh` | Accepted for 1.x scripts — the week is always rendered fresh |
| `--slack` | Post the week to your configured Slack webhook. Sends the whole week, unless `--project` is given |
| `--webhook <url>` | Post the week to a custom webhook URL. Sends the whole week, unless `--project` is given |

The week follows the directory you are in, as [`workscribe summary`](#workscribe-summary) does: inside a project it tells that project's week, above several projects those projects', and from `~` or an unknown folder everything. One line says how many other projects had activity this week and `--all` shows them. With `--format json` the document also carries `scope` and `hidden`.

```markdown
## workscribe/cli

### feat/WOR-147-sessions-contract-v2
Tue 3 Nov
Claude Code (7e40d9):
- Committed: refactor(cli): share one fail helper across commands (385100a, 6 files, +120 −80)
- Changed src/cli/fail.ts (+14 −0)
- Tests passing
Wed 4 Nov
Claude Code (b6a1f3):
- Changed src/cli/status.ts (+6 −2)
You:
- Changed README.md (+4 −1)
```

Each branch is told day by day, with a date line where each day's work starts, and each day by who did the work, like the day's story (notes, commits from git and from capture, the files each part changed, test and build results, dependencies, releases, pushes and branch moves). Nothing is cut: every commit and file is told. Work on no branch goes under `(no branch)`. A stretch of work that moved between branches shows under each of them, and one that crossed midnight shows under each day.

`--by day` gives the day-by-day digest instead: a section per day, up to 5 bullets each, each prefixed with the project it happened in. With `summary.format` or `--format` set to `json`, the week prints as one JSON document (see [Configuration](/configuration#summary)); with `text`, it prints as [plain text](#plain-text).

**Slack:**

Configure your webhook first:

```bash
workscribe config set integrations.slackWebhook https://hooks.slack.com/services/...
```

Then run `workscribe week --slack` to post. See [workscribe summary](#workscribe-summary) for full Slack setup instructions.

---

## workscribe sessions

List a day's work: each work block, and each project's thread inside it.

```bash
workscribe sessions
workscribe sessions --date 2026-05-20
workscribe sessions --json | jq .
```

| Option | Description |
|---|---|
| `--date <YYYY-MM-DD>` | Show sessions for a specific date |
| `--json` | Print the [JSON output contract](#json-output-contract) — threads with their events, notes and commits, and their blocks |

A **work block** is a stretch of work between idle gaps longer than `session.idleTimeout` (default 30 minutes), across every repo. Inside a block, each project gets one **thread** holding all of its events, however you switched between repos — so working on three repos at once shows one block with three threads, never a session named after whichever repo came last. Work outside any project goes in the block's "elsewhere" thread, named by its folder. Active time counts the 5-minute slots with activity, so a block's is never the sum of its threads'.

Right after an update, `sessions` may say Workscribe hasn't finished upgrading your data: run `workscribe upgrade` once, then try again. See [Troubleshooting](/troubleshooting).

### workscribe sessions summary set

Save a summary for one session (a project's thread). This is how the [Workscribe agent skill](#agent-skill) saves what it wrote; you can use it from scripts too. The summary text is read from stdin.

```bash
workscribe sessions summary set --key 'api|2026-10-25T09:00:00.000Z' <<'EOF'
## api (feature/auth) — 1h 30m
- Fixed the token refresh race in the auth middleware (a1b2c3d)
EOF
```

| Option | Description |
|---|---|
| `--key <key>` | The session's `key` from `workscribe sessions --json` (required) |

- The text must be non-empty and at most 8 KB. Secrets are redacted before it's stored, using the same rules as captured commands (including `redact.extra`).
- Saving again for the same session replaces the earlier summary.
- The key must name a thread from `workscribe sessions --json`; a key an older Workscribe listed for a session may match no thread. If the key no longer matches (new activity can regroup a day), run `workscribe sessions --json` again and use the new key.
- The summary is saved against the thread's events, so it survives the day being regrouped. `workscribe summary --agent`, `workscribe export --agent` and `workscribe context --agent` show it for that thread; the plain commands keep telling the template, so work after it is never hidden. The saved summary stays until the skill (or this command) saves a new one. Saved summaries are per thread, so the week (`summary --week`, `week`) doesn't use them yet.

### Agent skill

Workscribe ships an Agent Skill (the open `SKILL.md` format several coding agents support) so the coding agent you already use can write your summaries. It isn't a command you type: inside the agent, ask in plain language — *"summarize my work today"*, *"write my standup"*, *"what did I do this week?"* — or, in Claude Code, type `/workscribe`. The agent reads `workscribe sessions --json`, writes one summary per session and saves it with `workscribe sessions summary set`. It always covers the whole day across every project, wherever the agent is running; ask about one project (*"what did I do in the api repo today?"*) and it summarises and saves only that project's sessions, and says so. See the result with `workscribe summary --all` — plain `workscribe summary` shows the project of the directory you're in.

`workscribe init` offers to install the skill for each coding agent it finds. To install or update it later, run [`workscribe skill install`](#workscribe-skill), then restart any agent that's already open. A Workscribe update doesn't change a skill that's already installed: the first `summary`, `week`, `export`, `events`, `history` or `upgrade` after an update tells you once if your installed skill is out of date, and `workscribe status` always lists it.

Without a coding agent nothing changes — `workscribe summary` keeps working with its offline template engine. Running the skill sends your session data to the agent's model provider; see [Privacy](/privacy).

---

## workscribe skill

Install, check and remove the [Workscribe agent skill](#agent-skill) in your coding agents.

```bash
workscribe skill install                      # every detected agent
workscribe skill install --agent claude-code  # just one (or several: --agent codex cursor)
workscribe skill status
workscribe skill uninstall
```

| Option | Description |
|---|---|
| `--agent <ids...>` | Limit to these agents: `claude-code`, `codex`, `copilot`, `cursor` (`install` and `uninstall`) |
| `--force` | Replace a `workscribe` skill folder that Workscribe didn't install (`install` only) |

**Where the skill goes** — each agent's personal skills folder:

| Agent | Folder | Detected by |
|---|---|---|
| Claude Code | `~/.claude/skills/workscribe` | `~/.claude` or the `claude` command |
| Codex | `~/.agents/skills/workscribe` | `~/.codex` or the `codex` command |
| GitHub Copilot | `~/.agents/skills/workscribe` | `~/.copilot`, the `copilot` command, or the Copilot Chat VS Code extension |
| Cursor | `~/.cursor/skills/workscribe` | `~/.cursor`, or the `cursor` / `cursor-agent` command |

Codex and GitHub Copilot read the same folder, so they share one copy.

**How it behaves:**
- `install` is safe to re-run: an up-to-date copy is left alone and an older one is replaced. The new copy is put in place in one step, so an interrupted install never leaves a half-written skill.
- Each copy Workscribe installs has a `.workscribe-skill.json` marker recording its version. A `workscribe` folder without that marker is yours, so `install` skips it (unless `--force`) and `uninstall` never touches it.
- `status` lists every supported agent as not detected, not installed, installed, outdated, or "a different workscribe skill is there", with the command that fixes it.
- Installed skills aren't updated automatically when you upgrade the CLI — `workscribe status` flags an outdated copy, and `workscribe skill install` (or `workscribe init`) refreshes it.

**Whose activity gets captured:** the skill works the same in every agent — it summarizes whatever Workscribe captured — but how much of the agent's own work is captured differs:
- **Claude Code**: the commands it runs with its Bash or PowerShell tool are captured through the Claude Code session hook (`workscribe init` offers it), with each command's exit code — so summaries can say whether the tests and builds it ran passed. The hook also records the files it edits, with line counts, and when each conversation ended; its recaps only with [`capture.agentMessages`](/configuration#capture). A hook installed by Workscribe 3.2 or earlier captures commands only; `workscribe init` offers to update it.
- **Antigravity**: its commands and file edits are captured through its session hook in `~/.gemini/config/hooks.json` (`workscribe init` offers it when the `agy` command is found), grouped by conversation. Its commands are read as PowerShell on Windows and as Bash elsewhere. `agy` 1.6.2 reports each command's exit code; with a version that doesn't, only a `git commit` that didn't land shows as failed. No recaps.
- **GitHub Copilot and Cursor**: their agents run commands in the VS Code or Cursor integrated terminal, so the shell hook most likely captures them.
- **Codex**: it runs commands in its own process, so only launching `codex` is recorded.

**Which repo a command counts towards:** the one it worked in. `git -C ../web commit` and `git --work-tree=…` credit the commit to `web`, not the folder the command was typed in. A `cd` counts too, because the shell (or Claude Code) reports the folder it ended up in — with one exception: Claude Code resets a `cd` that leaves its project, so `cd ../web && git commit` run by Claude Code from outside `web`'s project is still credited to the project's folder. Commit messages are read from `-m`, `-am`, `--message=`, `-F <file>` and the `-m "$(cat <<'EOF' …)"` form coding agents use; package names from npm, pnpm, yarn and bun installs, including `--filter` and `yarn workspace` forms.

---

## workscribe events

List raw captured events for a date.

```bash
workscribe events
workscribe events --date 2026-05-20
workscribe events --limit 20
workscribe events --json
```

| Option | Description |
|---|---|
| `--date <YYYY-MM-DD>` | Show events for a specific date |
| `--limit <n>` | Limit the number of events shown |
| `--json` | Print the [JSON output contract](#json-output-contract) — structured events, no raw commands |

Events are colour-coded by category:

| Category | Colour | Examples |
|---|---|---|
| `shipping` | green | `git commit`, `git push`, `git merge`, `git rebase` |
| `versioning` | blue | `git pull`, `git checkout`, `git stash` |
| `testing` | magenta | `npm test`, `npx vitest`, `pytest` |
| `building` | cyan | `npm run build`, `cargo build`, `make` |
| `running` | white | `npm run dev`, `yarn start` |
| `dependencies`, `linting` | yellow | `npm install`, `npx eslint` |
| `infrastructure` | red | `kubectl`, `docker run`, `terraform`, `ssh` |
| `releasing` | bold green | `npm publish`, `gh release`, `vercel deploy` |
| `database` | bold blue | `psql`, `mysql`, `sqlite3` |
| `files` | dim yellow | `rm`, `mkdir` |
| `exploring` | dim cyan | `grep`, `cat`, `find` |
| `ai_session` | bold magenta | Claude Code, Cursor, Copilot |
| `other` | gray | anything no rule matches |

---

## workscribe history

Show what you did in the current repo's git, in order, so you can retrace it or get work back after a mistake.

```bash
workscribe history
workscribe history --since 2d
workscribe history --since 2026-11-05 --all
workscribe history --json
```

| Option | Description |
|---|---|
| `--since <when>` | How far back: `6h`, `2d`, `1w`, or a date (`YYYY-MM-DD`, from the start of that day). Default `24h` |
| `--all` | Also list the repo's commands that aren't git (git commands only by default, `status`, `log` and `diff` included) |
| `--json` | Print the versioned JSON: no commands, `null` when there is no repo |

```
  History of api
  09:12  git stash [main]
  09:13  git switch -c feat/auth [feat/auth]
      → Created feat/auth from main
  09:14  git stash pop [feat/auth]
      → Moved uncommitted changes from main to feat/auth (git stash, then git stash pop)
  10:40  git reset --hard HEAD~1 [feat/auth] (Claude Code)
      → Discarded local changes (git reset --hard)
      to look back: git reflog lists where HEAD was before (committed work only: uncommitted changes are not in it)
```

Each line is the command as Workscribe stored it (secrets already redacted), the branch you were on after it, who ran it when it wasn't you in the shell (an editor or a coding agent), and `✗` with the exit code when it failed. Under it, in plain language, the branch moves it made: the same wording as [summaries](/summaries). A failed command made no move.

Under moves git can help you undo, a line says where to look, using git's own tools: `git reflog` after a `reset --hard` (committed work only: git keeps no copy of uncommitted changes), `ORIG_HEAD` and the reflog after a rebase or merge, `git stash list` after a stash, `git fsck --unreachable` after a dropped stash. Discarded file changes (`checkout --`, `restore`, `clean`) get no line, since git keeps no record of them.

- It covers every checkout and worktree of the repo. Commands captured before the repo was linked to a project (before it had a remote, or before the upgrade linked old events) are not listed.
- Moves are read over the `--since` window only: a `stash pop` whose stash was made before it reads "Restored stashed changes", and a branch created by the window's first command has no "from". A stash nobody restored in the window ends the list with "Left changes stashed".
- A command both your shell and a coding agent captured can appear twice.

The JSON has `schemaVersion` (1), `repo`, `since`, `entries` (`capturedAt`, `branch`, `source`, `isGit`, `exitCode`, `moves`, `recovery`) and `leftStashed`. It carries no command text, folder or file path.

---

## workscribe note

Attach a free-text annotation to the current session.

```bash
workscribe note "Fixed race condition in auth middleware"
workscribe note "Blocked by infra outage — picked up again after lunch"
```

The note is stored as an event in the database, timestamped now, and associated with the current git repo and branch. It groups into whatever session covers its timestamp when sessions are rebuilt.

**Where notes appear:**

- `workscribe sessions` — displayed indented under the matching session
- `workscribe summary` and `workscribe week` — shown first in the session's bullets, so the summary explains the why behind the work
- `workscribe sessions --json` — included for the agent skill, which uses them the same way

**Removing a note:**

Notes are events. Use `workscribe undo` to remove the most recently added note.

---

## workscribe undo

Remove the last N captured events.

```bash
workscribe undo
workscribe undo -n 5
workscribe undo --dry-run
workscribe undo -n 3 --dry-run
```

| Option | Description |
|---|---|
| `-n, --count <number>` | Number of events to remove (default: 1) |
| `--dry-run` | Preview what would be deleted without deleting |

**Notes:**
- Removes events from the database only — does not modify any exported markdown files
- The days it touches are regrouped the next time they're read
- Running undo twice is safe — the second call removes the next N events

---

## workscribe clear

Delete all captured events for a date.

```bash
workscribe clear
workscribe clear --date 2026-05-20
workscribe clear --dry-run
workscribe clear --yes
```

| Option | Description |
|---|---|
| `--date <YYYY-MM-DD>` | Date to clear (default: today) |
| `--dry-run` | Preview what would be deleted without deleting |
| `--yes` | Skip the confirmation prompt |

**Notes:**
- Shows a category summary before asking for confirmation
- The day is regrouped the next time it's read
- Use `--dry-run` to see what would be removed before committing

---

## workscribe export

Generate a summary and save it as a markdown file.

```bash
workscribe export
workscribe export --date 2026-05-20
workscribe export --output ~/Desktop/standup.md
workscribe export --agent
workscribe export --all
workscribe export --project cli
```

| Option | Description |
|---|---|
| `--date <YYYY-MM-DD>` | Export a specific date |
| `--output <path>` | Custom output path (default: `~/.workscribe/exports/workscribe-<date>.md`) |
| `--agent` | Write the summaries the agent skill saved, and only those, as `summary --agent` shows them. No file is written when none is saved for the day |
| `--fresh` | Accepted for older scripts; the export always writes the template unless `--agent` is passed |
| `--all` | Export the whole day, not only the work of the directory you are in |
| `--project <name>` | Export one project's day, from anywhere |

**Scoped like `summary`:** inside a project `workscribe export` writes that project's day, to `workscribe-<date>-<project>.md` with the project in the title (`# Work Summary — 2026-11-30 (workscribe/cli)`), so it never replaces an export of the whole day. The whole day (`--all`, `~`, or `summary.scope` set to `all`) keeps `workscribe-<date>.md`. **If a script runs `workscribe export` from inside a repo and reads `workscribe-<date>.md`, add `--all` or `--output`.** If two scopes would share a file name (`acme/api` and `acme-api`), the later one gets `-2`, so an export never replaces another scope's. What was left out is told on the console, never in the file, and when nothing in the scope had activity no file is written. A day whose events were removed exports the summaries kept for it, which are the whole day's; with a scope asked for, a note says so.

For a day whose events were removed (see [How long data is kept](/privacy#how-long-data-is-kept)), `workscribe summary --date` and `export --date` show the summaries saved for it, with a note that the activity is gone; with `--format json` that is one document with `activityRemoved: true` and `keptSummaries`. A day that never had activity still says so.

The file holds the same day `workscribe summary` shows: the template's story, or with `--agent` the saved summaries, each thread under its own `## ` heading, with the `Alongside:` lines and the day's `Time worked:` line. It's always markdown, whatever `summary.format` is set to. Notes about the summary (saved summaries that exist, work after them, events left out) are printed to the terminal, not written to the file.

---

## JSON output contract

`workscribe sessions --json` and `workscribe events --json` print a versioned, machine-readable view of your activity — what coding-agent skills and other tools read instead of scraping the text output. Each prints one line of compact JSON (pipe it through `jq` to read it).

**Stability:** every document carries its own `schemaVersion`: `sessions --json` is at `2`, `events --json` at `1`, `context --json` at `2`. Within a version, fields may be **added** but are never renamed, removed, retyped or given a new meaning — those changes bump that document's `schemaVersion`. Ignore fields you don't recognise.

**What changed in `sessions` version 2:** each session is now a project's thread inside a work block, not a stretch of one repo cut at every repo switch. Threads of one block overlap in time, so add up `activeMinutes` per block (or use the block's), never `durationMinutes` across sessions. `repoName` is the project's name (it can differ from the folder name the events were captured under), and `null` for the "elsewhere" thread. `blocks`, `blockId`, `activeMinutes`, `alongside` and `agentSessions` are new. `tickets` was added later in version 2: right after an update, or after `config set tickets.pattern`, it can be incomplete for earlier activity until a command that reads your data (or `workscribe upgrade`) has linked it. So was `stack`: Workscribe reads a project's folder for it the next time it captures an event there, and again at most once a week, so it is `null` for a project with no event since you updated. `kindOfWork` and `languages` came with it, and are `null` and empty in the same cases.

```ts
// workscribe sessions --json
{ schemaVersion: 2, date: string, blocks: Block[], sessions: Session[] }

Block = {
  id: number               // only meaningful within this document: blocks are rebuilt
  startedAt: string        // ISO 8601
  endedAt: string
  eventCount: number
  activeMinutes: number    // 5-minute slots with any activity: time worked
  threadKeys: string[]     // the keys of its sessions, in block order
}

Session = {                // one project's thread inside a block
  key: string              // stable id: "<project>|<startedAt>" — the same key `context --json` gives the thread
  project: string | null   // the project's name, or ~/path (or a projects display name) for work outside any project
  repoName: string | null  // the project's name; null for the "elsewhere" thread
  repoPath: string | null  // git toplevel; null outside a git repo
  cwd: string | null       // directory most commands ran in
  branch: string | null    // the latest branch the thread was on
  branches: string[]       // every branch the thread touched, in the order first seen
  startedAt: string        // the thread's first event, ISO 8601
  endedAt: string          // its last event
  durationMinutes: number  // startedAt to endedAt — can include other projects' work
  activeMinutes: number    // 5-minute slots with this project's activity
  eventCount: number       // all captured events, before filtering
  blockId: number          // the Block it belongs to
  alongside: string[]      // the keys of the block's other sessions, in block order
  agentSessions: AgentSession[]
  tickets: string[]        // ticket keys its branches and commits name (tickets.pattern), sorted
  stack: Stack | null      // what the project is made of; null outside a project, or until detected
  kindOfWork: string | null // Backend, Frontend, Full-stack, CLI, DevOps, …: your correction, else worked out from `stack`; null when nothing says
  languages: string[]      // the project's languages: at most two from `stack`, or your own list; empty when unknown
  notes: string[]          // workscribe note texts
  commits: Commit[]
  events: Event[]
}

Stack = {                  // names only, from a fixed list, read from the project folder's marker files and dependency names
  languages: string[]      // TypeScript, JavaScript, Python, Go, Rust, Ruby, PHP, C#, Java, Dart, Swift, Elixir
  frameworks: string[]     // Next.js, React, Vue, Django, Rails, Laravel, Spring Boot, …
  tools: string[]          // Docker, GitHub Actions, Terraform, Vitest, pytest, …
}

AgentSession = {           // an agent conversation some of the thread's events came from
  source: string           // claude-code, …
  sessionId: string        // the agent's id for the conversation
  startedAt: string
  lastSeenAt: string
  endedAt: string | null   // when the agent ended it; null if it hasn't, or never said
  commandCount: number     // what the thread's events from this conversation add up to
  filesChanged: number     // distinct files it edited — never their paths
  linesAdded: number | null   // the known line counts of its edits; null when none had any
  linesRemoved: number | null
  recap?: string           // the agent's latest recap. Only with skill.includeAgentMessages and capture.agentMessages both on
}

Commit = {
  hash: string | null
  subject: string
  committedAt: string | null  // ISO 8601; null for commits an AI-tool session recorded
  source: "git" | "captured"
}

// workscribe events --json
{ schemaVersion: 1, date: string, total: number, events: Event[] }

Event = {
  capturedAt: string
  category: string                 // testing, building, shipping, dependencies, ai_session, file_delete, file_rename, other, …
  metadata: Record<string, unknown> // structured fields the normaliser extracted (tool, packages, message, …); on
                                   // code_edit: linesAdded, linesRemoved (null when unknown), lastEditAt, action (create, for a new file)
                                   // intent: what the agent said the command is for (Claude Code's description).
                                   // Only with skill.includeAgentMessages and capture.agentMessages both on
  hint?: string                    // only on unclassified ("other") events: redacted, ≤120-char command prefix
  exitCode: number | null          // 0 passed; another code failed; -1 failed, no code known; null unknown (agent hooks that report none, interrupts, and runs whose 0 isn't their own; see below)
  durationMs: number | null
  source: string | null            // shell, claude-code, vscode, …
}
```

**What's included:**

- `exitCode` is `null` for a test, build or lint run whose exit code can't be credited to it: the line pipes it (`… | tail`), follows it with `|| true`, `; echo` or another command, negates it, or has a shape Workscribe doesn't read. The summary then says the run happened, not that it passed. Failures are never hidden this way.
- Events follow the same exclusions as summaries: `exploring` and `linting` are left out unless listed in `summary.includeCategories`. Notes appear in `notes`, never in `events`. In `events --json`, `total` counts events after filtering and `--limit` caps the list.
- Full command strings, event working directories and IDE file paths are never included. See [Privacy](/privacy) for what the structured fields can contain.

**Commits** combine two sources, git commits first (oldest first), then captured-only ones:

- `git` — commits found with `git log` in the thread's repo from two minutes before its start (covering commit hooks) to a minute after its end, limited to commits *committed* by your `user.email` when one is configured (so cherry-picks you made count). Matched on committer date, so a commit rebased or amended later may fall outside the window, and only commits reachable from `HEAD` are seen; after a rebase leaves commit dates out of order, `git log` can stop early and miss a few. Two commits with the same subject are both listed. Because of the grace period, a commit right at the boundary between two nearby sessions in the same repo can appear in both.
- `committedAt` — for a `git` commit, its committer date from git; for a `captured` one, when Workscribe recorded the `git commit` finishing. An AI-tool session records which commits reached `HEAD` but not when, so those are `null`.
- `captured` — commit messages Workscribe recorded itself (`git commit -m`, AI-tool sessions) that git didn't return, with `hash: null`. A `git commit` that failed (rejected by a hook, nothing staged) is not listed, and neither is a subject that recent history shows was committed only by someone else (an AI session records every commit that reaches `HEAD`, including ones it pulled in).

If git isn't installed, the session isn't in a repo, or git times out, `commits` falls back to the captured ones — the command never fails because of git.

---

## workscribe context

Surface the last work on the current repo — at the moment you need it, not at end of day.

```bash
workscribe context
workscribe context --agent
workscribe context --file src/auth.ts
workscribe context --file src/auth.ts --json
```

| Option | Description |
|---|---|
| `--file <path>` | Show the last work that touched this file (requires IDE integration) |
| `--agent` | Show the summary the agent skill saved for the thread instead of the template, or say there is none. With `--json` it changes nothing: the document carries both |
| `--json` | Output structured JSON instead of formatted text — `null` when nothing is found |

`context` answers with a *thread*: one project's work inside a stretch of work, whatever else you did in between. A save of `README.md` in your site repo gets the site's own thread, not whatever you happened to be doing in another repo at the same time, and the projects worked alongside it are named.

**Without `--file`:** shows the current git repo's latest thread — date, duration, branch, event count, and its summary, the template's story of the thread (with `--agent`, the one the agent skill saved for it, or a note that there is none and how much work came after it). The repo is the project capture links its events to, so changing `projects` or `git.qualifyRepoName` doesn't lose its history.

**With `--file`:** narrows to the thread holding the latest change to that file, a save in your editor or an edit by a coding agent such as Claude Code. This is what powers the [VS Code extension](https://marketplace.visualstudio.com/items?itemName=workscribe.workscribe)'s status bar "last worked on" indicator — surfacing "3 days ago" when you switch to a file you haven't touched recently. Neovim and other editor integrations aren't built yet.

It finds today's work too, without running `workscribe summary` first: if the day hasn't been grouped since its latest activity, `context` groups it. It answers within a couple of seconds even when another Workscribe command is busy with the database, or git is slow — at worst from the day as it was last grouped, or without the file's commits.

**Right after an update**, `context` finds nothing until Workscribe has linked your earlier activity to its projects. That happens on its own the next time you run `status`, `summary` or another command that reads your data, or all at once with `workscribe upgrade`.

**`--json` output shape**, intended for IDE integrations that need to render this themselves rather than parse formatted text:

```json
{
  "repoName": "acme/api",
  "date": "2026-08-20",
  "startedAt": "2026-08-20T10:00:00.000Z",
  "endedAt": "2026-08-20T12:14:00.000Z",
  "timeAgo": "3 days ago",
  "durationMinutes": 134,
  "branch": "feature/auth",
  "eventCount": 42,
  "summary": "Implemented authentication middleware.", // the template's story, always
  "agentSummary": null,                      // the summary the agent skill saved for the thread, or null
  "schemaVersion": 2,
  "thread": { "key": "acme/api|2026-08-20T10:00:00.000Z", "projectId": 4, "activeMinutes": 95 },
  "block": { "startedAt": "2026-08-20T09:40:00.000Z", "endedAt": "2026-08-20T12:30:00.000Z", "activeMinutes": 130 },
  "alongside": [                             // the other projects in the same stretch of work
    { "repoName": "acme/web", "startedAt": "2026-08-20T11:00:00.000Z", "endedAt": "2026-08-20T11:45:00.000Z", "eventCount": 12, "activeMinutes": 25 }
  ],
  "file": {                                  // with --file only; null if the thread has no saves of the file
    "path": "/Users/me/api/src/auth.ts",
    "relativePath": "src/auth.ts",           // relative to the repo root with / between folders on every system, or just the file name
    "firstSavedAt": "2026-08-20T10:05:00.000Z",
    "lastSavedAt": "2026-08-20T11:40:00.000Z", // the latest edit, including ones added onto an earlier save — up to 30 s after the thread's endedAt
    "saveCount": 6,                          // changes recorded, by you or a coding agent: one per file, folder and source per 30 seconds at most
    "editorSaves": 4,                        // of those, saves in your editor
    "agentEdits": 2,                         // and edits by a coding agent such as Claude Code
    "linesAdded": 87,                        // lines added and removed over all of them (the known counts); null when none had counts
    "linesRemoved": 12,
    "changedBy": [                           // who changed it, one entry per source
      { "source": "vscode", "agent": null, "count": 4, "linesAdded": 30, "linesRemoved": 5 },
      { "source": "claude-code", "agent": "Claude Code", "count": 2, "linesAdded": 57, "linesRemoved": 7 }
    ],
    "agentSessions": [                       // the agent conversations that edited it
      { "source": "claude-code", "agent": "Claude Code", "startedAt": "2026-08-20T10:30:00.000Z", "endedAt": "2026-08-20T11:41:00.000Z",
        "recap": "Added auth middleware" }   // recap: null unless capture.agentMessages is on
    ],
    "branch": "feature/auth",
    "commits": [{ "hash": "a1b2c3d", "subject": "add auth middleware", "committedAt": "2026-10-25T09:20:00+01:00" }], // your commits in the thread that changed it
    "editedAlongside": { "files": ["src/routes.ts"], "total": 1 }         // up to 5 other files saved in the thread
  }
}
```

Prints the bare JSON value `null` (not an object) when nothing is found.

On a thread, `startedAt`, `endedAt`, `durationMinutes` and `eventCount` describe that project's own work in the stretch, and `block` the whole stretch. `activeMinutes` counts 5-minute slots with activity, so a block's is never the sum of its threads'. `thread`, `block` and `alongside` were `null` in answers from the old sessions, which Workscribe no longer keeps; an answer now always has them. `schemaVersion` is 2 since `summary` became the template's story whether or not a summary was saved (it was the saved one, else the template's), and the saved one moved to `agentSummary`; every other field keeps the meaning and type it always had.

---

## workscribe status

Show capture status and event counts.

```bash
workscribe status
workscribe status --shell zsh
```

| Option | Description |
|---|---|
| `--shell <name>` | Check this shell's hook instead of the one you're in: `zsh`, `bash`, `fish`, `pwsh` or `powershell` |

**Output includes:**
- Whether capture is active or paused
- Number of events captured today and total
- Last captured event
- How summaries are made (the offline template, plus the agent skill)
- A notice if your config still has AI provider settings from Workscribe 1.x, with how to remove them
- A "Retention" line: how long events are kept and when the oldest day goes, or that everything is kept, or why removal is paused
- A "Data" line: whether your stored data is up to date, has upgrades pending, or an upgrade failed — with rows a data upgrade couldn't resolve and the latest backup, when there are any
- An "Agent skill" line for each detected coding agent: installed (with version), outdated, or not installed — with the command to fix it
- Pending security alerts count (if any)
- A warning when your zsh, bash or fish hook is from an older version, or a leftover Chronicle hook is in your rc file, with `workscribe init` to fix it
- On Windows, a check of each PowerShell edition: a warning when its profile has no Workscribe block, sources a hook file that's gone, or holds an older version
- A "Spool" line, only when something was lost: records a PowerShell or Git Bash hook dropped because its spool file was full, and records or files that weren't imported within 24 hours and were deleted
- A warning when the PowerShell hook is off or can't capture: your PowerShell is in Constrained Language Mode, a prompt tool (`oh-my-posh`, `starship`) starts after the Workscribe block in your profile and replaces the prompt the hook wraps, your execution policy is `AllSigned` or `Restricted`, the hook has no Node pinned to import with (so commands are imported only when you run one that reads), or the Node or Workscribe file it runs is gone
- A warning when the list of excluded folders that the PowerShell and Git Bash hooks read (`capture-filters.json`) no longer matches your configuration (after editing `config.json` by hand), with `workscribe init` to update it
- A warning, with the path, when the Node.js or Workscribe file a hook runs no longer exists (the hook is pinned to it, so capture is off until `workscribe init` pins it again). This covers the shell hook and each coding agent's hook

---

## workscribe upgrade

Bring the data you've already captured up to date after updating Workscribe.

```bash
workscribe upgrade
```

Some updates change how stored activity is organised. Workscribe does that work in small steps: a little at a time before `status`, `summary`, `week`, `export`, `events` and `history` (at most about 2 seconds each time), never while capturing and never for `context` or `sessions`, which editors and coding agents call. `workscribe upgrade` does all of it in one go and prints what it checked.

- **A backup comes first.** Before the first change after an update, Workscribe copies your database to `~/.workscribe/backups/` (once per version; the newest 3 are kept, none older than your [retention limit](/privacy#how-long-data-is-kept)). If the backup can't be made, nothing is changed.
- **Interrupted is fine.** Each step is saved as it finishes; the next run carries on where the last one stopped.
- **Nothing is deleted.** Rows an upgrade can't sort out are kept as they are and listed, and `workscribe status` shows how many. The one thing an upgrade removes is text matching a secret pattern, which is replaced with `[REDACTED]` (see [Privacy](/privacy)).
- **Past days can read differently.** An upgrade can change which category a stored command belongs to, as when commands that only read moved to `exploring`. Summaries you saved aren't changed.

Exits with 1 if an upgrade failed or its check didn't pass, so it can run in a script. With nothing to do, it says your data is up to date.

Once the data is up to date, `upgrade` also runs the [removal of old data](#workscribe-retention) with no time limit, and, if events were removed, rewrites the database file so their text leaves it. That rewrite stops capture from writing while it runs (on a large database, that can be a while), so run `upgrade` when you aren't working: a command run in that time may not be recorded.

---

## workscribe alerts

Show and manage security alerts raised when Workscribe detects a possible credential in an AI tool prompt.

```bash
workscribe alerts          # list all pending alerts
workscribe alerts clear    # dismiss all pending alerts
```

When credentials are detected in a prompt sent to an AI tool (e.g. Claude Code), Workscribe:
1. Stores the alert in the local database.
2. Writes a signal file to `~/.workscribe/alerts.pending`.
3. Displays a one-line warning before your next shell prompt.
4. Injects a `systemMessage` into Claude's context for that turn.

The `clear` subcommand marks all alerts as dismissed and removes the signal file.

---

## workscribe completions

Print the tab-completion script for a shell.

```bash
workscribe completions zsh
workscribe completions bash
workscribe completions fish
workscribe completions powershell
```

The shell can be a name or a path, so a Git Bash `$SHELL` of `C:\Program Files\Git\usr\bin\bash.exe` works. On Windows with no `$SHELL`, the PowerShell script is printed when you name no shell. In PowerShell, completion covers commands, subcommands, options and the values a few of them take; it starts no process, so it is as quick as the shell's own, and it works in PowerShell 7 and Windows PowerShell 5.1.

`workscribe init` already installs completions for you (in PowerShell they are part of the hook file, so there is nothing more to add to your profile), so you only need this to set them up by hand — for example, `workscribe completions fish > ~/.config/fish/completions/workscribe.fish`. Command descriptions that contain quotes are escaped, so the script loads cleanly in every shell.

---

## workscribe bug-report

Write a diagnostic report you can attach to a GitHub issue.

```bash
workscribe bug-report
```

The report is saved as `bug-report-<timestamp>.txt` in your data folder with owner-only permissions (see [Where your data lives](/troubleshooting#where-your-data-lives)), and the command prints a pre-filled link for opening an issue. It contains:

- Workscribe and Node.js versions, platform, architecture and OS release
- Your config, with the Slack webhook, custom webhook and any leftover 1.x API key replaced by `<redacted>`
- The last 100 lines of the debug log. Set `WORKSCRIBE_DEBUG=1` first to record one — without it the report says there's no debug log

Nothing is sent anywhere. Read the file before you attach it.

---

## workscribe pause / resume

Pause and resume capture.

```bash
workscribe pause
workscribe resume
```

When paused, the shell hook still fires but events are silently discarded. Useful when sharing your screen or running sensitive commands you don't want journaled.

---

## workscribe exclude

Never record anything in a directory, while capture carries on everywhere else.

```bash
workscribe exclude ~/work/client
workscribe exclude --list
workscribe exclude --remove ~/work/client
```

| Option | Description |
|---|---|
| `<path>` | Directory to exclude. Relative paths and `~` are resolved, symlinks followed, and the real path is stored in `capture.excludePaths` |
| `--list` | Show the excluded directories |
| `--remove <path>` | Stop excluding a directory. Capture there resumes with the next command |

Everything in or under the directory is dropped before it is stored, from the shell hook, the VS Code extension and coding agents. A command that names the directory by its full path (`cd ~/work/client && npm test`) is dropped too. Events already recorded there are kept, and the command says how many. It refuses `/` and your home directory. See [Excluding directories](/privacy#excluding-directories) for what it covers and what it doesn't.

---

## workscribe retention

Show how long captured data is kept, and what the next removal takes.

```bash
workscribe retention
workscribe retention run
```

`workscribe retention` shows how long events are kept, how long summaries are, the oldest day still stored and the day it goes, when removal starts if it hasn't, and what the next removal takes (a count of events and days: it never changes anything). If removal is paused it names the data upgrade it is waiting for, and if your config can't be read it says nothing is removed.

`workscribe retention run` removes what has expired now, ignoring the once-a-day limit and with no time limit. It does not start removal early: until the day removal starts, it says when that is and removes nothing. It doesn't rewrite the database file; `workscribe upgrade` does that.

Change the limit with `workscribe config set retention.days`, keep everything with `workscribe config set retention.keepForever true`. See [How long data is kept](/privacy#how-long-data-is-kept).

---

## workscribe uninstall

Remove everything `workscribe init` added — shell hooks, shell completions, the coding-agent session hooks and the agent skill — and optionally delete all Workscribe data. Run it **before** `npm uninstall -g @workscribe/cli`: npm 7 and later don't run package cleanup scripts, so removing the package alone leaves these behind (see [Troubleshooting](/troubleshooting#errors-after-removing-workscribe-without-workscribe-uninstall) if that already happened).

```bash
workscribe uninstall
workscribe uninstall --hooks-only
```

| Option | Description |
|---|---|
| `--hooks-only` | Remove shell hooks, completions and the coding-agent hooks only — keep the agent skill and skip the data deletion prompt |

**What it does:**
- Detects and removes the Workscribe hook block from `~/.zshrc`, `~/.bashrc`, and `~/.bash_profile`
- On Windows, removes the block from the profile of each PowerShell edition and deletes `hook.ps1`, leaving the rest of the profile as it was (in its own encoding and line endings; the profile is backed up first). PowerShell windows that are already open stop capturing
- Removes the shell completions block from those files, and the fish completion file
- Removes the session hook of each coding agent (`~/.claude/settings.json` for Claude Code, `~/.gemini/config/hooks.json` for Antigravity), leaving your other hooks and settings untouched (each edited file is backed up first). The backups (`*.workscribe-backup-*`, next to each file) are kept, as are profile and rc files left empty; delete them yourself if you don't want them
- Removes the agent skill Workscribe installed (never a `workscribe` skill you added yourself)
- Prompts whether to delete `~/.workscribe/` (database, config, exports, backups) — defaults to **no**
- Prints the command to remove the CLI itself (`npm uninstall -g @workscribe/cli`)

**After running:**

Shells, coding agents and editors that are already open keep the hooks they loaded, but nothing they run is stored: `uninstall` (with or without `--hooks-only`, and whether or not you delete your data) leaves a small file, `~/.workscribe-uninstalled`, and Workscribe captures nothing while it is there. `workscribe init` removes it, after deleting any commands an older hook wrote since the uninstall. If it cannot delete them, or cannot write the list of excluded folders, it says so and capture stays off. If the file can't be written, `uninstall` says so and exits with an error.

A PowerShell or Git Bash window opened with Workscribe 4.0.0 or earlier doesn't check for that file, so it can still write to the spool folder (encrypted in PowerShell, not in Git Bash). Nothing imports it while the file above is there, and `workscribe init` deletes what is waiting there before removing it. Close those windows: what they run after `init` is captured.

The hook is removed from your rc file but remains loaded in shells that are already open. In bash, open a new terminal: sourcing `~/.bashrc` again doesn't unload it. In zsh, restart your terminal or run:

```bash
source ~/.zshrc
unfunction _workscribe_preexec _workscribe_precmd
```

**If you've already removed the package** and see errors in new terminals or in Claude Code, see [Errors after removing Workscribe without `workscribe uninstall`](/troubleshooting#errors-after-removing-workscribe-without-workscribe-uninstall).

---

## workscribe _capture (IDE integration)

Internal command called by shell hooks and IDE plugins. Not intended for direct use.

IDE integrations call this to record a file-save or debug event without going through the shell:

```bash
workscribe _capture --type code_edit --file src/auth.ts --source vscode --cwd /path/to/repo --lines-added 12 --lines-removed 3
workscribe _capture --type debug_start --source neovim --cwd /path/to/repo
workscribe _capture --type task_run --source vscode --cwd /path/to/repo
```

| Option | Description |
|---|---|
| `--cmd <command>` | Shell command (shell hook only) |
| `--cwd <path>` | Working directory (required) |
| `--type <type>` | Event type — skips normalization. One of: `code_edit`, `debug_start`, `debug_end`, `task_run` |
| `--source <source>` | Event source identifier (e.g. `vscode`, `neovim`, `jupyter`) |
| `--file <path>` | File path for `code_edit` events |
| `--lines-added [count]` | Lines a `code_edit` added. Anything but a non-negative integer counts as unknown |
| `--lines-removed [count]` | Lines a `code_edit` removed. Anything but a non-negative integer counts as unknown |

| `--exit <code>` | Exit code (shell hook only) |
| `--duration <ms>` | Duration in milliseconds (shell hook only) |

Options `_capture` doesn't know are ignored rather than failing the capture, so an integration can send newer flags. CLI versions up to 3.2 reject them, along with `--lines-added` and `--lines-removed`.

**Deduplication:** a `code_edit` within 30 seconds of the last event for the same file and folder, when that event is a `code_edit` from the same source, is added onto it: the line counts add up (unknown counts add nothing) and `lastEditAt` moves to the new edit, but the event keeps its time. The window counts from the event's own time, so a long run of saves is one event per 30 seconds. An edit from another source, or after another kind of event on the file, is kept as a new event.

---

## workscribe config

View and update configuration.

```bash
workscribe config
workscribe config set <key> <value>
workscribe config get <key>
```

**Examples:**

```bash
workscribe config set session.idleTimeout 20
workscribe config set redact.extra "MY_SECRET_PATTERN"
workscribe config set integrations.slackWebhook https://hooks.slack.com/services/...
workscribe config set projects./Users/me/sandbox/myrepo actual-repo-name
```

**Sensitive value masking:**

`workscribe config get` and `workscribe config` mask tokens, webhook URLs and keys (including an API key left over from 1.x) — showing only the first four characters and the total length:

```
http******** (68 chars)
```

This confirms a value is set without exposing it in your terminal history.

See [Configuration](/configuration) for the full config reference.
