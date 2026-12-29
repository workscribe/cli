---
title: Privacy & Security
description: How Workscribe handles your data and what never leaves your machine.
---

# Privacy & Security

## What stays local

Everything you capture. All captured data is stored in `~/.workscribe/` on your machine (on Windows, in `%LOCALAPPDATA%\Workscribe\`, with the configuration in `%APPDATA%\Workscribe\`, unless an older install already keeps it in `~\.workscribe\`). Workscribe sends no usage data, install ID or analytics: the only request it makes on its own is a once-a-day check of the npm registry for a newer version, which carries nothing about you or your activity. Summaries are built offline by the template engine; your activity leaves your machine only if you ask a coding agent to summarize it with the Workscribe skill (see below).

| Location | Contents |
|---|---|
| `~/.workscribe/workscribe.db` | SQLite database — events, work blocks and threads, summaries your coding agent saved |
| `~/.workscribe/config.json` | Configuration, including webhook URLs |
| `~/.workscribe/exports/` | Markdown files from `workscribe export` |
| `%LOCALAPPDATA%\Workscribe\spool\` (Windows only) | Commands PowerShell and Git Bash wrote that haven't been imported yet: encrypted for your account in PowerShell, deleted unread after 24 hours |
| `~/.workscribe/backups/` | Copies of the database taken before a data upgrade — the newest 3 are kept, none older than your [retention limit](#how-long-data-is-kept), and secrets are removed from them once the upgrade has removed them from your database |

Both the database and config file are written with `0600` permissions (owner read/write only). Backups hold the same data as the database, so they get the same protection: the folder is `0700` and each copy `0600`. On Windows there are no such permission bits: the folders sit in your account's profile, which only you (and administrators) can open. Workscribe won't set up in a folder inside OneDrive, since OneDrive would sync and copy the data: `workscribe init` stops and says so.

**What's recorded from a command, and what isn't:**
- **Long commands:** a command is stored after redaction with its heredoc bodies (`<<EOF … EOF`) removed, so the text of a script you pipe in never reaches the database; the lines that open and close each heredoc stay. A command still longer than 2000 characters is cut before the step that crosses that limit. Only new commands are shortened; ones captured earlier stay as they were. What Workscribe reads from a command, such as a commit message, is read before this.
- **Claude Code commands:** for each command the agent runs with its Bash or PowerShell tool, Workscribe records the command, its folder, how long it took, and its exit code. For a failed command, Claude Code passes the command's output along with the exit code; Workscribe reads only the `Exit code N` line and stores nothing else from it. It also keeps the id Claude Code gives the conversation, so the commands one conversation ran — in any repo — can be grouped together, with the folder and time it was first seen. It never leaves your machine, and `workscribe undo` and `workscribe clear` remove it along with the conversation's last commands. Undoing only some of a conversation's commands keeps its id, with the folder and time it was first seen, even if the command that set them is gone.
- **Files Claude Code changes:** for each file the agent edits or writes, Workscribe records the file's path and how many lines it added and removed, like a save in your editor, and links it to the conversation. It reads the change only to count its lines: the file's text, the old and new text and the agent's diff are never stored. Turn it off with `capture.agentEdits`.
- **How a Claude Code conversation ended:** when it ends, Workscribe records when, and the one-word reason Claude Code gives (such as `other` or `logout`), on the conversation it already knows. A conversation that captured nothing gets no record.
- **Claude Code's recaps and command descriptions, only if you turn them on:** with `capture.agentMessages` on (it's off by default), Workscribe keeps the agent's reply of each turn (up to 50 per conversation, each with when it was made) and its latest compaction summary, and the one-line description Claude Code writes for each command it runs ("Run the retention tests"), which it stores as that command's `intent`. They're free text that can quote code, so they're redacted like commands, dropped whole when the secret check flags them, and cut to 2000 characters (200 for a description). They stay on your machine, but once kept they appear in a summary (a recap under the branch of the turn it summarises, or in the closing line for a conversation kept before each turn was; a description in the line of a block that has nothing else to tell, so in anything you copy or send by webhook, or read through `context --json`), in `context --file --json`, and, only if you also turn on `skill.includeAgentMessages`, in `sessions --json` and `events --json`, where the agent skill reads them. `summary --verbose` shows stored metadata as it is. Turning `capture.agentMessages` off hides them and deletes the ones kept, descriptions included. `undo`, `clear` and the removal of old data (see How long data is kept) remove a day's recaps with that day's events, and all of them with the conversation. The secret scrub (`workscribe upgrade`, and the copies in `backups/`) covers each turn's recap like the latest one.
- **Antigravity commands and files:** with the Antigravity hook installed (`workscribe init` offers it when `agy` is found), Workscribe records each command the agent runs, its folder (the workspace), and the id Antigravity gives the conversation; and for each file the agent edits or writes, the file's path and how many lines it added and removed. It records the exit code from the first line of the command's result (`Command exited with code N.`) and reads nothing else from it. A version of Antigravity that sends no such line leaves a failed command unknown, except a `git commit` that didn't land, which Workscribe checks against git's `HEAD`. It never reads or stores your prompt (`lastUserInput`), the text of an edit or a new file, the command's output, or the agent's transcript, and it records no recaps. Turn the edits off with `capture.agentEdits`, and all agent capture with `capture.aiTools`.
- **Which agent session did what:** a summary labels each coding-agent session's part with the agent's name and the first six characters of its own session id (`Claude Code (7e40d9)`), so a label points back to the real conversation. That is the only part of a session id in a summary, and it is in the text you copy, post to a webhook or Slack, or read with `context`.
- **Projects, branches and files:** to tell when events belong to the same project, Workscribe also stores each repo's `origin` remote (host, owner and repo, never credentials), its root folder and git folder, and the path of each saved file relative to its repo. These come from the same folders and names already recorded with each event. To link events captured before this was recorded, a one-time upgrade asks git about each folder in your history, once, and keeps the answer.
- **A project's stack:** to say what a project is made of, Workscribe reads the top folder of each repo (one listing, no sub-folders, no links followed) the first time it captures an event there and at most once a week after that, looking for marker files (`package.json`, `go.mod`, `Cargo.toml`, a `Dockerfile`, `.github/workflows`, …) and for dependency names in `package.json`, `pyproject.toml`, `requirements.txt`, `Gemfile`, `composer.json`, `pom.xml` and `build.gradle`. It stores only names from a fixed list (`TypeScript`, `Next.js`, `Docker`, …): never a file's text, a version or the list of your dependencies. A folder in `capture.excludePaths` is never read, and nothing is fetched. From those names, and from the files a session changed, Workscribe works out the project's languages and its kind of work (`Backend`, `CLI`, `Frontend`, …) each time a summary is made, and stores nothing more. They appear in the heading of the project's summary (`## workscribe/cli (TypeScript, CLI)`), so in anything you copy, post to Slack or a webhook, or read with `context`, and in `sessions --json` (so in what the agent skill sends). Only the language of a file is used, never its path or contents, and a file git ignores is never counted. A label describes a project, never you. If a guess is wrong, [correct it](/configuration#correcting-a-projects-kind-of-work-and-languages).
- **A project's scripts:** to say what `npm run lint` or `yarn typecheck` was, Workscribe reads the project's `package.json` when it captures a command that runs one of its scripts (`npm`, `pnpm`, `yarn` or `bun run <script>`, or `yarn <script>`): the nearest one from the folder the command ran in, up to the top of the repo and never the home folder's own, one file of at most 256 KB, never through a link. It looks up that script's text, files the command by what the script runs (`linting`, `building`, `testing`…), and stores only that category, the name of the script and of the package manager, and the name of the file (`package.json`): never the script's text. It reads nothing for any other command, for one that changes folder first (`cd web && yarn lint`) or names another project (`--prefix`, `-F`), or for a folder in `capture.excludePaths`. Commands captured before this are not read again.
- **Files created, deleted or renamed:** Workscribe records that a file was created (when Claude Code or Antigravity says a write made a new file), deleted or renamed (from the editor, or from a successful `rm`, `mv`, `git rm` or `git mv`), with its path in the repo and, for a rename, its old path. It stays in your database like a save's path and is never sent anywhere, included in `sessions --json` or `events --json`, or told in a summary. A command that can't show what happened to a file records nothing: `touch`, a redirect, `rm -f`, a line whose exit isn't the `rm`'s (`rm x || true`, `rm x; echo done`, a pipe), and any command from an agent that reports no exit code, such as Antigravity's.
- **Line counts on saves:** when an editor sends them, Workscribe stores how many lines a save added and removed, and when a file's repeated saves last changed it. Never the text of the change.
- **`git commit -F <file>`:** Workscribe reads the message file's first line (the subject) when the command is captured, redacted like the command itself. Only regular files are read, at most 4 KB, and the file's path isn't stored.
- **Commit sizes:** to say how much a commit changed, Workscribe asks git (`git show --numstat`) for each commit's number of files and lines, at summary time. It stores nothing of the answer and reads no file names or contents beyond counting them. A script read from standard input has its body removed before its command is stored, as for any heredoc, and the summary only says how many ran.
- **What was read:** the summary's Read line is worked out from the commands already stored, each time it is shown, and stores nothing of its own. It names files and folders relative to their repository, never a command or a file's contents. To keep ignored files out of it, Workscribe asks git (`git check-ignore`, with the paths on its input, never in a command line) which of those paths the repository ignores, once per repository and within a time budget; it also never names `node_modules`, `dist`, `build`, `coverage`, `.git`, `.next`, `__pycache__`, the `.ssh`, `.aws`, `.gnupg`, `.kube` and `.docker` folders, or files that look like credentials: `.env*`, `.npmrc`, `.netrc`, key and certificate files, Terraform variables and state, and names with `credential`, `secret`, `token`, `passw`, `api key` or `kubeconfig` in them. It reads only the paths of commands whose options it knows, so a search pattern or another option's value is never taken for a path. When git can't answer, the line is left out. `sessions --json`, `events --json` and `context --json` never carry it.

---

## How long data is kept

Captured events are removed once they are **100 days** old. That keeps enough for a quarterly review and means anything a secret pattern missed doesn't stay forever. The limit is `retention.days` (at least 7), and `workscribe config set retention.keepForever true` turns removal off.

```bash
workscribe retention                                   # the limit, the oldest day kept, and what the next removal takes
workscribe config set retention.days 180               # keep events longer
workscribe config set retention.keepForever true       # never remove my data
workscribe config set retention.summaryDays 365        # also remove summaries after a year (the default is to keep them)
```

- **It rolls.** Once removal starts, each day's run removes the one day that has just passed the limit, so about 100 days are always kept. A day is removed whole, never half: the cut is at midnight. If you don't run Workscribe for a week, the next run removes the days that expired meanwhile.
- **You are told first.** `workscribe init` says it, and the first command that reads your data after you update prints when removal starts. Nothing is removed for 14 days after that, or until the first day has expired if that is later (for a new install, after 100 days). Reminders follow 14, 10, 5 and 1 day before, once each. `workscribe retention` shows the date any time. You are told again, with another 14 days, if you switch removal back on after keeping everything, set a shorter limit, or come back after more than 14 days away, before removal has started, to events that are already old enough to go (once). A limit you edit in config.json counts as well.
- **Summaries stay.** A summary your agent saved is kept with the day it describes, and `workscribe summary --date` and `workscribe export --date` still show it for a day whose events were removed, with a note saying the activity is gone. Remove them separately with `retention.summaryDays`.
- **What goes with an event:** the files and branches no remaining event refers to, the agent conversations left with no events, alerts older than the limit, and the blocks and threads built from the removed days. Project names are kept: summaries point at them.
- **Removed text leaves the file.** The removal overwrites what it deletes, and `workscribe upgrade` rewrites the database file once the first time, so text from before also leaves it. That rewrite stops capture from writing while it runs, so run it when you aren't working: a command run in that time may not be recorded.
- **Backups age out too.** An automatic backup (`workscribe-*.db`) is removed once the file is older than the limit. A backup taken at an upgrade still holds the events up to that day, so it keeps removed events until it is itself that old: data can be in your backups for up to about twice the limit. Files you put in the backups folder yourself are never touched.
- **If it can't be sure, it removes nothing.** A config file that can't be read, a `retention` setting of the wrong type, or `retention.keepForever` set (also recorded in the database, so a deleted or damaged `config.json` can't undo it) all mean nothing is removed. Removal also waits for the data upgrade to finish, and `workscribe retention` says which step it is waiting for.
- **Not touched:** markdown files from `workscribe export`, copies of the database you made yourself, and anything you sent to a webhook or pasted somewhere.

---

## What gets redacted

Before any event is written to disk, Workscribe strips sensitive patterns from the raw command string:

**Automatically redacted:**
- Bearer tokens (`Bearer <token>`)
- Authorization, API key and cookie headers, and any header whose name ends in token, secret, password, credentials or api key, such as `PRIVATE-TOKEN`, `X-Vault-Token`, `X-Amz-Security-Token` and `X-Auth-Key`
- API keys and tokens from common providers, such as GitHub, GitLab, AWS, Anthropic, OpenAI, Google, npm, Slack and Stripe
- Passwords and tokens passed as flags (`--password`, `--token=…`), and tools' short flags where they mean a password, such as `mysql -p…` (also `mycli` and `mysqlsh`), `7z -p…`, `sshpass -p`, `docker login -p`, `redis-cli -a`, `openssl -k`, `curl -u user:password` and `http -a user:password`, plus `--from-literal=token=…` and `gh secret set --body`
- `password=` in connection strings, passwords in URLs, sensitive environment variables and tokens piped to `--password-stdin`
- Infrastructure and cloud tools (the value only, the rest of the command stays):
  - **vault:** `vault login <token>`, `vault operator unseal <key>` and every value of `vault kv put` or `patch`
  - **aws:** `--secret-access-key`, `--session-token`, `--secret-string`, `ssm put-parameter --value` and `configure set aws_session_token`
  - **az and gcloud:** `az login -p`, `az keyvault secret set --value`, and a secret piped to `gcloud secrets create` or `versions add`
  - **terraform and tofu:** `-var 'token=…'` and the like, `TF_VAR_…=` and `login -token`
  - **kubectl and helm:** every `--from-literal` value of `kubectl create secret`, and `--set` or `--set-string` values for a key named password, pass, token, secret, credentials or api key
  - **ansible:** `-e token=…` and the like, and the plaintext given to `ansible-vault encrypt_string`
  - **containers and curl:** `--creds user:password` (podman, skopeo), `docker login` and `podman login`, and `curl -u TOKEN:`
  - A `token=…` or `secret=…` written in a commit message or note is redacted too, as `password=…` always has been, and so is a value such as `docker run --label token=x`. A `token=true` switch is not.
- Credentials assigned in code, such as `const API_KEY = '…'` or `token: "…"` in a `node -e` or `python3 -c` script: a quoted value of 8 or more characters assigned to a name that ends in key, token, secret, password or similar. A shorter value isn't caught, and a quoted phrase of the same shape in a commit message or note, such as `auth: 'invalid credentials'`, is redacted too. Linear API keys (`lin_api_…`) are redacted wherever they appear.
- JWT tokens
- Private keys
- Slack incoming webhook URLs (`hooks.slack.com/services/...`)

**Written as plain text:** a command that writes a secret, such as `echo "password: …" > values.yaml`, `printf 'token: %s\n' …`, `tee`, `awk`, a here-string, a `sed -i` replacement, a one-line `python3 -c` or `node -e` script, or `echo SECRET > ~/.vault-pass`, has the value removed, and the key, the command and the file stay. Only a writer command is read, so a commit message or a note is not changed. A value of 6 or more characters is taken for a secret, so `echo "password: required"` loses `required`. Not read: a value that is a variable (`$PASSWORD`), a placeholder (`<token>`), `true`, `false` and the like, 5 characters or fewer, anything of a value after its first space, quote or shell separator (`;` `&` `|` `)`), an INI-style `token = value` with no digit or capital letter, or a secret a script file writes. A heredoc body is never stored, so `kubectl apply -f - <<EOF` and `cat > values.yaml <<EOF` are not affected.

**Backups:** before each upgrade a copy of your database is taken, and the newest 3 files named `workscribe-*.db` are kept, none of them older than your [retention limit](#how-long-data-is-kept) (100 days by default). Once the upgrade has removed secrets from your stored events, it removes them from every `.db` copy in `~/.workscribe/backups/` too, and rewrites those files so the old text doesn't stay in them. A backup then holds what your database held, minus the removed secrets: restoring one brings your history back without them. A copy that is locked or in use is retried on a later command, one that isn't a Workscribe database is left alone, and one that can't be written is named in a message once, so you can delete it or fix its permissions. Delete `~/.workscribe/backups/` yourself if you'd rather not keep any.

**Events already stored:** when you update, a data upgrade applies the built-in patterns to the commands and structured fields of your existing events, including notes, then rewrites the database file so the old text doesn't stay in it. Some things can still hold it:

- Copies of the database you made yourself, or kept anywhere but `~/.workscribe/backups/`. The upgrade only reaches the `.db` files in that folder, and nothing prunes a copy outside it, so delete those yourself.
- Saved summaries, which aren't rewritten and stay when their events are [removed](#how-long-data-is-kept). Summaries from older versions weren't always redacted when they were saved.
- An Aider prompt stored by an older version, if it was cut off partway through a secret. A pattern can't recognise part of one.

**Add your own patterns:**

```bash
workscribe config set redact.extra '["MY_INTERNAL_SECRET"]'
```

Your own patterns only apply to new events, not to ones already stored.

Redaction is applied as a regex replace — matched values are replaced with `[REDACTED]` before the command touches the database. Notes and commands sent by IDE integrations are redacted the same way.

**On Windows, a command waits before it is redacted.** PowerShell doesn't start Workscribe for each command; its hook writes the command to a file first, and Workscribe imports it a moment later, which is when it is redacted and stored. That file is in your local app data (`%LOCALAPPDATA%\Workscribe\spool`, never in a synced or roaming folder), each line is encrypted so that only your Windows account can read it, and a command is deleted unread once it is more than 24 hours old, the next time an import runs. The commands you [pause](#pausing-capture) or run in an [excluded](#excluding-directories) folder are never written to it; a command run elsewhere that merely names an excluded folder is, and is dropped when it is imported. In Git Bash that file isn't encrypted, since Git Bash can't encrypt a line. The file isn't part of `workscribe bug-report`, a backup or an export, and a database copy never holds it.

It works from patterns, so an unusual form or an unlisted tool can get through. It also errs towards removing too much, so a command can occasionally lose a harmless word. For sensitive work, use `workscribe pause` (see below), and add anything specific to you with `redact.extra`.

---

## When your activity leaves your machine

**`workscribe summary`, `week` and `export` never send your activity anywhere.** Since 2.0 they use Workscribe's offline template engine, which runs entirely on your machine — there are no AI providers and no API keys.

**The one exception is a webhook you choose.** `summary` and `week` accept `--slack` (the webhook in `integrations.slackWebhook`) and `--webhook <url>`, which post the finished summary text to that URL. Nothing is posted unless you pass one of them, and it goes only to the address you gave. `export` has no such option.

Your activity leaves your machine only when **you ask your coding agent to summarize it with the Workscribe skill**. The agent then reads `workscribe sessions --json` (described below) and sends it to its own model provider, as it does with the rest of your conversation.

**What that JSON contains:** event categories, structured fields, commit subjects, and for each session its repo path, the directory most commands ran in and the names of its project's languages, frameworks and tools and its kind of work.

**For unclassified commands only:** a `hint` — the first 120 characters of the command after redaction — so the agent can describe work that doesn't match a known pattern (e.g. `make deploy`, `terraform apply`).

**Structured fields can echo command arguments:** the normaliser extracts fields such as `ssh` targets, the package run by `npx`, package names (which can be local paths or URLs) and Docker image names. These are redacted like everything else, but they are values you typed.

**Aider prompts:** when an Aider session ends, Workscribe stores your last prompt from Aider's history file in that event's metadata while `capture.includeAiderPrompt` is on (the default), and it's included with the other structured fields. Turn it off to stop capturing it: `workscribe config set capture.includeAiderPrompt false`.

**Never included:**
- Full command strings
- Per-event working directories, IDE file paths or file contents
- Credentials or tokens (redacted before they reach the database; on Windows, after the short wait in the encrypted spool file described above)

---

## JSON output for coding agents

`workscribe sessions --json` and `workscribe events --json` expose the structured data described above — categories, structured fields, unclassified-command hints and commit subjects — plus, for each session, its repo path, the directory most commands ran in, the names of its project's languages, frameworks and tools and its kind of work, and the ids the agent gave the conversations its events came from (never those conversations' folders). They never include full commands, per-event working directories or IDE file paths. `workscribe history` shows your stored, redacted git commands in the terminal, locally; its `--json` has none of them. The output goes wherever you or your tools send it: when a coding-agent skill reads it, it is sent to that agent's model provider.

### The Workscribe agent skill

When you ask your coding agent to summarize your work with the Workscribe skill:

- **What leaves your machine:** the `sessions --json` output above, plus any files the agent chooses to read in your repos for context, go to the agent's model provider (as all of your conversation with that agent does).
- **What's stored locally:** the summary the agent writes is saved in `~/.workscribe/workscribe.db`, after the same secret redaction as captured commands. It's kept in the `summary` table, tied to the events it describes so it survives regrouping. Summaries saved by older versions were copied there before the old `sessions` and `session_summaries` tables were removed (after the upgrade's backup). It's shown by `workscribe summary`, `workscribe context` and the VS Code status bar for that session.
- **What isn't recorded:** the skill's own `workscribe` commands are kept out of your captured activity.

If you need summaries that never leave your machine, don't use the skill — `workscribe summary` runs entirely locally.

---

## Fully offline operation

`workscribe summary`, `week` and `export` never make an external network request for your summary data, unless you pass `--slack` or `--webhook <url>` to `summary` or `week`. Workscribe's only other request is the once-a-day npm registry check for a newer version (it sends nothing about you or your activity, and fails quietly when you're offline). For fully offline operation, don't use the agent skill.

Ollama was supported in 1.x for offline AI-written summaries; it was removed in 2.0 along with the cloud providers. See [Migrating to 2.0](/migrating-to-2).

---

## After uninstalling

`workscribe uninstall` leaves one small file, `~/.workscribe-uninstalled`, holding only when you uninstalled and a random ID. While it is there, nothing is captured, including from terminals, coding agents and editors that were already open, so data you deleted isn't rebuilt (`workscribe status` says capture is off and opens nothing); a command being recorded at the very moment you uninstall can still be written. `workscribe init` removes it. See [uninstall](/commands#workscribe-uninstall) for the one exception, windows opened with an older version.

## Pausing capture

To temporarily stop capturing — for example, when working with sensitive data or sharing your screen:

```bash
workscribe pause
# ... do sensitive work ...
workscribe resume
```

When paused, the shell hook still fires but all events are silently discarded before touching disk.

---

## Excluding directories

To never record anything in a directory — a client's repo, a personal project — while still capturing everything else:

```bash
workscribe exclude ~/work/client
workscribe exclude --list
workscribe exclude --remove ~/work/client
```

From then on, nothing is stored for that directory or anything under it, from any source: the shell hook, the VS Code extension and coding agents. The event is discarded before it touches disk, the same as while paused. The list lives in your config as `capture.excludePaths`, shows in `workscribe status`, and a removal takes effect with the next command.

The PowerShell and Git Bash hooks write each command to a file before Workscribe sees it, so they can't ask the CLI whether a folder is excluded. Whenever your configuration is saved (every `workscribe exclude`, `config set` and `init`), Workscribe also writes the list to `capture-filters.json` in its state folder, and those hooks skip an excluded folder before anything reaches disk. That copy is written on a best-effort basis: if it can't be written, the change to your configuration still succeeds. If you edit `config.json` by hand, or the file is damaged, `workscribe status` says the copy is out of date or can't be read, and `workscribe init` writes it again.

What counts as "in" an excluded directory:
- a command run there, in any subdirectory, or through a symlink to it
- a file a coding agent or the editor saves under it, even when the session started somewhere else
- a command anywhere that names the directory by its full path or with `~` (`cd ~/work/client && npm test`), or runs `git -C` into it
- `workscribe note` there, which saves nothing and says so

**What it doesn't do:**
- **It doesn't delete what was already recorded.** `workscribe exclude` tells you how many earlier events were kept. They stay in your summaries until you remove them, and are removed with the rest after the [retention limit](#how-long-data-is-kept). `workscribe clear --date` removes everything recorded on a day, not just that directory's events.
- **A relative path in a command isn't detected.** `cd client` from the parent directory looks like any other word, so run from a directory that isn't excluded, it is still recorded. Excluding the parent, or working from inside the excluded directory, avoids this.
- **An agent's recap can mention excluded work.** With `capture.agentMessages` on (it is off by default), a recap of a session that also worked somewhere else may describe work in an excluded directory, and so may the description of a command. Leave it off if that matters.
- **It can't cover the home folder or `/`.** Both would stop all capture; use `workscribe pause` for that.

---

## Removing your data

Delete the entire data directory:

```bash
rm -rf ~/.workscribe
```

This removes the database, config, exports and backups. The shell hook in your `~/.zshrc`, `~/.bashrc` or fish `conf.d/workscribe.fish` will still fire but write nothing (it will error silently). To remove the hook, delete the block between `# workscribe:hook:start` and `# workscribe:hook:end` in your shell rc file.
