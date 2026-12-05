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

`workscribe summary` tells the day for the directory you are in (see [Scoped to where you are](/commands#workscribe-summary)); `--all` tells it whole. `workscribe week` and `workscribe export` follow the same scope. The day is told one section per project thread (each project's work inside a stretch of work, however you switched between repos), headed with the project's name. The heading has no duration: the day's `Time worked:` line is the one time told. When you worked on several projects in the same stretch, each section ends with an `Alongside:` line naming the others, and the day ends with its `Time worked:`, counted once across projects.

Each section reads as a short story of what you did:

- **Your notes** (`workscribe note`) come first.
- **Then each branch**, in the order you worked on them, as a `### <branch>` line (work outside any branch has none). Under it the work is told **by who did it**: a part for each coding-agent session, and a part for you. An agent session is labelled with the agent's name and the first six characters of its own session id (`Claude Code (7e40d9)`; more characters when two sessions share them, and a short code from its first event's time when the agent sends no id), so the label stays the same across days and points back to the real conversation. Your own work, terminal commands and saves in the editor, is `You:`. Each part tells only what that doer did, in this order:
  1. what it read: the Read line, below.
  2. its commits: the messages Workscribe captured, plus your commits from `git log` in the session's repo, each placed on the branch you were on when you made it and under whoever made it (a commit with no agent behind it is yours). A `git commit` that failed (rejected by a hook, nothing staged) is never listed. A commit shows its short hash and what it changed when git can tell: `Committed: fix: token refresh race (385100a, 5 files, +86 −31)`.
  3. every file it changed, once, with its lines: `Changed src/auth.ts (+12 −3)`. The list is never cut, and shows paths in the repository, never file contents. A file git ignores is never mentioned. Where git can't be asked or can't say (`workscribe context`, or a file outside any repo), the files are counted instead: "Changed 2 files (+9 −2)". These are edits: files created or deleted are told as changed until Workscribe captures them separately.
  4. how tests and builds turned out: "Tests now passing" when they went from failing to passing, "Tests failing" when the last run failed. It says what happened, not how many runs there were. A run counts as passed only when its exit code is its own: `npx vitest run | tail` reports `tail`'s code, and `… || true` or `…; echo done` report another command's, so those runs read "Ran tests" (the same for builds and lint), never "Tests passing".
  5. dependencies added or removed, then releases and pushes. A push that failed (rejected, or no upstream yet) is never listed.
- **What the agent said it did, in its own part:** with [`capture.agentMessages`](/configuration#capture) on, an agent session's part ends with up to three of its recaps from the turns made on that branch, oldest first (the latest three, when there were more): "Claude Code: Reworked how retention announces its first removal date. Summaries now stay after their events go". Each is cut to two sentences or 240 characters, with its markdown (headings, tables, bold, links, backticks) gone. The recap of a turn goes with the branch of the session's latest command or edit before it, that day; a session that kept only one latest recap tells it once, on the branch of its last command. With the setting off, `workscribe summary` says so in one line under the day, when Claude Code ran: it is not part of the summary text, and `--format json`, `--format text` and `export` never show it.

- **Branch moves, in plain language,** after each branch's work, so you can retrace what you did (or undo it) without remembering the commands:
  - "Created feat/x from main" (`git switch -c`, `git checkout -b`)
  - "Moved uncommitted changes from main to feat/x (git stash, then git stash pop)", when a stash made on one branch was restored on another. A stash restored on the same branch reads "Set changes aside and restored them", and one never restored reads "Left changes stashed (git stash)".
  - "Rebased feat/x onto main", "Merged feat/y into feat/x"
  - "Discarded local changes (git reset --hard)", "Discarded changes to files (git checkout -- …)" or "(git restore)", and "Deleted untracked files (git clean)". These are the moves you're most likely to need to retrace, so they're always named.

  A plain switch gets no line of its own: the `### <branch>` lines already show it. A move goes in the part of whoever ran it, and a stash nobody restored goes under you. Moves are read from the commands Workscribe stored, so past days get them too. A git command that failed made no move.

Nothing is cut: every commit, outcome and branch move is told, however busy the session, so the summary is a full record you can retrace.

```
## api
- Note: blocked on staging credentials
### main
Claude Code (7e40d9):
- Committed: fix: token refresh race (385100a, 2 files, +14 −3)
- Changed src/auth/refresh.ts (+11 −2)
- Tests now passing
### feat/auth
Claude Code (7e40d9):
- Committed: feat: add auth middleware (c41e9d2, 4 files, +96 −0)
- Changed src/auth/middleware.ts (+80 −0)
- Added dependencies: bcrypt
Claude Code (b6a1f3):
- Changed src/auth/session.ts (+16 −0)
You:
- Changed README.md (+4 −1)
```

`workscribe context` and `sessions --json` name the one branch you finished on.

Looking commits up in git takes at most 3 seconds per `workscribe summary` run, for all your repos together. If git is missing or slow, the summary uses the commits Workscribe captured itself. `workscribe context` never asks git, so the VS Code extension always answers quickly.

Coding agents often run compound commands like `cd app && pnpm nx test shell 2>&1 | tail -40; npx tsc --noEmit`. Workscribe splits these into steps, sets aside shell glue (`cd`, `echo`, variable assignments, loop keywords) and classifies the command by its most telling step — here, the tests. The full command is still stored as it was run.

A session with nothing to tell but activity says so in one line, "Explored and ran commands", under its heading; with `capture.agentMessages` on, it says what Claude Code said its commands were for instead ("Claude Code: Check the plan; Show recent commits": up to three different descriptions, each cut to its first sentence). A block with anything else to tell, a Read line included, never shows them. The week (`summary --week`, `week`) is laid out project by project, then branch by branch, with the days each branch was worked on. Each branch is told like a day's story, using git's commits for the whole week, with up to 6 bullets and then "…plus N more". `--by day` gives the day-by-day digest instead: up to 5 bullets per day, taking the top bullet of every project before the second, so one busy repo can't fill the day.

Lint runs and commands that only read are left out by default. Lint runs include the linters and formatters of Go, Rust, Python, Ruby, PHP, .NET and Java (`cargo clippy`, `ruff`, `golangci-lint`, `rubocop`, `dotnet format`), which Workscribe recognises without any setup, as it does their test, build and dependency commands. Commands that only read: `cat`, `grep`, `find`, `ls`, `wc`, `sed -n`, `git status`, `git log`, `git diff`, `git show`, plain `git branch`, and code given on the command line (`python3 -c "…"`, `node -e "…"`). A compound command is only left out when everything in it reads, so `grep x f && ./deploy.sh` stays in. A script read from standard input (`python3 - <<'EOF' … EOF`, `cat a.py | python3 -`) is a run, not a read: Workscribe never stores its body, so nothing shows whether it wrote files. See [Scripts and commit sizes](#scripts-and-commit-sizes). To include a category, add it to [`summary.includeCategories`](/configuration#summary):

```bash
workscribe config set summary.includeCategories '["linting"]'
```

### Work run from a folder above your repos

A coding agent started in a folder above several repos (Claude Code in `~/sandbox/workscribe`) reports that folder for every command, so `cd workscribe-cli && npm test` would be told under a section named after the folder, and `workscribe summary` from inside `workscribe-cli/` would hide it. Workscribe reads the folder a command went into instead: a `cd <path>` or `git -C <path>` to one repo (an absolute path, or `~/…`), or an edit of a file inside one, counts as that repo's work and is told in its section, once. A command that names two repos, a `cd $DIR` or a relative `cd` it can't follow, and your own notes and docs in the parent folder stay with the parent. The section says where the session began:

```markdown
## workscribe/cli
### main
Claude Code (7e40d9):
- Ran tests
Started in: workscribe/
Alongside: workscribe/vscode
```

Only an agent's commands are read this way; what you type in a terminal already reports the folder you ended up in. New work is attributed as it is captured. The first data command after upgrading attributes your history once, and you can see it as work moving from the parent folder's section into the repo's: a summary the agent skill saved for the parent folder's own section can lose its place if its first event moved, and falls back to the template; summaries saved for a repo are unaffected.

### Languages and kind of work in the heading

A project's heading tells its languages and its kind of work after its name:

```markdown
## workscribe/cli (TypeScript, CLI)
## workscribe/landing-page (TypeScript, Full-stack)
```

The languages are those of the files you changed in the session (`.tsx` and `.ts` are TypeScript, `.py` is Python; Markdown, JSON and YAML say nothing, and a file git ignores is never counted), most files first, at most two. A session that changed no source file tells the project's own languages, read from its manifests (`package.json`, `go.mod`, `pyproject.toml`, …). The kind of work is worked out per project from the frameworks and tools Workscribe found in it, never from what you did that day, because one person can do frontend in one repo and infrastructure in another. `context` and the week use the same label, and `sessions --json` has it as `kindOfWork` and `languages`. A project Workscribe can't say anything about keeps the plain `## name` heading, and a summary your coding agent wrote keeps its own heading.

The kinds are Frontend, Backend, Full-stack, Mobile, Desktop, CLI, Game development, Embedded, Data engineering, Data science, Test automation, DevOps and Infrastructure. When a project has several of them, the first of that list that applies wins, with one exception: a frontend and a backend framework together make a Full-stack project. So Express with a CLI library for scripts is a Backend, and a React app with end-to-end tests is a Frontend.

Two engineer types of the product spec have no kind, on purpose: **security** (a security project has no marker in its files: scanners are commands, not dependencies) and **database administration** (migrations and `.sql` files are in most backends, so they say nothing of the project). Go and Rust projects show their language and no kind yet, because their frameworks aren't recognised yet.

A wrong guess can be [corrected in the config](/configuration#correcting-a-projects-kind-of-work-and-languages), with any name you like. A newly popular framework is recognised once a release adds it to the list Workscribe reads: until then correct the project once, and it stays corrected.

### Commands that run your project's scripts

`npm run lint`, `yarn typecheck` and `pnpm run test:e2e` name a script that lives in your `package.json`, and the name alone says little. When Workscribe captures one, it looks the script up in the nearest `package.json` and files the command by what the script runs: `npm run lint` with `"lint": "eslint ."` is a lint run, `npm run typecheck` with `"typecheck": "tsc --noEmit"` a build, `yarn test:e2e` with `"test:e2e": "playwright test"` a test run. A script that runs other scripts (`"check": "npm run lint && npm run typecheck"`) is filed by its most telling step, up to three scripts deep.

Only a command the rules don't already know by name is refined: `npm test`, `npm run build`, `npm run dev` and `yarn start` keep what they were. A script whose text says too little stays as it was (`release-it`, `next lint`, `turbo run lint`: no rule knows these tools yet), and so does anything that can't be read: no `package.json` in reach, no such script, a command that changes folder first (`cd web && yarn lint`) or names another project (`--prefix`, `-F`, `--cwd`). A script may only turn a command into a test, build, lint, release, dependency, infrastructure or database run: one that pushes, tags or only reads is not told as such.

The effect on a summary: a lint run is left out of the story by default, like any lint run, and counted in the footer, so `npm run lint` no longer adds to "Ran N commands"; a type check or a build is told as a build, and a test script as tests. Only what Workscribe captures from now on is refined: past days keep the category they were captured with.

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

The agent summarises the whole day across every project, wherever it runs; ask about one project and it covers only that one. A saved summary never replaces Workscribe's own, so work you did after it was written is always told. `workscribe summary`, `workscribe export` and `workscribe context` tell the template; add `--agent` to see the saved summaries instead, and only those:

```bash
workscribe summary --agent
workscribe export --agent
workscribe context --agent
```

A session with no saved summary says so under its heading, and `--agent` never fills the gap with the template. When a summary is older than the work it describes, `--agent` says how many events came after it, so you know to ask the agent again. A saved summary is tied to the thread's events, so it stays with that work when the day is regrouped. `workscribe summary` from inside a repo shows that project; add `--all` for the whole day. The plain commands mention, under the summary, how many saved summaries there are. `--fresh` still works for old scripts and changes nothing. The week always tells the template: `--agent` isn't available for it yet.

See [`workscribe skill`](/commands#workscribe-skill) for installing, checking and removing the skill, and [Privacy](/privacy#the-workscribe-agent-skill) for exactly what the agent sends.

---

## Summaries from Workscribe 1.x

Summaries an AI provider or Ollama wrote in 1.x are kept and still shown for their sessions. Workscribe 2.0 doesn't write new ones — see [Migrating to 2.0](/migrating-to-2).
