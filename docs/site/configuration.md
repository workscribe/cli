---
title: Configuration
description: Full reference for all Workscribe configuration options.
---

# Configuration

Config is stored at `~/.workscribe/config.json` with owner-only permissions (`0600`).

Use `workscribe config set <key> <value>` to update any value. Nested keys use dot notation.

---

## Session

| Key | Type | Default | Description |
|---|---|---|---|
| `session.idleTimeout` | number | `30` | Minutes of inactivity before a new session starts |

```bash
workscribe config set session.idleTimeout 20
```

---

## Git

| Key | Type | Default | Description |
|---|---|---|---|
| `git.qualifyRepoName` | boolean | `false` | Use `owner/repo` instead of bare `repo` for `repo_name`. Bare names are nicer for the common case of one repo per name, but if you work across repos whose bare names collide — for example an org that names its repos after the tool each one targets — turn this on so sessions attribute correctly. |

```bash
workscribe config set git.qualifyRepoName true
```

The setting applies to activity captured from then on — events already stored keep their name. So a day that mixes both forms can show the repo twice in `workscribe summary`. `workscribe context` finds the repo under either form, matching the other form only for activity inside the repo's own folder, so a same-named repo from another owner never shows up.

---

## Capture

| Key | Type | Default | Description |
|---|---|---|---|
| `capture.ignore` | string[] | `["cd", "ls", "pwd", …]` | Commands to ignore — matched against the base command of each step. A compound command is ignored only when every step is: `cd app && ls` is dropped, `cd app && npm test` is captured |
| `capture.aiTools` | boolean | `true` | Set to `false` to disable all AI session capture: shell hook events, and everything the Claude Code hook records (commands, edits, how sessions end, recaps) |
| `capture.includeAiderPrompt` | boolean | `true` | Set to `false` to skip reading Aider's history file for last-prompt context |
| `capture.agentEdits` | boolean | `true` | Files a coding agent changes, with how many lines it added and removed — never the text. Set to `false` to stop recording them; the agent's commands are still recorded |
| `capture.agentMessages` | boolean | `false` | Set to `true` to keep the agent's own words: its recap of each turn (the latest 50 per session) and its latest compaction summary, per session, and the one-line description Claude Code gives each command it runs (stored as the command's `intent`). Redacted, at most 2000 characters each (200 for a description), and dropped whole when they look like they hold a credential. Kept on your machine. They show in a summary (the recaps of the turns made on a branch end its bullets: "Claude Code: Reworked how retention announces its first removal date"), in `context --file --json`, and, only with `skill.includeAgentMessages`, in `sessions --json`. Turning this off hides them and deletes the ones kept |
| `capture.spool` | boolean | `true` | Whether commands a Windows shell wrote to its spool folder (PowerShell and Git Bash keep each command there for up to 24 hours, until Workscribe imports it) are imported. The import runs, for at most about 0.3 seconds, before `status`, `summary`, `week`, `export`, `events`, `history`, `upgrade`, `context` and `sessions` (never `--help`, `--version`, `init`, `uninstall` or `clear`), and in the background after a command; it runs no data jobs, never makes a command fail, and waits while capture is paused (what ran before the pause is imported after it). Set to `false` to stop importing them; nothing is lost while it is off, but spooled commands older than 24 hours are deleted unread. Nothing writes the spool yet. PowerShell encrypts each command it spools for your Windows account, and the import decrypts it by starting Windows PowerShell (a command that reads may wait up to 1.5 seconds for that; if it takes longer the next import catches up); a record that can't be decrypted is skipped and counted. Records a shell dropped because its spool file was full, and ones that sat unimported past 24 hours, are counted and shown by `workscribe status`, as are records that couldn't be decrypted |
| `capture.excludePaths` | string[] | `[]` | Directories never recorded: a command run in one, a file edited under one, or a command naming one is dropped before it is stored. Set it with `workscribe exclude <path>` rather than by hand; entries are read with `~` expanded and a trailing slash ignored. See [Excluding directories](/privacy#excluding-directories). Every change also rewrites `capture-filters.json` in the state folder, the list of these folders that the PowerShell and Git Bash hooks read before they write a command to the spool, so excluded work never reaches the spool at all |

The default ignore list: `cd`, `ls`, `ll`, `la`, `ls -la`, `ls -l`, `ls -a`, `pwd`, `clear`, `exit`, `history`, `man`.

```bash
# Add a command to the ignore list
workscribe config set capture.ignore '["cd","ls","htop","top"]'

# Disable all AI session tracking
workscribe config set capture.aiTools false

# Stop reading Aider's history file for prompt context
workscribe config set capture.includeAiderPrompt false

# Stop recording the files coding agents change
workscribe config set capture.agentEdits false

# Keep the agent's own recaps (off by default)
workscribe config set capture.agentMessages true
```

---

## Redact

| Key | Type | Default | Description |
|---|---|---|---|
| `redact.extra` | string[] | `[]` | Additional regex patterns to redact from captured commands |

Workscribe automatically redacts common secret patterns (tokens, API keys, passwords, JWTs). Use `redact.extra` to add custom patterns.

```bash
workscribe config set redact.extra '["MY_INTERNAL_TOKEN"]'
```

---

## Summary

| Key | Type | Default | Description |
|---|---|---|---|
| `summary.format` | `"markdown"` \| `"json"` \| `"text"` | `"markdown"` | Output format for `summary` and `week`, daily and weekly. `--format` overrides it for one run, and `export` is always markdown |
| `summary.scope` | `"cwd"` \| `"all"` | `"cwd"` | What `summary`, `week` and `export` show by default: the work of the directory you are in (`cwd`), or everything (`all`). Posting sends the whole day or week either way, unless `--project` is given. `--all` and `--project` override it for one run. Any other value is refused by `config set` and read as `cwd` |
| `summary.includeCategories` | string[] | `[]` | Event categories to re-include in summaries (overrides built-in exclusions). Excluded by default: `exploring`, `linting`. Example: `["linting"]` to include lint pass/fail results. |

Summaries come from Workscribe's offline template engine. Each session is told branch by branch from your captured activity (notes, commits, test and build results, dependencies, releases, pushes and branch moves), with nothing cut, and the week tells each branch the same way, up to 6 bullets each. There's no engine to choose: for AI-written summaries, use the agent skill. See [Summaries](/summaries).

> **Removed in 2.0:** the `ai.*` keys (`ai.provider`, `ai.apiKey`, `ai.model`, `ai.baseUrl`) and `summary.engine`. `workscribe config set` refuses them, and `workscribe init` offers to delete them from an old config. See [Migrating to 2.0](/migrating-to-2).

Sessions outside any git repo are named after the directory most of their commands ran in (home-relative, e.g. `~/Downloads/scripts`), or its `projects` display name if you set one.

In `json` mode, `workscribe summary` outputs structured data instead of markdown:

```json
{
  "date": "2026-05-28",
  "activeMinutes": 150,
  "sessions": [
    {
      "project": "api-service",
      "branch": "feature/auth",
      "durationMinutes": 135,
      "activeMinutes": 110,
      "alongside": ["web"],
      "bullets": [
        "### main",
        "Claude Code (7e40d9):",
        "Committed: fix: token refresh race (385100a)",
        "Tests now passing",
        "### feature/auth",
        "Claude Code (7e40d9):",
        "Added dependencies: bcrypt"
      ]
    }
  ]
}
```

Each entry is one project thread. `activeMinutes` at the top is the time of the work shown, `scope` says what the day was scoped to (`{ "kind": "all" }`, or `"project"` or `"directory"` with a `name`) and `hidden.projects` how many other projects had activity that is not shown. `bullets` holds every line of its summary under its heading, the `### <branch>` lines and each part's label (`Claude Code (7e40d9):`, `You:`) included, and `branch` is the latest branch it was on. `durationMinutes` is its span from first to last event; `activeMinutes` is its own active time and `alongside` names the other projects worked in the same stretch. The top-level `activeMinutes` is the day's time worked, counted once across projects. For a structured view of each session (commits, events, every branch), use [`workscribe sessions --json`](/commands#json-output-contract).

The week (`summary --week`, `week`) prints one document too — its projects, each with its branches, and for each branch the days it was worked on, each day's notes and its parts (who did the work and their bullets):

```json
{
  "weekStart": "2026-11-02",
  "weekEnd": "2026-11-05",
  "by": "project",
  "projects": [
    {
      "project": "workscribe/cli",
      "branches": [
        {
          "branch": "feat/WOR-147-sessions-contract-v2",
          "days": [
            {
              "date": "2026-11-03",
              "notes": [],
              "parts": [
                {
                  "label": "Claude Code (7e40d9)",
                  "bullets": ["Committed: refactor(cli): share one fail helper across commands (385100a, 6 files, +120 −80)", "Tests passing"]
                }
              ]
            }
          ]
        }
      ]
    }
  ]
}
```

`branch` is `null` for work on no branch, and `activity` is `null` when there's nothing to say about how. `activity` is display text, not a stable format: it now names the agents and counts sessions, where it used to count commands. With `--by day` it's `{ "weekStart", "weekEnd", "by": "day", "days": [{ "date", "bullets" }] }`. `--slack` and `--webhook` still post the text, and their status lines go to stderr so the JSON can be piped.

```bash
workscribe config set summary.format json
```

---

## Skill

| Key | Type | Default | Description |
|---|---|---|---|
| `skill.includeAgentMessages` | boolean | `false` | Set to `true` to give the agent skill the coding agents' recaps in `workscribe sessions --json` (`agentSessions[].recap`) and the description of each command (`events[].metadata.intent`, also in `workscribe events --json`). They are free text, so this is a second switch on top of `capture.agentMessages`, which has to be on for any to be kept |

```bash
workscribe config set skill.includeAgentMessages true
```

---

## Tickets

| Key | Type | Default | Description |
|---|---|---|---|
| `tickets.pattern` | string | `[A-Z][A-Z0-9]+-\d+` | A regular expression for your ticket keys. Workscribe links a branch whose name contains one (`feat/WOR-123-login`) and a commit whose message does (`WOR-123 fix the redirect`) to that ticket, and `sessions --json` lists each thread's `tickets`. Matched case-sensitively, on the first 200 characters of a branch name or commit subject. |

```bash
workscribe config set tickets.pattern '#\d+'          # GitHub-style issue numbers
workscribe config set tickets.pattern '[A-Z]{2,}-\d+'  # JIRA-style keys
```

Set it with `workscribe config set`: that also re-links your history the next time a command reads your data (or right away with `workscribe upgrade`). A pattern edited by hand in `config.json` applies to new activity only. Workscribe refuses a pattern that isn't a valid regular expression, matches empty text, or repeats a group that itself repeats or has alternatives (like `(A+)+` or `(A|AA)+`), because that can hang on a near miss. The check is cautious, so it also refuses some safe patterns such as `(?:-[A-Z]+)*`; write those without the repeated group. An unusable pattern in `config.json` falls back to the default.

---

## Retention

| Key | Type | Default | Description |
|---|---|---|---|
| `retention.days` | number | `100` | Captured events older than this many days are removed, a whole day at a time. A whole number of at least 7. |
| `retention.keepForever` | boolean | `false` | `true` removes nothing, ever, backups by age included. It is also recorded in the database, so a damaged or deleted `config.json` can't turn removal back on. |
| `retention.summaryDays` | number or `none` | `none` | Saved summaries of days older than this are removed too. At least `retention.days`; `none` keeps them. |

```bash
workscribe config set retention.days 180
workscribe config set retention.keepForever true
workscribe config set retention.summaryDays 365
workscribe config set retention.summaryDays none
```

Values are read strictly: `retention.days ""`, `1.5` or `3` is refused, and so is `keepForever yes`. Edited by hand in `config.json`, a wrong value or a `retention` that isn't an object means nothing is removed until it is fixed. See [How long data is kept](/privacy#how-long-data-is-kept) for what is removed and when, and `workscribe retention` to see it.

---

## Projects

Override the display name for a repository whose local folder name differs from the actual project name.

| Key | Type | Description |
|---|---|---|
| `projects.<absolute-path>` | string | Display name to use for this path |

```bash
workscribe config set projects./Users/me/sandbox/chronicle workscribe
```

**Priority order for project name resolution:**
1. Config override (this setting)
2. `git remote get-url origin` — extracts repo name from the remote URL
3. `package.json` `name` field (strips `@scope/` prefix)
4. Folder name (fallback)

### Correcting a project's kind of work and languages

Workscribe tells the languages and the kind of work of a project in its summary heading (`## workscribe/cli (TypeScript, CLI)`) and in `sessions --json`, worked out from the project's files and from the files you changed. When it guesses wrong, say so:

| Key | Type | Description |
|---|---|---|
| `projectStack.<absolute-path>.kind` | text | The kind of work to show, for example `Backend`. Any name you like: you are not limited to the ones Workscribe knows |
| `projectStack.<absolute-path>.languages` | text or list | The languages to show, separated by commas (`TypeScript,Go`), at most 4 |

```bash
workscribe config set projectStack./Users/me/sandbox/chronicle.kind Backend
workscribe config set projectStack./Users/me/sandbox/chronicle.languages TypeScript,SQL
```

The path is any one folder of the project, and may hold dots. A correction replaces the guess in the day's summary, the week, `context` and `sessions --json`, and for the languages it wins over the files you changed. A name keeps only letters, digits, spaces and `+ # . / -`, so `C#`, `C++` and `Node.js` work; a kind is cut at 40 characters and a language at 30. Delete the entry from `config.json` to go back to the guess.

---

## Integrations

| Key | Type | Description |
|---|---|---|
| `integrations.slackWebhook` | string | Slack Incoming Webhook URL — used with `workscribe summary --slack` |
| `integrations.webhook` | string | Generic webhook URL — POST `{ text: "..." }` |

```bash
workscribe config set integrations.slackWebhook https://hooks.slack.com/services/...
workscribe summary --slack
```

Webhook URLs are masked in both `workscribe config` and `workscribe config get` output — showing only the first four characters and total length. This confirms a value is set without exposing it in terminal history.

### Getting a Slack Incoming Webhook URL

Incoming Webhooks are available on all Slack plans, including the free tier. You need to be a **workspace member** — no admin role required to create an app and install it to a channel you have access to.

1. Go to **[api.slack.com/apps](https://api.slack.com/apps)** and click **Create New App**
2. Select **From scratch**, name your app (e.g. "Workscribe"), and choose your workspace
3. In the left sidebar under **Features**, click **Incoming Webhooks**
4. Toggle **Activate Incoming Webhooks** to **On**
5. Click **Add New Webhook to Workspace**
6. Select the channel or DM where summaries should be posted, then click **Allow**
7. Copy the webhook URL — it starts with `https://hooks.slack.com/services/`

Then set it in workscribe:

```bash
workscribe config set integrations.slackWebhook https://hooks.slack.com/services/T.../B.../xxx
```

> **Security note:** The webhook URL is the only credential — anyone with it can post to your channel. Workscribe automatically redacts it from captured commands so it never appears in your event log.

---

## User-defined AI tool registry

Workscribe ships with built-in support for Claude Code, Aider, Gemini, GitHub Copilot, and other common AI coding tools. You can extend or override this list by creating `~/.workscribe/ai-tools.json`.

**Format:**

```json
[
  {
    "tool": "my-tool",
    "displayName": "My AI Tool",
    "pattern": "^my-tool\\b",
    "hook": null,
    "contextSource": null
  }
]
```

| Field | Required | Description |
|---|---|---|
| `tool` | yes | Unique slug — used in event metadata and display |
| `pattern` | yes | JavaScript regex string matched against the captured command |
| `displayName` | no | Human-readable name shown in `workscribe events` (defaults to `tool`) |
| `hook` | no | Hook integration key — `null` for shell-only tools |
| `contextSource` | no | Set to `"history-file"` to attach the last prompt from Aider's history file (`.aider.chat.history.md`). Built for Aider: any tool given this value is read as Aider's history file, and no other tool's history is read |

**Override a built-in:** add an entry with the same `tool` slug — it replaces the built-in entry entirely.

**Invalid regex:** entries with an invalid `pattern` are silently skipped. Enable `WORKSCRIBE_DEBUG=1` to see which entries were skipped.

**Malformed file:** if the file is not valid JSON or not an array, Workscribe falls back to built-ins silently.

---

## Full example config

```json
{
  "session": {
    "idleTimeout": 30
  },
  "capture": {
    "ignore": ["cd", "ls", "ll", "la", "pwd", "clear", "exit", "history", "man"]
  },
  "redact": {
    "extra": []
  },
  "summary": {
    "format": "markdown"
  },
  "retention": {
    "days": 100,
    "keepForever": false,
    "summaryDays": null
  },
  "projects": {
    "/Users/me/sandbox/chronicle": "workscribe"
  },
  "integrations": {
    "slackWebhook": "https://hooks.slack.com/services/..."
  }
}
```
