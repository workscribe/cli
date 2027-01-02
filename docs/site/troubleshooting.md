---
title: Troubleshooting
description: Common issues and how to fix them.
---

# Troubleshooting

## Capture isn't working

**Check status first:**

```bash
workscribe status
```

**Terminal commands not recorded in zsh or bash (Workscribe 3.0.0 and earlier):** the shell hook those versions installed drops commands in three cases:
- zsh, for anything run inside a git repo
- zsh, everywhere, unless something else in your setup (oh-my-zsh, powerlevel10k, a terminal's shell integration) loads `zsh/datetime`
- bash on macOS, everywhere

`workscribe status` warns about it ("Your zsh hook is from an older version…"). To fix it, update the hook, then open a new terminal:

```bash
workscribe init
```

Accept "Shell hook … is outdated. Update?". Your rc file is backed up first. Commands run before the update weren't recorded and can't be recovered. The fish hook isn't affected.

**Only part of a command line is recorded in bash on macOS or Linux (Workscribe 4.0.0 and earlier):** the bash hook those versions installed records only the last command of a line (`npm test | tail` is stored as `tail`), can record your own `PROMPT_COMMAND` functions, and replaces an existing `DEBUG` trap. Update Workscribe first, since `init` installs the hook that ships with the version you have:

```bash
npm install -g @workscribe/cli@latest
workscribe init
```

Accept "Shell hook … is outdated. Update?", then open a new terminal or `source ~/.bashrc`. Commands already recorded stay as they are.

The hook reads each line from bash's history, and keeps the first 16,000 characters of a very long one. A line you keep out of history (`HISTCONTROL=ignorespace`, `HISTIGNORE`, `set +o history`) is still recorded, but only its first command. Under `HISTCONTROL=ignoredups` or `ignoreboth`, running a line again records only its first command if a different set of its commands ran this time, such as `npm test && git push` once the test passes.

**"Your zsh hook runs …, which no longer exists" (or "The Workscribe file the Claude Code hook runs is gone"):** `workscribe init` pins each hook to the Node.js and the Workscribe file it was run with, so it keeps working when your default Node changes. If you then remove that Node.js version (a version manager clean-up), move or reinstall Workscribe, or run `init` through `npx` (which Workscribe doesn't pin, since its files are cleared), the hook points at a file that isn't there and stays silent: nothing is captured. `workscribe status` names the missing path. Run `workscribe init` from the install you want to keep and accept the update; open a new terminal afterwards. With pnpm or Volta, whose install path holds the package's version, `init` doesn't pin and the hook calls `workscribe` from your PATH.

**"Couldn't delete … (EBUSY)" when uninstalling (Windows):** a folder in use can't be deleted on Windows. Workscribe retries for a moment, then tells you which folder is still held and the command that removes it (`Remove-Item -LiteralPath '<folder>' -Recurse -Force` on Windows, which is a PowerShell command (in `cmd.exe` use `rmdir /s /q "<folder>"`), and `rm -rf '<folder>'` elsewhere). Close what may have a file in it open (an editor, a terminal sitting in that folder, a coding agent, antivirus), then run that command. The other folders are still deleted, and `workscribe uninstall` exits with an error so scripts notice. The one exception is `~/.workscribe/` (the folder holding the alerts signal): it is deleted first, and if it stays locked the database and config folders are left untouched, so that running `workscribe uninstall` again finds the same data. Close what holds `~/.workscribe/`, run `workscribe uninstall` again, and only then remove the package; deleting the other folders by hand first would make a later run look at a different store.

**Bash records a command you never typed, in place of yours (Workscribe 5.0.0):** this happens when another tool adds to `PROMPT_COMMAND` after the Workscribe hook in your `~/.bashrc`. The first line of each new shell can be lost, or every line if the tool turns `PROMPT_COMMAND` into an array. Update Workscribe, run `workscribe init`, accept the hook update, then open a new terminal.

**"An old Chronicle hook … errors at every prompt"** (or `_chronicle_precmd: unknown function: int` in your terminal): Workscribe 0.2.1, from before it was renamed, left a hook in your `~/.zshrc` or `~/.bashrc`. Run `workscribe init` and accept removing it.

If it shows `Capture active` but no events are appearing, the shell hook may not be loaded.

**Reload your shell:**

```bash
source ~/.zshrc   # or ~/.bashrc
```

Then run a command and check:

```bash
workscribe events
```

**Enable debug mode** to see what the capture process is doing:

```bash
WORKSCRIBE_DEBUG=1 workscribe status
cat ~/.workscribe/debug.log
```

---

## Shell hook is not installed

If `workscribe init` didn't detect your shell or the hook is missing:

```bash
workscribe init
```

Re-running init is safe — it skips steps already completed and re-attempts the hook install.

`init` installs the hook for zsh, bash and fish. For any other shell (nushell, for example) there's no hook. You can manually trigger capture:

```bash
workscribe _capture --cmd "your command" --cwd "$PWD" --exit 0
```

**On Windows**, `workscribe init` installs a hook for PowerShell (5.1 and 7) or, with `--shell bash`, for Git Bash. See the next sections if commands aren't captured there.

---

## Windows and WSL

WSL2 runs the Linux build of your tools inside a Linux system with its own home folder, so Workscribe installed in WSL keeps its own database and settings. Workscribe installed on Windows keeps another: its data in `%LOCALAPPDATA%\Workscribe` and its settings in `%APPDATA%\Workscribe` (an install that already keeps its data in `~/.workscribe` or the XDG folders keeps it there). Work you do in a WSL terminal shows only in the WSL install's summary, and work in PowerShell or Git Bash only in the Windows one: they are two separate journals, and nothing merges them. Pointing both at one database over `/mnt/c` isn't supported, because SQLite's file locking isn't reliable there. Install and run `workscribe init` in each place you want captured.

---

## Commands aren't captured in PowerShell (Windows)

Run `workscribe status`: it names what it finds. The usual causes:

- **Constrained Language Mode.** An administrator's policy (AppLocker or WDAC) limits what PowerShell may run, and the hook turns itself off rather than fail at every prompt. `status` says so. Workscribe can't work around the policy; capture in a shell outside it, such as Git Bash.
- **A prompt tool starts after Workscribe.** `oh-my-posh` and `starship` replace PowerShell's prompt, and the hook works by wrapping it. Put their line above the Workscribe block in your profile (`$PROFILE.CurrentUserAllHosts`) and open a new terminal.
- **The execution policy.** With `AllSigned` or `Restricted`, PowerShell won't run your profile's unsigned scripts, the hook among them. Windows PowerShell 5.1 on a Windows client is often on `Restricted` out of the box. `workscribe init` doesn't add the hook to an edition under either policy, because its profile would print an error at every start, and it tells you the fix: `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` in that edition, then `workscribe init` again. On a machine where an administrator sets `AllSigned`, the hook file has to be signed.
- **`status` says the hook isn't installed in your profile.** Run `workscribe init`. It finds each PowerShell edition's profile by asking PowerShell, so a Documents folder that OneDrive moved is handled; if PowerShell doesn't answer within ten seconds, `init` names the edition and skips it. A profile is never touched except for the Workscribe block, and a copy is kept next to it (`profile.ps1.workscribe-backup-…`) before each change.
- **Your profile shows odd characters after editing it by hand.** Windows PowerShell 5.1 saves profiles as UTF-16 when you use `>` or `Out-File`; Workscribe reads and writes the file in whatever it already is, and adds a byte order mark to a UTF-8 file that has none only when the path to the hook has a non-ASCII character in it (Windows PowerShell 5.1 would otherwise read it as the ANSI code page).
- **The commands are captured but late.** A command is imported within a minute of running, by a background process, and by any command that reads (`summary`, `status`, `context`). If `status` says the hook has no Node pinned, only the second happens: run `workscribe init` from a normal install to pin it.

## Claude Code or Antigravity doesn't capture on Windows

`workscribe init` writes each agent's hook in the form of the shell that agent runs it in on Windows. These come from the agents' documentation and have not been checked on every Windows setup.

- **Claude Code** runs a hook in Git Bash, or in PowerShell when Git Bash isn't installed. `init` writes a `shell` field on each Workscribe hook to match: `bash` when it finds Git Bash (through `CLAUDE_CODE_GIT_BASH_PATH`, a Git `bash` on your PATH (not the WSL `bash.exe` in System32), or Git's usual folders), else `powershell`. If you install or remove Git for Windows later, `init` calls the hooks outdated and offers the update (`status` doesn't notice this change, only a missing Node or script); run `workscribe init` again and accept it. A Claude Code version old enough to ignore the `shell` field runs the hook in its own default shell, which may not read the form `init` wrote: update Claude Code.
- **Antigravity** starts a hook through `cmd.exe` on Windows, so its command is a plain quoted path to Node and to Workscribe. A path with a double quote in it (`"`), or a `%` in it, can't be written safely for `cmd.exe`, and a `$` or backtick in a path can't be for Git Bash; install Workscribe where the path has none.
- **There is no `|| true` guard on Windows.** If Node or Workscribe has moved, the agent logs or shows a failing hook until you run `workscribe init` again; `workscribe status` names the missing file.
- **Antigravity events stopped appearing:** run `workscribe status`. A failing hook shows nothing on Antigravity's screen (the failure is only in its log), so capture can stop without any sign.

## Commands aren't captured in Git Bash (Windows)

Run `workscribe status`: it names what it finds. The usual causes:

- **The hook is older than the shell needs.** The Git Bash hook uses bash 4.2 features (Git for Windows ships 5.2). In an older bash it loads and does nothing, silently. Run `bash --version`.
- **`status` says a file the hook starts is missing.** Node or Workscribe moved (a Node version switch, an uninstall). Run `workscribe init` again.
- **The commands are captured but late.** Git Bash writes each command to a file and a background process imports it, at most once a minute; any command that reads (`summary`, `status`, `context`) imports first. If `status` reports lost records, a spool file was full (5 MB) or nothing imported it within 24 hours.
- **A command ran in `/tmp`, `/usr`, `/home` or another folder outside a drive (`/cygdrive/c/…` in Cygwin or MSYS2 counts too).** It is captured with no project, and `workscribe exclude` does not apply to it, so the command is spooled and stored: Git Bash can't turn those paths into Windows ones without starting a process. Work in a folder on a drive, such as `/c/Users/you/project`. Folder names are also compared in the shell's locale, so a folder with capital letters outside ASCII may not match its exclusion in a C locale.
- **Only the last command of a line is captured.** `cd app && npm test` is recorded as `npm test`, as in zsh and bash on macOS and Linux.

## Tab completion isn't working

Completions are a script file that `workscribe init` writes, so upgrading the npm package doesn't update it on its own. If completions stop working or are missing commands after an upgrade, re-run `init`: it rewrites the script every time and never duplicates lines in your rc file.

```bash
workscribe init
source ~/.zshrc   # or ~/.bashrc
```

For fish, open a new terminal instead. To write the script yourself, see [`workscribe completions`](/commands#workscribe-completions).

---

## "My summary shows less than before" or "No activity in <folder>"

`workscribe summary` shows the work of the directory you are in: run inside a project it shows that project, above several projects it shows those. A line under the summary says how many other projects had activity. Run `workscribe summary --all` for the whole day, or `workscribe config set summary.scope all` to make that the default. `--project <name>` shows one project from anywhere.

## "No activity captured for today"

Either no events have been captured yet, or all commands ran were on the ignore list. Check:

```bash
workscribe events
```

If events exist but `workscribe summary` shows nothing, check the date:

```bash
workscribe summary --date $(date +%Y-%m-%d)
```

**One repo never shows up:** check whether its directory is excluded. `workscribe status` lists excluded directories, and `workscribe exclude --list` prints them. A directory above it counts too. Remove it with `workscribe exclude --remove <path>`; capture resumes with the next command, but what happened while it was excluded was never stored and can't be recovered.

---

## Summary looks wrong or generic

**Wrong project name:**
The project name comes from the git remote URL, `package.json`, or folder name. If the folder name doesn't match the repo, set an override:

```bash
workscribe config set projects./full/path/to/repo correct-name
```

**Summary has no heading:**
This shouldn't happen — headings are generated from your data. If you're seeing this, run `workscribe --version` to check your installed version.

**Bullet points are off-topic:**
`workscribe summary` tells Workscribe's own summary, built from your captured activity. If the bullets are off in one your coding agent saved (or one an AI provider wrote in 1.x), you are looking at it with `--agent`:

```bash
workscribe summary --agent
```

Drop the flag to see the template instead. To have the agent write a better one, ask it again — the Workscribe skill replaces the saved summary.

---

## Summary uses bullets instead of AI prose

That's expected: `workscribe summary` always uses the offline template engine, which builds bullets from your captured activity rather than writing prose. For AI-written summaries, ask your coding agent — install the Workscribe skill first:

```bash
workscribe skill install
```

Then, in Claude Code, Codex, GitHub Copilot or Cursor, ask *"summarize my work today"* (or type `/workscribe` in Claude Code). The summary the agent writes is saved, and `workscribe summary --agent` shows it from then on; plain `workscribe summary` keeps telling Workscribe's own.

---

## "AI providers were removed in Workscribe 2.0"

Your config still has AI provider settings from 1.x (`ai.provider`, `ai.apiKey`, `ai.model`, `ai.baseUrl` or `summary.engine`). 2.0 ignores them — summaries use the offline template, and AI-written summaries come from the agent skill. To stop the notice and delete the old settings, including any stored API key:

```bash
workscribe init
```

and answer **yes** when asked to remove the old AI settings. `workscribe config set ai.…` and `config set summary.engine` are refused with the same message. See [Migrating to 2.0](/migrating-to-2).

---

## "Workscribe hasn't finished upgrading your data", or `context` finds nothing

After an update, Workscribe links your earlier activity to its projects once, a couple of seconds at a time whenever you run commands like `status` or `summary`. Everything that reads your work by project waits for that instead of showing earlier days wrongly: `sessions`, `summary`, `export` and the week say so, and `workscribe context` (and so the VS Code status bar) finds nothing until it's done. Run it to the end once:

```bash
workscribe upgrade
```

It backs up your database first, then shows its progress. The Workscribe agent skill asks you before running it.

---

## Saving a summary: "No session matches this key"

The session's `key` came from an earlier `workscribe sessions --json`, and new activity has since regrouped that day (a session's key is its project and the time its thread started). A key from an older Workscribe version may match nothing either. Run `workscribe sessions --json` again and save with the new key. The Workscribe agent skill does this automatically.

---

## Saving a summary: "it can't be typed in here" or "Nothing to save"

`workscribe sessions summary set` reads the summary text from what's sent into it, not from the keyboard. Send it with a heredoc:

```bash
workscribe sessions summary set --key '<key>' <<'EOF'
## my-project (main) — 1h 30m
- What you got done
EOF
```

---

## Saving a summary: "This summary is too long to save"

A saved summary can be at most 8 KB per session. Shorten it — Workscribe summaries are meant to be a few outcome bullets per session.

---

## Webhook not posting

Test your webhook URL directly:

```bash
curl -X POST <your-webhook-url> \
  -H "Content-Type: application/json" \
  -d '{"text":"test"}'
```

If that works but `--slack` doesn't, confirm the webhook is set (output is masked):

```bash
workscribe config get integrations.slackWebhook
# http******** (68 chars)
```

---

## Where your data lives

Installs from before Workscribe used the XDG folders keep everything in `~/.workscribe/`. Fresh installs use:

| What | Where |
|---|---|
| Database, exports, backups | `~/.local/share/workscribe/` (or `$XDG_DATA_HOME/workscribe/`) |
| `config.json` | `~/.config/workscribe/` (or `$XDG_CONFIG_HOME/workscribe/`) |
| Debug log, pause flag | `~/.local/state/workscribe/` (or `$XDG_STATE_HOME/workscribe/`) |
| Everything above, on Windows | `%LOCALAPPDATA%\Workscribe\` (database, exports, backups, debug log, pause flag), and `%APPDATA%\Workscribe\` for `config.json` |

`~/.workscribe/` exists on fresh macOS and Linux installs too, holding only `alerts.pending`, which the shell hook checks (on Windows too, since Git Bash runs the same hook). On Windows, an install whose database is already in `~\.local\share\workscribe\` (or whose `config.json` is in `~\.config\workscribe\`) keeps using those folders. Workscribe treats an install as the older kind only when `~/.workscribe/` has a `workscribe.db` or `config.json`.

**Settings from `init` gone after installing?** Workscribe 2.1 and earlier moved a fresh install to a new, empty database and config in `~/.workscribe/` right after `workscribe init`. If that happened to you, your new activity is in `~/.workscribe/` and Workscribe keeps using it, but the choices you made in `init` are in `~/.config/workscribe/config.json`. Copy that file over `~/.workscribe/config.json`, or run `workscribe init` again. The activity captured before the move is in `~/.local/share/workscribe/workscribe.db`.

---

## `workscribe init` stops and says capture stays off (after an uninstall)

After `workscribe uninstall`, capture stays off until `workscribe init` has finished its setup, so a terminal, agent or editor that was already open can't start writing again against a half-made setup. When `init` can't finish safely it stops with one of these messages and leaves capture off. Fix the cause and run `workscribe init` again; nothing is lost by running it twice.

- **"Couldn't write …capture-filters.json".** The file that tells open shells which folders to skip can't be written. Make its folder writable (check that nothing holds it open and that the disk isn't full).
- **"Couldn't delete what was written to … since the uninstall".** A hook that was already open went on writing after the uninstall, and a file in the spool folder is held open (an antivirus or an open terminal). `init` deletes those files unread, so what ran while capture was off is never stored. Close open terminals, then run `init` again. The same message appears when the spool folder can't be listed (a permission error, or a folder that is locked): give your user access to it again, then run `init` again.
- **"Workscribe was uninstalled while init was running".** An `uninstall` ran in another window while `init` waited for an answer. Run `init` again.

---

## "… is inside OneDrive" when running `workscribe init` (Windows)

Workscribe keeps its database and settings out of OneDrive, because OneDrive would sync and copy them, and a database file being synced can be damaged. `init` stops when your local app data (`%LOCALAPPDATA%`) or roaming app data (`%APPDATA%`) is inside the folder your `ONEDRIVE` environment variable names, which happens when OneDrive backs up your Documents or Desktop and your profile was moved with them.

Move your profile's app data out of OneDrive, then run `workscribe init` again. The check goes by where the folder is, not by whether OneDrive is backing it up, so pausing OneDrive's backup doesn't clear it. A folder with a `OneDrive` folder above it that your environment doesn't name as a OneDrive root only gets a warning; it also follows a junction or link to its destination. Nothing was created before the message.

---

## Database errors

If you see SQLite errors, the database may be corrupted. The safest fix (the paths are for an older install; see [Where your data lives](#where-your-data-lives) for a fresh one):

```bash
# Back up first
cp ~/.workscribe/workscribe.db ~/.workscribe/workscribe.db.bak

# Delete and reinitialise
rm ~/.workscribe/workscribe.db
workscribe status   # triggers reinitialisation
```

This loses captured history but config is unaffected.

---

## "upgrade failed" in `workscribe status`

An update brought a data upgrade that stopped partway. Your data is still usable as it was, and what the upgrade finished is kept. Run it again:

```bash
workscribe upgrade
```

It picks up where it stopped and prints what failed. If it keeps failing, run it with `WORKSCRIBE_DEBUG=1` and attach `~/.workscribe/debug.log` to a bug report (`workscribe bug-report`).

"upgrade check failed" means an upgrade finished but its check found data that didn't carry over. Running it again won't change that: run `workscribe bug-report`, and see below to go back to the backup taken before it.

"Another Workscribe command is backing up your data right now" clears on its own — run `workscribe upgrade` again in a moment.

"Couldn't back up your data" means Workscribe couldn't copy the database to `~/.workscribe/backups/` (often a full disk), so it changed nothing. Free some space and run `workscribe upgrade` again.

## Restoring a backup from before an upgrade

Workscribe copies your database to `~/.workscribe/backups/workscribe-<version>-<time>.db` before the first data upgrade of each version, and keeps the newest 3. To go back to one:

```bash
workscribe pause                     # stop capturing while you swap files
cp ~/.workscribe/workscribe.db ~/.workscribe/workscribe.db.before-restore
cp ~/.workscribe/backups/workscribe-<version>-<time>.db ~/.workscribe/workscribe.db
rm -f ~/.workscribe/workscribe.db-wal ~/.workscribe/workscribe.db-shm
workscribe resume
```

Activity captured after the backup was taken isn't in it. If you're still on the same Workscribe version, the next data command runs the upgrade again on the restored copy.

**Going back to an older version** needs that backup too: once the upgrade has removed the old session tables, Workscribe 2.1 and earlier can't use the database (`undo`, `clear`, the week and `context` stop working). Restore the backup taken before the upgrade, then install the older version.

---

## Uninstalling

Run the uninstall command first — it removes the shell hook from your rc file and the Workscribe skill from your coding agents before the binary is deleted:

```bash
workscribe uninstall
```

Then remove the package:

```bash
# npm
npm uninstall -g @workscribe/cli

# yarn
yarn global remove @workscribe/cli

# pnpm
pnpm remove -g @workscribe/cli

# bun
bun remove -g @workscribe/cli
```

> **Note:** Run `workscribe uninstall` first. npm 7 and later don't run package cleanup scripts, so removing the package on its own leaves the shell hook in your rc file and the agent skill in your coding agents. If that already happened, see the next section.

---

## The Workscribe skill doesn't show up in my coding agent

1. Check what's installed: `workscribe skill status`. If your agent shows **not detected**, install it for that agent anyway with `workscribe skill install --agent <id>` (`claude-code`, `codex`, `copilot` or `cursor`).
2. If it shows **not installed** or **outdated**, run `workscribe skill install`.
3. Restart the agent — most agents only load skills when they start.

In Claude Code the skill appears as `/workscribe`; in other agents, ask in plain language: *"summarize my work today"*.

---

## "A different workscribe skill is already there"

`workscribe skill install` found a `workscribe` folder in the agent's skills folder that Workscribe didn't install (it has no `.workscribe-skill.json` marker) — usually an earlier manual copy. Workscribe leaves it alone so it never overwrites your own work. To replace it with the current version:

```bash
workscribe skill install --force
```

---

## `/workscribe` still shows up after removing the CLI

If you ran `npm uninstall -g @workscribe/cli` without `workscribe uninstall` first, the skill stays in your coding agents and tells them to run a `workscribe` command that no longer exists. Delete the copies Workscribe installed:

```bash
rm -rf ~/.claude/skills/workscribe ~/.agents/skills/workscribe ~/.cursor/skills/workscribe
```

Check each folder first if you've ever added a `workscribe` skill of your own there. Then restart the agent.

---

## Errors after removing Workscribe without `workscribe uninstall`

`npm uninstall -g` (and pnpm or yarn) can't clean up after Workscribe: npm 7 and later don't run package cleanup scripts. If you removed the package without running `workscribe uninstall` first, two leftovers can print errors. The shell hook itself stays silent without the binary, so it isn't one of them.

**`no such file or directory: …/completion.zsh` in every new terminal.** Workscribe 2.0.0 and earlier added a completions line to your rc file that fails once the data folder is deleted. Remove it:

```bash
perl -i -0pe 's/\n?# Workscribe completions\n(?:autoload -Uz compinit && compinit\n)?source "[^"\n]*completion\.(?:zsh|bash)"\n?/\n/g' ~/.zshrc    # or ~/.bashrc
```

**Hook errors in Claude Code on every prompt or tool call.** (Each coding agent's hook lives in its own settings file — Claude Code's is `~/.claude/settings.json`, and `workscribe init`, `status` and `uninstall` handle every agent Workscribe supports, naming the file they touch. If `init` says it couldn't read a settings file, it left the file alone: fix its JSON and run `init` again. Before it writes to an existing settings file it saves a `.workscribe-backup-<time>` copy next to it.) Open `~/.claude/settings.json` and delete the `hooks` entries whose `command` contains `_hook --source claude-code` — under `PostToolUse` and `UserPromptSubmit`. Leave every other hook alone. Antigravity's hook is the `workscribe` entry in `~/.gemini/config/hooks.json` (its commands contain `_hook --source antigravity`); its hooks run before the agent continues, so a hung one slows Antigravity down until its 10-second timeout. Hooks written by Workscribe 2.0.1 and later stay silent once the binary is gone.

**Optional tidy-up: the shell hook block.** It does nothing without the binary, but you can remove it too:

```bash
perl -i -0pe 's/\n?# Workscribe[^\n]*\n# Do not edit[^\n]*\n# workscribe:hook:start.*?# workscribe:hook:end\n?//s' ~/.zshrc    # or ~/.bashrc
```

Then restart your terminal. If Workscribe is still installed, `workscribe uninstall` removes all of this for you — and `workscribe init` updates older completions and Claude Code hooks to the silent versions.
