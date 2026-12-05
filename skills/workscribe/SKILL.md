---
name: workscribe
description: Summarize the developer's recent work from Workscribe's captured terminal, IDE and AI-session activity, then save the summary back to Workscribe. Use when the user asks what they did today, this week or on a given day, wants a standup, status update or work log, or asks to summarize their sessions or commits. Requires the `workscribe` CLI.
---

# Workscribe work summaries

Workscribe records the developer's commands, IDE saves, AI-tool sessions and commits on their machine. This skill reads that record, writes a short outcome-focused summary per work session, and saves it back — after which `workscribe summary --agent`, `workscribe export --agent` and `workscribe context --agent` show your summary. The plain `workscribe summary`, `workscribe export` and `workscribe context` keep telling Workscribe's own, which always covers every event, so work done after you saved is never hidden.

## Rules that keep the record clean

Every shell command you run is itself recorded by Workscribe. To avoid logging your own work as the developer's:

- **Start every command with `workscribe`.** No `cd … &&`, no `npx`, no piping other commands into it.
- **Never run `git`** (or `cat`, `grep`, `ls`, …) to dig for detail. Commits are already in the JSON. If a commit subject is too vague, read the relevant files under `repoPath` with your own file-reading tool instead of the shell.

## 1. Get the sessions

```bash
workscribe sessions --json
```

`sessions` covers the **whole day across every project**, whichever directory you are running in, so you are summarising the day, not the current repo. Say so when you reply.

If the user asks about **one project** ("what did I do in the api repo today"), summarise only the sessions whose `project` matches it, save each under its own `key`, and tell the user you covered that project only.

Add `--date YYYY-MM-DD` for another day. For "this week", run it once per day (Monday to today) and save each day's sessions — but note `workscribe summary --week` keeps using Workscribe's own digest; saved summaries are per day. The output is one line of JSON; see [references/json-contract.md](references/json-contract.md) for the fields you'll use. An empty `sessions` list means nothing was captured — tell the user and stop.

Each session is one project's **thread** inside a work block. When the developer worked across several repos at once, their threads share a block and overlap in time: `alongside` lists the keys of the others.

If it reports that **Workscribe hasn't finished upgrading the data**, ask the developer before running `workscribe upgrade` — it backs up their database first and can take a while on a long history. Once it finishes, run `workscribe sessions --json` again.

## 2. Write one block per session

Follow [references/summary-format.md](references/summary-format.md). In short:

```
## <project> (<branches>) — <duration>
- <outcome>
```

- Up to **7 bullets**, most important first: what was built, fixed, shipped or decided.
- Build bullets from `commits` (cite the short hash, e.g. `(a1b2c3d)`), test and build results (`exitCode` 0 vs non-zero; `null` means unknown, never "failed"), `notes` (always include them), and `hint`s on unclassified events.
- Describe outcomes, not commands or tools. Don't invent anything the data doesn't show.
- Don't name the projects worked `alongside` — Workscribe adds that line under each saved summary itself. Never repeat their work.
- Skip a session with nothing notable rather than padding it.

## 3. Save each block

Save each session's block with its `key`, as **one command starting with `workscribe`**:

```bash
workscribe sessions summary set --key 'api|2026-10-25T09:00:00.000Z' <<'EOF'
## api (feature/auth) — 1h 30m
- Fixed the token refresh race in the auth middleware (a1b2c3d)
- Added regression tests for expired sessions; suite now passing
EOF
```

Use the quoted `<<'EOF'` form so nothing in the summary is expanded. Saving again for the same key replaces the earlier summary.

If it reports that **no session matches the key**, new activity regrouped the day: run `workscribe sessions --json` again and retry with the fresh key. Any other error message says what to fix.

## 4. Tell the user

Show the summaries, then say they were saved to Workscribe and how to see them again: `workscribe summary --agent`, `workscribe export --agent` and `workscribe context --agent`. From inside a repo `workscribe summary` shows that project; `workscribe summary --all` shows the whole day, and `--agent` goes with either. It says how many events came after a summary was written, so the user knows when to ask you again. The plain `workscribe summary` shows Workscribe's own summary of the day, and `--slack` or `--webhook` post whichever one was shown.

## Privacy

Running this skill sends the JSON — categories, commit subjects, notes, short redacted hints for unclassified commands, the coding agents' own descriptions of their commands and their recaps when the developer turned those on, the ids of the agent conversations the work came from, each session's repo path and working directory, and the names of its project's languages, frameworks and tools; never full commands or IDE file paths — to the model provider behind this agent, along with any files you read under `repoPath`. If the developer needs summaries that never leave their machine, point them to `workscribe summary`, whose template engine runs entirely offline.
