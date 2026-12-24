import { describe, it, expect, afterAll, vi } from 'vitest'
import { spawnSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { composeGitBashHook } from '../../src/capture/gitbash-hook'
import { syncCaptureFilters } from '../../src/capture/capture-filters'

// What the Git Bash hook adds to a prompt: the time `_workscribe_precmd` takes for a command it records, in a repository,
// with a filters file that names a few folders, p95 over many prompts. The goal (RFC §2) is 5 ms. It starts no process
// (a static test pins that), so this is the builtins' own cost; on Windows, MSYS is slower than Linux, so the number
// there is printed and not gated.
const TEMPLATE = fs.readFileSync(path.join(__dirname, '..', '..', 'shell', 'hook.gitbash'), 'utf-8')
const IS_WINDOWS = process.platform === 'win32'
const GOAL_MS = 5
// A shared CI runner swings by a few milliseconds between runs of the same code, so there the gate is twice the goal
const LIMIT_MS = process.env.CI ? GOAL_MS * 2 : GOAL_MS
const PROMPTS = 300
const WARMUP = 20
vi.setConfig({ testTimeout: 120_000 })

const HAS_BASH =
  spawnSync('bash', ['-c', '(( BASH_VERSINFO[0] > 4 || (BASH_VERSINFO[0] == 4 && BASH_VERSINFO[1] >= 2) ))']).status ===
  0

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workscribe-gitbash-overhead-'))
afterAll(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }))

// The loop below times itself with EPOCHREALTIME, which a bash older than 5 doesn't have (the hook itself works there)
const HAS_CLOCK = spawnSync('bash', ['-c', '[[ -n $EPOCHREALTIME ]]']).status === 0

describe.skipIf(!HAS_BASH || !HAS_CLOCK)('the Git Bash hook overhead', () => {
  it(`adds at most ${GOAL_MS} ms at p95 to a prompt that records a command`, () => {
    const repo = path.join(root, 'repo')
    fs.mkdirSync(path.join(repo, '.git'), { recursive: true })
    fs.writeFileSync(path.join(repo, '.git', 'HEAD'), 'ref: refs/heads/main\n')
    const filtersFile = path.join(root, 'capture-filters.json')
    const excluded = ['one', 'two', 'three', 'four'].map((name) => path.join(root, name))
    syncCaptureFilters(excluded, { filePath: filtersFile, homeDirectory: os.homedir() })
    const hookFile = path.join(root, 'hook.sh')
    fs.writeFileSync(
      hookFile,
      composeGitBashHook(TEMPLATE, {
        node: null,
        script: null,
        spoolDirectory: path.join(root, 'spool'),
        filtersFile,
        pauseFlag: path.join(root, 'paused'),
        uninstalledFlag: path.join(root, 'uninstalled'),
      })
    )
    // The microseconds each precmd takes, one per line; the trap is off so the loop's own commands aren't recorded
    const script = `source '${hookFile}'; cd '${repo}'; _workscribe_precmd; trap - DEBUG
for (( index = 0; index < ${PROMPTS + WARMUP}; index++ )); do
  _workscribe_last_cmd='npm test -- --run src/index.test.ts'
  _workscribe_cmd_start=$(( 10#\${EPOCHREALTIME//[.,]/} / 1000 ))
  before=\${EPOCHREALTIME//[.,]/}
  _workscribe_precmd
  after=\${EPOCHREALTIME//[.,]/}
  echo $(( 10#$after - 10#$before ))
done`
    const child = spawnSync('bash', ['--norc', '-c', script], {
      encoding: 'utf-8',
      env: { ...process.env, HOME: root },
    })
    const microseconds = child.stdout
      .split('\n')
      .filter(Boolean)
      .map(Number)
      .slice(WARMUP)
      .sort((first, second) => first - second)
    const p95 = microseconds[Math.floor(microseconds.length * 0.95)] / 1000
    console.log(
      `bash: precmd p95 ${p95.toFixed(2)} ms, p50 ${(microseconds[microseconds.length >> 1] / 1000).toFixed(2)} ms`
    )

    expect(microseconds).toHaveLength(PROMPTS)
    if (!IS_WINDOWS) expect(p95).toBeLessThan(LIMIT_MS)
  })
})
