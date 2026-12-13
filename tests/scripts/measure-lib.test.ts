import { describe, it, expect } from 'vitest'
import {
  compareToGoal,
  countGitStarts,
  GOALS,
  hookVersionOf,
  percentile,
  processCreations,
  STATUS,
  summarizeSamples,
  // @ts-expect-error the measurement scripts are plain JavaScript modules with no types
} from '../../scripts/measure/lib.mjs'
// @ts-expect-error the measurement scripts are plain JavaScript modules with no types
import { buildReport } from '../../scripts/measure/summarize.mjs'

describe('percentile', () => {
  it('takes the nearest rank, whatever the order of the samples', () => {
    const samples = [50, 10, 40, 20, 30]

    expect(percentile(samples, 0.5)).toBe(30)
    expect(percentile(samples, 0.95)).toBe(50)
    expect(percentile(samples, 0.2)).toBe(10)
  })

  it('is the one sample for one sample, and null for none', () => {
    expect(percentile([7], 0.95)).toBe(7)
    expect(percentile([], 0.95)).toBeNull()
  })
})

describe('summarizeSamples', () => {
  it('gives the count, mean, percentiles and extremes', () => {
    expect(summarizeSamples([1, 2, 3, 4])).toEqual({ count: 4, min: 1, mean: 2.5, p50: 2, p95: 4, max: 4 })
  })

  it('is empty for no samples', () => {
    expect(summarizeSamples([])).toEqual({ count: 0, min: null, mean: null, p50: null, p95: null, max: null })
  })
})

describe('countGitStarts', () => {
  const event = (fields: Record<string, unknown>) => JSON.stringify(fields)

  it('counts the top-level git processes only', () => {
    const trace = [
      event({ event: 'version', sid: 'a-1' }),
      event({ event: 'start', sid: 'a-1', argv: ['git', 'rev-parse'] }),
      event({ event: 'start', sid: 'b-2', argv: ['git', 'remote'] }),
      event({ event: 'start', sid: 'b-2/c-3', argv: ['git', 'helper'] }),
      event({ event: 'child_start', sid: 'b-2' }),
    ].join('\n')

    expect(countGitStarts(trace)).toBe(2)
  })

  it('ignores a blank line and one cut short by a process still writing', () => {
    const trace = [event({ event: 'start', sid: 'a-1' }), '', '{"event":"start","sid":"b-'].join('\n')

    expect(countGitStarts(trace)).toBe(1)
  })

  it('is zero for an empty trace', () => {
    expect(countGitStarts('')).toBe(0)
  })
})

describe('hookVersionOf', () => {
  it('reads the version the hook declares', () => {
    expect(hookVersionOf('# workscribe:hook:start\n# workscribe:hook-version 3\nrest')).toBe(3)
    expect(hookVersionOf('# workscribe:hook-version 2\n')).toBe(2)
  })

  it('is 1 for a hook that declares none', () => {
    expect(hookVersionOf('# nothing here\n')).toBe(1)
  })
})

describe('processCreations', () => {
  it('adds Node, and the git rev-parse a version 2 hook ran before each command', () => {
    expect(processCreations({ gitStarts: 2, hookVersion: 2 })).toEqual({
      measuredGit: 2,
      addedNode: 1,
      addedHook: 1,
      total: 4,
    })
    expect(processCreations({ gitStarts: 2, hookVersion: 3 })).toEqual({
      measuredGit: 2,
      addedNode: 1,
      addedHook: 0,
      total: 3,
    })
  })
})

describe('compareToGoal', () => {
  it('passes at or under a maximum and misses over it', () => {
    expect(compareToGoal(5, GOALS.promptP95Ms)).toBe(STATUS.PASS)
    expect(compareToGoal(5.1, GOALS.promptP95Ms)).toBe(STATUS.MISS)
  })

  it('passes at or over a minimum and misses under it', () => {
    expect(compareToGoal(200, GOALS.ingestPerSecond)).toBe(STATUS.PASS)
    expect(compareToGoal(83, GOALS.ingestPerSecond)).toBe(STATUS.MISS)
  })

  it('only reports a measure with no goal, and says when nothing was measured', () => {
    expect(compareToGoal(120, GOALS.hookP95Ms)).toBe(STATUS.NO_GOAL)
    expect(compareToGoal(null, GOALS.promptP95Ms)).toBe(STATUS.NOT_MEASURED)
  })
})

