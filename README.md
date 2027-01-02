# Workscribe

[![npm version](https://img.shields.io/npm/v/@workscribe/cli)](https://www.npmjs.com/package/@workscribe/cli)
[![npm downloads](https://img.shields.io/npm/dw/@workscribe/cli)](https://www.npmjs.com/package/@workscribe/cli)
[![license](https://img.shields.io/npm/l/@workscribe/cli)](https://www.npmjs.com/package/@workscribe/cli)

> Your work, automatically documented.

[Workscribe](https://workscribe.co) is a CLI tool that passively captures your terminal activity and transforms it into readable daily work summaries — without you having to write anything.

```
$ workscribe summary

## api-service
### main
Claude Code (7e40d9):
- Committed: fix token expiry check (385100a)
- Tests now passing
### feature/auth
Claude Code (7e40d9):
- Committed: add JWT validation middleware (c41e9d2)
- Added dependencies: bcrypt, jsonwebtoken
- Pushed to origin/feature/auth
You:
- Changed README.md (+4 −1)

## infrastructure
- Note: staging was flaky after the compose upgrade
- Build passing
```

Want prose instead? Ask your coding agent to *"summarize my work today"* — see [Summaries](#summaries).

**[Full documentation →](https://workscribe.mintlify.site)** — commands, configuration, summaries, troubleshooting. This README covers getting started; everything else lives there and is kept current as the product changes.

## How it works

A shell hook captures every command you run. At the end of the day, `workscribe summary` groups your activity into work sessions and turns them into a summary with its offline template engine — no AI provider, no API key, nothing sent anywhere.

For AI-written prose, ask the coding agent you already use (Claude Code, Codex, GitHub Copilot or Cursor) to *"summarize my work today"*. The Workscribe agent skill reads your sessions and writes the summary — install it with `workscribe skill install`.

```
shell hook → capture → SQLite → session grouper → template engine → markdown
                                               ↘ agent skill (your coding agent) → prose summary
```

## Requirements

| Dependency | Version | Notes |
|---|---|---|
| Node.js | **22.13 or later** | Uses the built-in `node:sqlite` module, which needs no flag from Node 22.13 (23.4 on Node 23) |
| Shell | zsh, bash, fish, PowerShell 5.1 or 7, or Git Bash | `workscribe init` appends the hook to `~/.zshrc` or `~/.bashrc`, adds `~/.config/fish/conf.d/workscribe.fish` for fish, or adds a block to your PowerShell profile on Windows |
| OS | macOS, Linux or Windows | On Windows, install with npm and run `workscribe init` in PowerShell or Git Bash. WSL2 runs the Linux build with its own, separate journal. |

> Check your version: `node --version`

## Install

```bash
<package-manager> install -g @workscribe/cli
workscribe init
source ~/.zshrc   # or ~/.bashrc; in fish, open a new terminal
```

> Use the global install flag for your package manager — e.g. `npm install -g`, `yarn global add`, `pnpm add -g`, or `bun add -g`.

**On Windows**, `source` doesn't apply: open a new PowerShell window, which loads the hook from your profile (in Git Bash, `source ~/.bashrc` or open a new terminal). Commands run in the window you ran `init` in are not captured.

`workscribe init` installs the shell hook, offers to install a session capture hook for each coding agent it detects (Claude Code, Antigravity), and offers to install the Workscribe skill into the coding agents it finds. Safe to re-run — updates outdated hooks and skips steps already complete.

## Also capturing in your editor?

The [Workscribe VS Code extension](https://marketplace.visualstudio.com/items?itemName=workscribe.workscribe) feeds file saves, debug sessions, and test/build runs into the same summary — activity pure terminal capture misses entirely. It also adds a status bar item that surfaces the last summary for a file you haven't touched in 24+ hours. Uses this CLI under the hood; no separate setup beyond installing it.

## Uninstalling

If the CLI is still installed:

```bash
workscribe uninstall        # removes shell hooks and the agent skill, optionally deletes local data
npm uninstall -g @workscribe/cli   # run after — npm doesn't run Workscribe's cleanup itself
```

If you've already removed the binary and still see `_workscribe_precmd` errors in your terminal, remove the hook block manually:

1. Open `~/.zshrc` (or `~/.bashrc`)
2. Delete everything between `# workscribe:hook:start` and `# workscribe:hook:end` (inclusive)
3. Run `source ~/.zshrc` or restart your terminal

In fish, delete `~/.config/fish/conf.d/workscribe.fish` and open a new terminal.

## Summaries

`workscribe summary`, `week` and `export` use a built-in template engine: deterministic, instant and fully offline. There's nothing to configure.

For AI-written summaries, use the coding agent you already have. `workscribe skill install` adds the Workscribe skill to Claude Code, Codex, GitHub Copilot and Cursor; then ask the agent to *"summarize my work today"* (or type `/workscribe` in Claude Code). Summaries the agent writes are saved, so `workscribe summary` and the VS Code status bar show them too.

**[How summaries work →](https://workscribe.mintlify.site/summaries)** · **Upgrading from 1.x?** AI providers were removed in 2.0 — see the **[migration guide →](https://workscribe.mintlify.site/migrating-to-2)**

## Commands

A few of the most common:

| Command | Description |
|---|---|
| `workscribe summary` | Generate today's work summary |
| `workscribe week` | Generate this week's digest |
| `workscribe status` | Check capture is active and show event counts |
| `workscribe config` | View or update configuration |

**[Full command reference →](https://workscribe.mintlify.site/commands)** — every command and every flag.

## Privacy

- All captured activity data is stored locally on your machine — nothing is written anywhere else
- Credentials are redacted before any event is written to disk (tokens, API keys, passwords, JWTs)
- `workscribe summary`, `week` and `export` never send your activity anywhere — the template engine runs entirely on your machine
- The agent skill is the one exception, and only when you ask your coding agent for a summary: the agent sends the session data it reads to its own model provider
- Workscribe sends no usage data or analytics. Its one request of its own is a once-a-day npm registry check for a newer version, which carries nothing about you or your activity

**[Full privacy & security details →](https://workscribe.mintlify.site/privacy)**

## Configuration

```bash
workscribe config set session.idleTimeout 20
workscribe config set integrations.slackWebhook https://hooks.slack.com/services/...
workscribe summary --slack
```

**[Full configuration reference →](https://workscribe.mintlify.site/configuration)** — every key, Slack setup, webhooks, and more.

## Debug mode

If capture isn't working, set `WORKSCRIBE_DEBUG=1` to write errors to `~/.workscribe/debug.log`:

```bash
WORKSCRIBE_DEBUG=1 workscribe status
```

**[Troubleshooting →](https://workscribe.mintlify.site/troubleshooting)**

## License

MIT
