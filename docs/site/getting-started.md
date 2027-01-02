---
title: Getting Started
description: Install Workscribe and start capturing your work in under two minutes.
---

# Getting Started

## Requirements

| Dependency | Version |
|---|---|
| Node.js | **22.13 or later** (23.4 or later on Node 23) |
| Shell | zsh, bash, fish, PowerShell 5.1 or 7, or Git Bash |
| OS | macOS, Linux or Windows |

Git isn't required, but without it work is filed under folder names rather than repositories, and no commits are listed.

Check your Node version:

```bash
node --version
```

## Install

```bash
<package-manager> install -g @workscribe/cli
```

> Use the global install flag for your package manager — e.g. `npm install -g`, `yarn global add`, `pnpm add -g`, or `bun add -g`.

**On Windows**, a package manager is the way to install: the `install.sh` script is for macOS and Linux only. Install Node.js 22.13 or later first (the installer from nodejs.org, or a version manager such as nvm-windows), then run the command above in PowerShell. In WSL2 you are running the Linux build, which keeps its own data: see [Windows and WSL](/troubleshooting#windows-and-wsl).

## Initialise

```bash
workscribe init
```

`init` will:
1. Create your data folder (`~/.workscribe/` or the XDG folders — see [Where your data lives](/troubleshooting#where-your-data-lives)) and initialise the local database
2. Detect your shell (zsh, bash or fish; on Windows, PowerShell 5.1 and 7, whichever are installed, or Git Bash with `--shell bash`) and install the capture hook
3. If the shell hook is outdated, prompt you to update it
4. If it finds AI coding tools such as Claude Code or Antigravity, offer to install a session capture hook for each. These prompts default to **no**: answer `y`, or that tool's work isn't captured
5. Offer to install the Workscribe skill into the coding agents it finds (Claude Code, Codex, GitHub Copilot, Cursor)

There's no AI provider or API key to set up — summaries work offline out of the box.

Safe to re-run at any time — updates outdated hooks and skips steps already complete.

After init, activate the hook without restarting your terminal:

```bash
source ~/.zshrc   # or ~/.bashrc; in fish, open a new terminal
```

**On Windows**, open a new PowerShell window: PowerShell loads the hook from your profile when it starts, so commands typed in the window you ran `init` in are not captured. In Git Bash, `source ~/.bashrc` or open a new terminal.

## Verify it's working

```bash
workscribe status
```

You should see `Capture active`. Run a few commands, then check:

```bash
workscribe events
```

Events should appear within seconds of running commands.

## Generate your first summary

```bash
workscribe summary
```

Workscribe groups your captured events into sessions and builds a summary of each with its offline template engine — commits, test and build results, dependencies, notes and more. Nothing leaves your machine.

For a prose summary, ask your coding agent to *"summarize my work today"* — the Workscribe skill reads your sessions, writes the summary and saves it, so `workscribe summary` shows it too. See [Summaries](/summaries).

---

## What gets captured

Every command you run in the terminal is intercepted by the shell hook, filtered, redacted, and stored locally. Workscribe **never** stores:

- File contents, or the text of any edit
- Passwords, tokens, or API keys (stripped before writing to disk)
- Commands you've added to the ignore list

It does record the path of each file you save in your editor or a coding agent edits, with how many lines changed, so it can tell which work touched which file.

See [Privacy & Security](/privacy) for full details.
