#!/usr/bin/env node
// Times and counts what a capture costs: the agent hook (`_hook`) and the terminal capture (`_capture`), run as
// the processes they are. Writes JSON; scripts/measure/summarize.mjs turns it into the table of RFC §10.
//
//   node scripts/measure/capture-baseline.mjs --ref <git ref> [--out file] [--runs 50]
//   node scripts/measure/capture-baseline.mjs --root <built checkout> [--out file]   (default: this repo, built)
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { performance } from 'node:perf_hooks'
import { countGitStarts, hookVersionOf, processCreations, summarizeSamples } from './lib.mjs'
import { prepareCheckout, removeCheckout } from './prepare.mjs'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const FIXTURES = path.join(REPO_ROOT, 'tests', 'fixtures', 'agent-hooks', 'claude-code', '2.1.319')
const FIXTURE_HOME = '/Users/dev/api'
const WARMUP_RUNS = 5
const PINNED_FLAGS = ['--disable-warning=ExperimentalWarning']

const args = process.argv.slice(2)
const option = (flag, fallback) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : fallback)
const RUNS = Number(option('--runs', '50'))

function homeEnvironment(home) {
  return {
    HOME: home,
    USERPROFILE: home,
    XDG_DATA_HOME: path.join(home, '.local', 'share'),
    XDG_CONFIG_HOME: path.join(home, '.config'),
    XDG_STATE_HOME: path.join(home, '.local', 'state'),
    LOCALAPPDATA: path.join(home, 'AppData', 'Local'),
    APPDATA: path.join(home, 'AppData', 'Roaming'),
  }
}

/** An empty home folder and a repository in it, so a run touches nothing of the user's. */
function isolatedMachine() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'workscribe-home-'))
  const repo = path.join(home, 'api')
  fs.mkdirSync(repo)
  const environment = { ...process.env, ...homeEnvironment(home), GIT_CONFIG_NOSYSTEM: '1' }
  const git = (...gitArgs) => execFileSync('git', gitArgs, { cwd: repo, env: environment }).toString().trim()
  git('init', '-q')
  git('config', 'user.email', 'measure@example.com')
  git('config', 'user.name', 'Measure')
  git('remote', 'add', 'origin', 'https://github.com/example/api.git')
  fs.writeFileSync(path.join(repo, 'notes.txt'), 'line one\nline two\n')
  git('add', '.')
  git('commit', '-q', '-m', 'first')
  return { home, repo, headSha: git('rev-parse', 'HEAD') }
}

/** Runs `node <flags> <entry> <cliArgs(run)>` after a warm-up, `RUNS` times, and summarizes each run's wall-clock ms. */
function timeProcess({ entry, nodeFlags = [], cliArgs, makeInput, environment, cwd }) {
  const samples = []
  for (let run = 0; run < WARMUP_RUNS + RUNS; run++) {
    const started = performance.now()
    spawnSync(process.execPath, [...nodeFlags, entry, ...cliArgs(run)], {
      input: makeInput ? makeInput(run) : undefined,
      env: environment,
      cwd,
      stdio: ['pipe', 'ignore', 'ignore'],
    })
    const elapsed = performance.now() - started
    if (run >= WARMUP_RUNS) samples.push(elapsed)
  }
  return summarizeSamples(samples)
}

/** The git processes one capture starts, counted from git's own trace. */
function countCaptureGit({ entry, cliArgs, environment, repo, home }) {
  const trace = path.join(home, 'trace2.json')
  fs.rmSync(trace, { force: true })
  spawnSync(process.execPath, [entry, ...cliArgs], {
    env: { ...environment, GIT_TRACE2_EVENT: trace },
    cwd: repo,
    stdio: 'ignore',
  })
  return fs.existsSync(trace) ? countGitStarts(fs.readFileSync(trace, 'utf-8')) : 0
}

// Every payload names a file no earlier one did: an edit of the file just edited is merged into that event, which
// costs less than a new one and would make the variant measured second look faster
let payloadCount = 0

/** A Claude Code hook payload from the fixtures, moved into the temp repo, each with a file name of its own. */
function fixturePayload(name, repo) {
  const text = fs.readFileSync(path.join(FIXTURES, name), 'utf-8')
  const repoInJson = JSON.stringify(repo).slice(1, -1)
  return () => text.replaceAll(FIXTURE_HOME, repoInJson).replaceAll('notes.txt', `notes-${payloadCount++}.txt`)
}

function measureCheckout(root) {
  const entry = path.join(root, 'dist', 'index.js')
  const hookVersion = hookVersionOf(fs.readFileSync(path.join(root, 'shell', 'hook.bash'), 'utf-8'))
  const { home, repo, headSha } = isolatedMachine()
  const environment = { ...process.env, ...homeEnvironment(home) }
  const base = { entry, environment, cwd: repo }

  const hookArgs = (event) => () => ['_hook', '--source', 'claude-code', '--event', event]
  const stop = fixturePayload('stop.json', repo)
  const edit = fixturePayload('edit.json', repo)
  const hook = {
    stop: timeProcess({ ...base, cliArgs: hookArgs('Stop'), makeInput: stop }),
    stopPinned: timeProcess({ ...base, nodeFlags: PINNED_FLAGS, cliArgs: hookArgs('Stop'), makeInput: stop }),
    edit: timeProcess({ ...base, cliArgs: hookArgs('PostToolUse'), makeInput: edit }),
    editPinned: timeProcess({ ...base, nodeFlags: PINNED_FLAGS, cliArgs: hookArgs('PostToolUse'), makeInput: edit }),
  }

  // A version 2 hook sent the SHA from before the command; version 3 sends nothing and the reflog answers
  const gitBefore = hookVersion < 3 ? ['--git-before', headSha] : []
  const captureArgs = (command, extra) => (run) => [
    '_capture',
    '--cmd',
    `${command} --run-${run}`,
    '--cwd',
    repo,
    '--exit',
    '0',
    ...extra,
    ...gitBefore,
  ]
  const capture = {}
  for (const [name, command, extra] of [
    ['plain', 'npm run build', []],
    ['aiSession', 'claude', ['--duration', '60000']],
  ]) {
    const timing = timeProcess({ ...base, cliArgs: captureArgs(command, extra) })
    const gitStarts = countCaptureGit({ ...base, home, repo, cliArgs: captureArgs(command, extra)('count') })
    capture[name] = { timing, gitStarts, processes: processCreations({ gitStarts, hookVersion }) }
  }

  fs.rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  return { hookVersion, hook, capture }
}

const ref = option('--ref')
const root = ref ? prepareCheckout(ref) : path.resolve(option('--root', REPO_ROOT))
let result
try {
  result = {
    ref: ref ?? null,
    commit: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root }).toString().trim(),
    machine: { platform: process.platform, release: os.release(), cpus: os.cpus().length, node: process.version },
    runs: RUNS,
    ...measureCheckout(root),
  }
} finally {
  if (ref) removeCheckout(root)
}
const json = JSON.stringify(result, null, 2)
const out = option('--out')
if (out) fs.writeFileSync(out, json)
else process.stdout.write(`${json}\n`)
