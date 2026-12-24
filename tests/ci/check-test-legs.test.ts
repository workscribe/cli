import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { describe, expect } from 'vitest'
import { itPosixOnly } from '../helpers/posix-only'

const SCRIPT = path.join(__dirname, '..', '..', 'scripts', 'ci', 'check-test-legs.sh')
const WINDOWS_REASON = 'WOR-242: the script runs on the Ubuntu runner, with bash and jq'

interface Job {
  name: string
  conclusion: string | null
  runner_name: string | null
  steps: unknown[]
}

const ranOk = (name: string): Job => ({ name, conclusion: 'success', runner_name: 'GitHub Actions 1', steps: [{}] })
const failed = (name: string): Job => ({ name, conclusion: 'failure', runner_name: 'GitHub Actions 1', steps: [{}] })
const noRunner = (name: string): Job => ({ name, conclusion: 'cancelled', runner_name: null, steps: [] })

function check(jobs: Job[]) {
  const result = spawnSync('bash', [SCRIPT], { input: JSON.stringify(jobs), encoding: 'utf8' })
  return { status: result.status, output: `${result.stdout}${result.stderr}` }
}

const PASSING = [
  ranOk('Test (ubuntu-latest, Node 22)'),
  ranOk('Test (windows-latest, Node 22)'),
  ranOk('Smoke (windows-latest, install to uninstall)'),
]

describe('check-test-legs.sh (WOR-242)', () => {
  itPosixOnly(WINDOWS_REASON, 'passes when every job succeeded', () => {
    expect(check([...PASSING, ranOk('Test (macos-latest, Node 22)')]).status).toBe(0)
  })

  itPosixOnly(WINDOWS_REASON, 'passes a macOS job that never got a runner, and says so', () => {
    const result = check([...PASSING, noRunner('Test (macos-latest, Node 22)')])
    expect(result.status).toBe(0)
    expect(result.output).toContain('::warning::Test (macos-latest, Node 22) never got a runner')
  })

  itPosixOnly(
    WINDOWS_REASON,
    'reads an empty runner name, which the API gives for a job no runner took, as no runner',
    () => {
      const emptyName: Job = { ...noRunner('Test (macos-latest, Node 22)'), runner_name: '' }
      const result = check([...PASSING, emptyName])
      expect(result.status).toBe(0)
      expect(result.output).toContain('never got a runner')
    }
  )

  itPosixOnly(WINDOWS_REASON, 'fails when a macOS job ran and failed', () => {
    const result = check([...PASSING, failed('Test (macos-latest, Node 22)')])
    expect(result.status).toBe(1)
    expect(result.output).toContain('Test (macos-latest, Node 22): failure')
  })

  itPosixOnly(WINDOWS_REASON, 'fails a macOS job cancelled after it started', () => {
    const started: Job = { ...noRunner('Test (macos-latest, Node 22)'), runner_name: 'GitHub Actions 2', steps: [{}] }
    expect(check([...PASSING, started]).status).toBe(1)
  })

  itPosixOnly(WINDOWS_REASON, 'fails when a Windows or Ubuntu job never got a runner', () => {
    expect(check([...PASSING, noRunner('Test (windows-latest, Node lts/*)')]).status).toBe(1)
    expect(check([...PASSING, noRunner('Test (ubuntu-latest, Node lts/*)')]).status).toBe(1)
  })

  itPosixOnly(WINDOWS_REASON, 'fails when the smoke job failed', () => {
    const jobs = [ranOk('Test (ubuntu-latest, Node 22)'), failed('Smoke (windows-latest, install to uninstall)')]
    const result = check(jobs)
    expect(result.status).toBe(1)
    expect(result.output).toContain('Smoke (windows-latest, install to uninstall): failure')
  })

  itPosixOnly(WINDOWS_REASON, 'fails a job that did not finish', () => {
    const unfinished: Job = { ...ranOk('Test (ubuntu-latest, Node 22)'), conclusion: null }
    expect(check([unfinished]).status).toBe(1)
  })

  itPosixOnly(WINDOWS_REASON, 'fails when the run has no test job at all, and ignores the Tests job itself', () => {
    expect(check([]).status).toBe(1)
    expect(check([ranOk('Tests')]).status).toBe(1)
  })
})
