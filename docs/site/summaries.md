---
title: Summaries
description: How Workscribe turns your captured activity into summaries — offline by default, AI-written by your coding agent when you ask.
---

# Summaries

Workscribe gives you two ways to get a summary of your work. Neither needs an AI provider or an API key.

| | `workscribe summary` | Your coding agent + the Workscribe skill |
|---|---|---|
| Written by | Workscribe's template engine | The agent you already use — Claude Code, Codex, GitHub Copilot or Cursor |
| Style | Outcome bullets built from your activity | Prose written with the agent's model and your repos for context |
| Where it runs | Entirely on your machine | Your session data goes to the agent's model provider |
| Set-up | None | `workscribe skill install` |

---

## The template engine

`workscribe summary`, `workscribe week` and `workscribe export` use the template engine. It's deterministic and instant, and it never sends anything off your machine.

The day is told one section per project thread (each project's work inside a stretch of work, however you switched between repos), headed with that project's active time. When you worked on several projects in the same stretch, each section ends with an `Alongside:` line naming the others, and the day ends with its `Time worked:`, counted once across projects.

Each section reads as a short story of what you did:

- **Your notes** (`workscribe note`) come first.
- **Then the work on each branch**, in the order you worked on them. A session that touched several branches groups each one under a plain `On <branch>:` line; a session on one branch needs none, since the heading names it. Each branch leads with:
  1. its commits: the messages Workscribe captured, plus your commits from `git log` in the session's repo, each placed on the branch you were on when you made it. A `git commit` that failed (rejected by a hook, nothing staged) is never listed.
  2. what changed: "Changed 14 files (+320 −85)", with the editor and each coding agent told apart when both changed files ("…: 9 in the editor (+200 −40), 5 with Claude Code (+120 −45)"). Only counts are stored, never the code, and an edit with no known line count is still a file changed.
  3. how tests and builds turned out: "Tests now passing" when they went from failing to passing, "Tests failing" when the last run failed. It says what happened, not how many runs there were. A run counts as passed only when its exit code is its own: `npx vitest run | tail` reports `tail`'s code, and `… || true` or `…; echo done` report another command's, so those runs read "Ran tests" (the same for builds and lint), never "Tests passing".
  4. dependencies added or removed, then releases and pushes. A push that failed (rejected, or no upstream yet) is never listed.
- **One closing line for how you worked:** "With Claude Code (2 sessions) · 3 file saves in the editor". It names each coding agent and counts its sessions, not its commands, so anything you copy or send by webhook says which tool you used. Agents without session ids are named with no count. Saves are your own in the editor, and need the VS Code extension: files an agent edited count as its work, not as saves. With [`capture.agentMessages`](/configuration#capture) on, each branch also ends with what the agent said it did in the turns made on it (below); a session whose turns were kept before Workscribe stored each turn still shows its latest recap here: "With Claude Code: added auth middleware (2 sessions, 14 files changed)".
- **What the agent said it did, under each branch:** with `capture.agentMessages` on, a branch's bullets end with up to three of the agent's recaps from the turns made on that branch, oldest first (the latest three, when there were more): "Claude Code: Reworked how retention announces its first removal date. Summaries now stay after their events go". Each is cut to two sentences or 240 characters, with its markdown (headings, tables, bold, links, backticks) gone. The recap of a turn goes with the branch of the session's latest command or edit before it, that day. With the setting off, `workscribe summary` says so in one line under the day, when Claude Code ran: it is not part of the summary text, and `--format json`, `--format text`, `export` and the week never show it.

- **Branch moves, in plain language,** after each branch's work, so you can retrace what you did (or undo it) without remembering the commands:
  - "Created feat/x from main" (`git switch -c`, `git checkout -b`)
  - "Moved uncommitted changes from main to feat/x (git stash, then git stash pop)", when a stash made on one branch was restored on another. A stash restored on the same branch reads "Set changes aside and restored them", and one never restored reads "Left changes stashed (git stash)".
  - "Rebased feat/x onto main", "Merged feat/y into feat/x"
  - "Discarded local changes (git reset --hard)", "Discarded changes to files (git checkout -- …)" or "(git restore)", and "Deleted untracked files (git clean)". These are the moves you're most likely to need to retrace, so they're always named.

  A plain switch gets no line of its own: the `On <branch>:` lines already show it. Moves are read from the commands Workscribe stored, so past days get them too. A git command that failed made no move.

Nothing is cut: every commit, outcome and branch move is told, however busy the session, so the summary is a full record you can retrace.

```
## api (main, feat/auth)
- Note: blocked on staging credentials
On main:
- Committed: fix: token refresh race (385100a)
- Tests now passing
On feat/auth:
- Committed: feat: add auth middleware (c41e9d2)
- Added dependencies: bcrypt
With Claude Code (2 sessions) · 3 file saves in the editor
```

The session's branch is the latest one it was on, so the heading lists every branch but `workscribe context` and `sessions --json` name the one you finished on.

Looking commits up in git takes at most 3 seconds per `workscribe summary` run, for all your repos together. If git is missing or slow, the summary uses the commits Workscribe captured itself. `workscribe context` never asks git, so the VS Code extension always answers quickly.

Coding agents often run compound commands like `cd app && pnpm nx test shell 2>&1 | tail -40; npx tsc --noEmit`. Workscribe splits these into steps, sets aside shell glue (`cd`, `echo`, variable assignments, loop keywords) and classifies the command by its most telling step — here, the tests. The full command is still stored as it was run.

A session with nothing to tell but activity says so in one line, "Explored and ran commands", under its heading; with `capture.agentMessages` on, it says what Claude Code said its commands were for instead ("Claude Code: Check the plan; Show recent commits": up to three different descriptions, each cut to its first sentence). A block with anything else to tell, a Read line included, never shows them. The week (`summary --week`, `week`) is laid out project by project, then branch by branch, with the days each branch was worked on. Each branch is told like a day's story, using git's commits for the whole week, with up to 6 bullets and then "…plus N more". `--by day` gives the day-by-day digest instead: up to 5 bullets per day, taking the top bullet of every project before the second, so one busy repo can't fill the day.

Lint runs and commands that only read are left out by default: `cat`, `grep`, `find`, `ls`, `wc`, `sed -n`, `git status`, `git log`, `git diff`, `git show`, plain `git branch`, and code given on the command line (`python3 -c "…"`, `node -e "…"`). A compound command is only left out when everything in it reads, so `grep x f && ./deploy.sh` stays in. A script read from standard input (`python3 - <<'EOF' … EOF`, `cat a.py | python3 -`) is a run, not a read: Workscribe never stores its body, so nothing shows whether it wrote files. See [Scripts and commit sizes](#scripts-and-commit-sizes). To include a category, add it to [`summary.includeCategories`](/configuration#summary):

```bash
workscribe config set summary.includeCategories '["linting"]'
```

### Scripts and commit sizes

A commit says its short hash and how much it changed when git can tell: `Committed: fix: token refresh race (385100a, 5 files, +86 −31)`. A commit git doesn't return, such as one amended or rebased away, or any commit when git isn't asked (no committer email, the time budget spent, or `workscribe context`, which never asks git), is told by its subject alone. A session's heading names its project and branches but not how long it took: the day's `Time worked:` line is the one time told. Workscribe asks git for each day's commits once per repository, within the same time budget as the commits themselves, and tells a commit it can't size, like a merge, by its subject alone. The week's commit lines carry sizes too.

A script that changes files, but whose body Workscribe doesn't keep, can't be listed as edits. After the commits of a branch, the story says how many such scripts ran since the branch's last commit, or in all when it has none: `Ran 4 scripts that may have changed files (contents not captured)`. It never says that a script changed something, which file, or who ran it; what a committed script changed is in its commit's size. Scripts show in the day's story, not in the week. Past days show them too, and a data job (`workscribe upgrade`, or the next `summary`) files the stored scripts as runs instead of reads.

### What was read

Left-out reads still tell where your time went, so `summary` and `export` add one line per branch, first among its bullets, saying what was read: `Read the WOR-179 plan, the retention modules and tests in tests/db`. It names:

- a plan under `docs/plan/` or `plan/` by its ticket (`the WOR-179 plan`);
- source files that share a word in their names as `the retention modules` (at least three files), and the rest of that folder as `21 other files in src/db`, or a single file by its path;
- tests by folder (`tests in tests/db`), and docs by path or count.

It never lists a command or shows a file's contents, names at most four things (the rest are folded into `N other files`), and uses paths relative to the repository. It comes from commands already stored, so past days show it too, and nothing new is stored. A path git ignores (`.gitignore`) is never named, and neither is anything under `node_modules`, `dist`, `build`, `coverage`, `.git`, `.next` or `__pycache__`, nor a file or folder that looks like it holds credentials: `.env*`, `.npmrc`, `.netrc`, SSH, cloud and Kubernetes config (`.ssh`, `.aws`, `.kube`, `kubeconfig`), key and certificate files (`*.pem`, `*.key`, `*.p12`, `id_rsa*`, `id_ed25519*`), Terraform variables and state, and any name with `credential`, `secret`, `token`, `passw`, `api key` or `service account` in it. A command with an option Workscribe doesn't know leaves that command out, so a search pattern is never mistaken for a path. When git can't say which paths a repository ignores — its folder is gone, or git is slow — that repository's blocks have no Read line. An inline script (`python3 -`) has none either: what it read is in its script, which isn't stored. The week, `context` and `--json` output don't show it.

A branch named for a ticket (`feat/WOR-179-remove-old-data-after-100-days`) with no commit of its own to say what the work was gets a line first with its ticket and the words of its name: `WOR-179: remove old data after 100 days`.

`workscribe summary --verbose` shows every captured event, marking the ones left out. That's where to look for run counts, which the summary no longer shows.

---

## AI-written summaries with your coding agent

Install the Workscribe skill into your coding agents (`workscribe init` offers this too):

```bash
workscribe skill install
```

Then ask the agent in plain language — *"summarize my work today"*, *"write my standup"*, *"what did I do this week?"* — or type `/workscribe` in Claude Code. The agent reads `workscribe sessions --json`, looks at your repos for context, writes one summary per session and saves it. A session there is one project's thread inside a stretch of work, so working across three repos at once gets three summaries, one per repo, each noting the others worked alongside.

A saved summary is what `workscribe summary`, `workscribe export`, `workscribe context` and the VS Code status bar show for that thread from then on. It's tied to the thread's events, so it stays with that work when the day is regrouped. To see the template version instead for one run:

```bash
workscribe summary --fresh
```

See [`workscribe skill`](/commands#workscribe-skill) for installing, checking and removing the skill, and [Privacy](/privacy#the-workscribe-agent-skill) for exactly what the agent sends.

---

## Summaries from Workscribe 1.x

Summaries an AI provider or Ollama wrote in 1.x are kept and still shown for their sessions. Workscribe 2.0 doesn't write new ones — see [Migrating to 2.0](/migrating-to-2).