describe('buildReport', () => {
  const capture = (total: number) => ({
    machine: { platform: 'win32', release: '10.0.26100', cpus: 4, node: 'v22.0.0' },
    hook: { stopPinned: { p50: 130, p95: 150 }, editPinned: { p50: 140, p95: 160 } },
    capture: {
      plain: { timing: { p50: 180, p95: 200 }, processes: { measuredGit: total - 1, addedHook: 0, total } },
      aiSession: { timing: { p50: 210, p95: 230 }, processes: { measuredGit: total, addedHook: 0, total: total + 1 } },
    },
  })
  const sized = (bytes: number, secure: number, direct: number) => ({
    bytes,
    secureStringEncrypt: { mean: secure },
    secureStringDecrypt: { mean: secure * 2 },
    protectedDataEncrypt: { mean: direct },
    protectedDataDecrypt: { mean: direct / 2 },
  })
  const dpapi = (secure: number, direct: number) => ({
    version: '7.4.0',
    defenderRealtimeMonitoring: true,
    historyAvailable: true,
    promptInRepo: { p95: 1.2 },
    promptOutsideRepo: { p95: 0.9 },
    dpapi: {
      small: sized(90, secure, direct),
      large: sized(1000, secure, direct),
    },
    coldLoad: {
      addedByAssemblyOnlyMs: { p50: 9 },
      addedByProtectedDataMs: { p50: 12 },
      addedBySecureStringMs: { p50: 30 },
    },
  })

  it('tells each measure against its goal and recommends the faster DPAPI method', () => {
    const report = buildReport({
      before: capture(4),
      after: capture(3),
      beforeIngest: { recordsPerSecond: 80 },
      afterIngest: { recordsPerSecond: 90 },
      editions: { pwsh7: dpapi(2.5, 0.2), powershell5: null },
    })

    expect(report).toContain('| pwsh 7: time added to the prompt, p95, in a repo | 1.20 ms | ≤ 5 ms | pass |')
    expect(report).toContain(
      'Ingest throughput, after (a Node proxy, no decryption) | 90.00 records/s | ≥ 200 records/s | MISS'
    )
    expect(report).toContain('Processes per command, after (2 git + Node + 0 in the hook) | 3 | ≤ 3 | pass')
    expect(report).toContain(
      'shell-start cost of a first ConvertFrom-SecureString, beyond a first cmdlet, p50 | 30.00 ms | ≤ 20 ms | MISS'
    )
    expect(report).toContain(
      'shell-start cost of loading System.Security, beyond a first cmdlet, p50 | 9.00 ms | ≤ 20 ms | pass'
    )
    expect(report).toContain('pwsh 7: ProtectedData.Protect is faster per record (0.20 ms against 2.50 ms)')
    expect(report).not.toContain('Windows PowerShell 5.1:')
  })

  it('leaves out what was not run', () => {
    const report = buildReport({ before: null, after: capture(3), beforeIngest: null, afterIngest: null, editions: {} })

    expect(report).not.toContain(', before')
    expect(report).toContain('`_hook` Stop, p95, after | 150.00 ms | to be set | no goal set')
    expect(report).toContain('`_hook` Stop, p50, after | 130.00 ms | to be set | no goal set')
  })

  it('shows decrypt costs, which have no goal', () => {
    const report = buildReport({
      before: null,
      after: null,
      beforeIngest: null,
      afterIngest: null,
      editions: { pwsh7: dpapi(2, 0.4), powershell5: null },
    })

    expect(report).toContain('pwsh 7: DPAPI decrypt, ProtectedData, 90 B, mean | 0.20 ms | to be set | no goal set')
  })

  it('warns when the command history could not be read, so the prompt numbers measured nothing', () => {
    const report = buildReport({
      before: null,
      after: capture(3),
      beforeIngest: null,
      afterIngest: null,
      editions: { pwsh7: { ...dpapi(2, 0.4), historyAvailable: false }, powershell5: null },
    })

    expect(report).toContain('WARNING: pwsh 7 could not read the command history')
  })
})
