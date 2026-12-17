# Capture measurements (WOR-229)

The numbers behind RFC §10: what a capture costs on Windows, and which DPAPI method is cheaper. Everything here is for
measuring; nothing is part of the CLI.

## Run it

You need Node 22, git, and PowerShell: pwsh 7, Windows PowerShell 5.1, or both (each gets its own numbers). On the
machine you want to measure, ideally Windows 11 with Defender on and nothing else busy:

```powershell
git clone https://github.com/workscribe/cli.git ; cd cli ; npm ci
pwsh -File scripts/measure/run.ps1            # or: powershell -ExecutionPolicy Bypass -File scripts\measure\run.ps1
```

It builds two checkouts in temporary worktrees (the commit before hook version 3, `ddfcdbe^`, and `HEAD`), measures
them, and prints a table. Pick other commits with `-Before <ref>` and `-After <ref>`. Results go to
`measurements/<timestamp>/` (git-ignored): one JSON file per measurement and `report.md`.

On GitHub: Actions → "Measure capture on Windows" → Run workflow. That is a Windows Server runner, a first set of
numbers; the report is in the run's summary and the JSON in its artifact.

## What each piece measures

| File | Measures |
|---|---|
| `capture-baseline.mjs` | `_hook` (Stop and an edit, plain and pinned `node --disable-warning`), `_capture` (a command and an AI-session command): wall-clock p50/p95 over 50 runs after 5 warm-up runs, in an empty home folder; git processes per capture from `GIT_TRACE2_EVENT` |
| `ingest-throughput.mjs` | Records per second `captureCommand` writes in one process: a ceiling for a Node ingest, without decryption (a proxy until `_ingest` exists) |
| `prompt-and-dpapi.ps1` | A prototype in-process hook's time per prompt, DPAPI per record (`ConvertFrom-SecureString` against `ProtectedData.Protect`, encrypt and decrypt) and what each adds to shell start in a fresh process |
| `decrypt-from-node.mjs` | What the import pays to decrypt (WOR-236): Node starting Windows PowerShell with a batch of 1, 50 and 500 DPAPI-encrypted records, p50 and p95 over a cold start each. Windows only. Sets how long a command that reads may wait for the decrypt (`READ_COMMAND_DECRYPT_TIMEOUT_MS`, 1.5 s until measured); the JSON is in the results folder, not yet in `report.md` |
| `summarize.mjs` | The table: value, goal and result per RFC §10 row |

You can run the Node parts alone on any OS: `node scripts/measure/capture-baseline.mjs --root . --runs 20` (after
`npm run build`).

## Reading it

- **Processes per capture** is the git processes git itself reports, plus one for Node and, for a hook older than
  version 3, the `git rev-parse` the hook ran before every command (read from the hook's version, not measured). The
  PowerShell hook is not built yet, so its own processes are not counted. Git's trace sees the top-level git only: on
  Windows `git.exe` may start another git behind it, so on Windows this is a lower bound.
- **The captured commands** are `npm run build --run-N` and `claude --run-N --duration 60000`, not `git status`:
  a read-only command is treated differently, and a run number makes every command new so none is dropped as a repeat.
  Each hook and capture variant runs in a home folder and repository of its own.
- **Prompt overhead** is a prototype of what the hook will do, not the hook.
- **Misses are results.** A row that says MISS is what the RFC's gate is for.
