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
import { performance } from 'node:perf_hooks'
import { countGitStarts, hookVersionOf, processCreations, summarizeSamples } from './lib.mjs'
import {
  homeEnvironment,
  isMainModule,
  readOptions,
  removeFolderQuietly,
  REPO_ROOT,
  writeResult,
} from './environment.mjs'
import { measureInCheckout } from './prepare.mjs'

const FIXTURES = path.join(REPO_ROOT, 'tests', 'fixtures', 'agent-hooks', 'claude-code', '2.1.319')
const FIXTURE_HOME = '/Users/dev/api'
const FIXTURE_RECAP_START = 'I made changes'
const EDITED_FILE_TEXT = 'line one\nline two\nline three\nline four\n'
const DEFAULT_RUNS = 50
const WARMUP_RUNS = 5
const PINNED_FLAGS = ['--disable-warning=ExperimentalWarning']
const AI_SESSION_DURATION_MS = 60_000

// Hook calls measured. Each gets a home folder, database and repository of its own, so one never runs on the other's
// leftovers. The edit names a file that exists and that no earlier run edited: an edit of the file just edited merges
// into the previous event, which costs less than a new one
const HOOK_VARIANTS = Object.freeze([
  { name: 'stop', fixture: 'stop.json', event: 'Stop', nodeFlags: [] },
  { name: 'stopPinned', fixture: 'stop.json', event: 'Stop', nodeFlags: PINNED_FLAGS },
  { name: 'edit', fixture: 'edit.json', event: 'PostToolUse', nodeFlags: [] },
  { name: 'editPinned', fixture: 'edit.json', event: 'PostToolUse', nodeFlags: PINNED_FLAGS },
])

// `git status` only reads, which capture treats differently; a build is a command that is kept. A run number makes
// each command text new, so none is dropped as a repeat
const CAPTURE_COMMANDS = Object.freeze([
  { name: 'plain', command: 'npm run build', extraArguments: [] },
  { name: 'aiSession', command: 'claude', extraArguments: ['--duration', String(AI_SESSION_DURATION_MS)] },
])

/** An empty home folder and a repository in it, so a run touches nothing of the user's. */
function isolatedMachine() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'workscribe-home-'))
  const repo = path.join(home, 'api')
  fs.mkdirSync(repo)
  const gitEnvironment = { ...process.env, ...homeEnvironment(home), GIT_CONFIG_NOSYSTEM: '1' }
  const git = (...gitArguments) =>
    execFileSync('git', gitArguments, { cwd: repo, env: gitEnvironment }).toString().trim()
  git('init', '-q')
  git('config', 'user.email', 'measure@example.com')
  git('config', 'user.name', 'Measure')
  git('remote', 'add', 'origin', 'https://github.com/example/api.git')
  fs.writeFileSync(path.join(repo, 'notes.txt'), 'line one\nline two\n')
  git('add', '.')
  git('commit', '-q', '-m', 'first')
  return {
    home,
    repo,
    headSha: git('rev-parse', 'HEAD'),
    captureEnvironment: { ...process.env, ...homeEnvironment(home) },
  }
}

/** A Claude Code hook payload from the fixtures, moved into the repo and made new for run number `run`. */
function hookPayload({ fixture, repo, run }) {
  const repoInJson = JSON.stringify(repo).slice(1, -1)
  const text = fs.readFileSync(path.join(FIXTURES, fixture), 'utf-8').replaceAll(FIXTURE_HOME, repoInJson)
  if (fixture === 'edit.json') {
    const fileName = `notes-${run}.txt`
    fs.writeFileSync(path.join(repo, fileName), EDITED_FILE_TEXT)
    return text.replaceAll('notes.txt', fileName)
  }
  return text.replace(FIXTURE_RECAP_START, `${FIXTURE_RECAP_START} (run ${run})`)
}

/** Runs `node <flags> <entry> <arguments(run)>` after a warm-up, `runs` times; each run's wall-clock ms, summarized. */
function timeProcess({ entry, nodeFlags = [], argumentsOf, inputOf, environment, workDirectory, runs }) {
  const samples = []
  for (let run = 0; run < WARMUP_RUNS + runs; run++) {
    const input = inputOf?.(run) // Made before the clock starts: writing a payload's file is not part of the hook
    const started = performance.now()
    spawnSync(process.execPath, [...nodeFlags, entry, ...argumentsOf(run)], {
      input,
      env: environment,
      cwd: workDirectory,
      stdio: ['pipe', 'ignore', 'ignore'],
    })
    const elapsed = performance.now() - started
    if (run >= WARMUP_RUNS) samples.push(elapsed)
  }
  return summarizeSamples(samples)
}

/** The git processes one capture starts, counted from git's own trace. */
function countCaptureGit({ entry, captureArguments, machine }) {
  const trace = path.join(machine.home, 'trace2.json')
  fs.rmSync(trace, { force: true })
  spawnSync(process.execPath, [entry, ...captureArguments], {
    env: { ...machine.captureEnvironment, GIT_TRACE2_EVENT: trace },
    cwd: machine.repo,
    stdio: 'ignore',
  })
  return fs.existsSync(trace) ? countGitStarts(fs.readFileSync(trace, 'utf-8')) : 0
}

function measureHooks({ entry, runs }) {
  const hook = {}
  for (const variant of HOOK_VARIANTS) {
    const machine = isolatedMachine()
    hook[variant.name] = timeProcess({
      entry,
      runs,
      nodeFlags: variant.nodeFlags,
      argumentsOf: () => ['_hook', '--source', 'claude-code', '--event', variant.event],
      inputOf: (run) => hookPayload({ fixture: variant.fixture, repo: machine.repo, run }),
      environment: machine.captureEnvironment,
      workDirectory: machine.repo,
    })
    removeFolderQuietly(machine.home)
  }
  return hook
}

function measureCaptures({ entry, runs, hookVersion }) {
  const capture = {}
  for (const { name, command, extraArguments } of CAPTURE_COMMANDS) {
    const machine = isolatedMachine()
    // A version 2 hook sent the SHA from before the command; version 3 sends nothing and the reflog answers
    const gitBefore = hookVersion < 3 ? ['--git-before', machine.headSha] : []
    const captureArgumentsOf = (run) => [
      '_capture',
      ...['--cmd', `${command} --run-${run}`, '--cwd', machine.repo, '--exit', '0'],
      ...extraArguments,
      ...gitBefore,
    ]
    const timing = timeProcess({
      entry,
      runs,
      argumentsOf: captureArgumentsOf,
      environment: machine.captureEnvironment,
      workDirectory: machine.repo,
    })
    const gitStarts = countCaptureGit({ entry, captureArguments: captureArgumentsOf('count'), machine })
    capture[name] = { timing, gitStarts, processes: processCreations({ gitStarts, hookVersion }) }
    removeFolderQuietly(machine.home)
  }
  return capture
}

function measureCapture({ root, runs }) {
  const entry = path.join(root, 'dist', 'index.js')
  const hookVersion = hookVersionOf(fs.readFileSync(path.join(root, 'shell', 'hook.bash'), 'utf-8'))
  return {
    hookVersion,
    hook: measureHooks({ entry, runs }),
    capture: measureCaptures({ entry, runs, hookVersion }),
  }
}

function main() {
  const options = readOptions(process.argv.slice(2))
  const runs = options.getNumber('--runs', DEFAULT_RUNS)
  writeResult(
    measureInCheckout(options, (root) => ({ runs, ...measureCapture({ root, runs }) })),
    options.get('--out')
  )
}

if (isMainModule(import.meta.url)) main()
