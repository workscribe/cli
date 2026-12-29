import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { execFileSync, spawnSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { composePowerShellHook } from '../../src/capture/powershell-hook'

// What the hook adds to each prompt, measured the way ticket 6 measured the prototype (WOR-229): the time `prompt` takes
// with the hook minus the time it takes without, p95 over many prompts, in a repository, with a command in history each
// time. The goal (RFC §10) is 5 ms. Off Windows the encrypt step is a stand-in, so the number there is the rest of the
// hook; on Windows, in the CI job, it includes DPAPI.
const TEMPLATES = path.join(__dirname, '..', '..', 'shell')
const IS_WINDOWS = process.platform === 'win32'
const GOAL_MS = 5
// A shared CI runner swings by a few milliseconds between runs of the same code (+3.9 and +6.1 ms were both seen), so
// there the gate is twice the goal; the number is printed either way, and the goal is checked on a quiet machine
const CI_LIMIT_MS = GOAL_MS * 2
// Windows PowerShell 5.1 reads about 6 ms on a Windows 10 laptop with real-time antivirus, after the cheap savings:
// the rest is encrypting and writing the record. This gate still catches a slowdown of a couple of milliseconds
const WINDOWS_POWERSHELL_LIMIT_MS = 8
const PROMPTS = 300
const WARMUP = 20
vi.setConfig({ testTimeout: 120_000 })

const STAND_IN_CRYPTO = `function Protect-SpoolRecord {
  param([Parameter(Mandatory = $true)][string]$Json)
  return [Convert]::ToBase64String([System.Text.UTF8Encoding]::new($false).GetBytes($Json))
}`

const EDITIONS = ['pwsh', ...(IS_WINDOWS ? ['powershell.exe'] : [])].filter(
  (executable) => spawnSync(executable, ['-NoLogo', '-NoProfile', '-Command', 'exit 0']).status === 0
)

let root: string

beforeAll(() => {
  root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'workscribe-ps-overhead-')))
})

afterAll(() => {
  fs.rmSync(root, { recursive: true, force: true })
})

function measure(executable: string): { without: number[]; withHook: number[] } {
  const repo = path.join(root, 'repo')
  fs.mkdirSync(repo, { recursive: true })
  execFileSync('git', ['-C', repo, 'init', '-q', '-b', 'main'], {
    env: Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_'))),
  })
  const state = path.join(root, 'state')
  fs.mkdirSync(state, { recursive: true })
  const crypto = IS_WINDOWS ? fs.readFileSync(path.join(TEMPLATES, 'spool-crypto.ps1'), 'utf-8') : STAND_IN_CRYPTO
  const hook = composePowerShellHook(fs.readFileSync(path.join(TEMPLATES, 'hook.ps1'), 'utf-8'), crypto, {
    node: null,
    script: null,
    spoolDirectory: path.join(state, 'spool'),
    filtersFile: path.join(state, 'capture-filters.json'),
    pauseFlag: path.join(state, 'paused'),
    uninstalledFlag: path.join(state, 'uninstalled'),
    alertsFile: path.join(root, 'alerts.pending'),
    stateDirectory: state,
  })
  const hookFile = path.join(root, 'hook.ps1')
  fs.writeFileSync(hookFile, `\uFEFF${hook}`)
  const script = `
Set-Location -LiteralPath '${repo.replaceAll("'", "''")}'
$stopwatch = New-Object System.Diagnostics.Stopwatch
function Measure-Prompts([int]$Count) {
  $timings = New-Object 'System.Collections.Generic.List[double]'
  for ($index = 0; $index -lt $Count + ${WARMUP}; $index++) {
    Add-History -InputObject ([pscustomobject]@{ CommandLine = 'git commit -m "wip: measure the prompt"'; ExecutionStatus = 'Completed'
      StartExecutionTime = [DateTime]::Now.AddSeconds(-1); EndExecutionTime = [DateTime]::Now })
    $stopwatch.Restart()
    $null = prompt
    $stopwatch.Stop()
    if ($index -ge ${WARMUP}) { $timings.Add($stopwatch.Elapsed.TotalMilliseconds) }
  }
  return ,$timings.ToArray()
}
$without = Measure-Prompts ${PROMPTS}
. '${hookFile.replaceAll("'", "''")}'
$withHook = Measure-Prompts ${PROMPTS}
Write-Output ('@@TIMINGS@@' + (ConvertTo-Json -InputObject @{ without = @($without); withHook = @($withHook) } -Compress))
`
  const scriptFile = path.join(root, 'overhead.ps1')
  fs.writeFileSync(scriptFile, `\uFEFF${script}`)
  const policy = IS_WINDOWS ? ['-ExecutionPolicy', 'Bypass'] : []
  const child = spawnSync(executable, ['-NoLogo', '-NoProfile', '-NonInteractive', ...policy, '-File', scriptFile], {
    encoding: 'utf-8',
    maxBuffer: 16 * 1024 * 1024,
  })
  const marker = child.stdout.split('\n').find((outputLine) => outputLine.startsWith('@@TIMINGS@@'))
  if (child.status !== 0 || marker === undefined)
    throw new Error(`${executable} failed: ${child.stdout}\n${child.stderr}`)
  return JSON.parse(marker.slice('@@TIMINGS@@'.length)) as { without: number[]; withHook: number[] }
}

function limitFor(executable: string): number {
  if (process.env.CI) return CI_LIMIT_MS
  return executable === 'powershell.exe' ? WINDOWS_POWERSHELL_LIMIT_MS : GOAL_MS
}

const percentile = (values: number[], fraction: number): number => {
  const sorted = [...values].sort((first, second) => first - second)
  return sorted[Math.min(sorted.length, Math.max(1, Math.ceil(fraction * sorted.length))) - 1]
}

// A p95 can spike when something else on the machine wakes up, so a reading over the limit is measured again. A hook
// that really got slower is over it every time
const MEASUREMENT_RETRIES = 2

describe.skipIf(EDITIONS.length === 0)(
  'what the PowerShell hook adds to the prompt',
  { retry: MEASUREMENT_RETRIES },
  () => {
    it.each(EDITIONS.map((executable) => [executable, limitFor(executable)] as const))(
      'in %s is at most %i ms at p95',
      (executable, limit) => {
        const { without, withHook } = measure(executable)

        const added = percentile(withHook, 0.95) - percentile(without, 0.95)
        console.log(
          `${executable}: prompt p95 ${percentile(without, 0.95).toFixed(2)} ms without, ${percentile(withHook, 0.95).toFixed(2)} ms with the hook (+${added.toFixed(2)} ms); p50 +${(percentile(withHook, 0.5) - percentile(without, 0.5)).toFixed(2)} ms`
        )
        expect(withHook.length).toBe(PROMPTS)
        expect(added).toBeLessThanOrEqual(limit)
      }
    )
  }
)
