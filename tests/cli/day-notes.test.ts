import { describe, it, expect } from 'vitest'
import { printRecapsOffHint } from '../../src/cli/day-notes'
import { log } from '../../src/utils/logger'
import type { SessionPayload } from '../../src/ai/types'

const mockLog = log as unknown as Record<string, ReturnType<typeof import('vitest').vi.fn>>

const claudeSession = { id: 1, source: 'claude-code', lastSeenAt: '2026-10-20T10:00:00.000Z', recap: null }
const sessionWith = (agentSessions?: SessionPayload['agentSessions']): SessionPayload => ({
  date: '2026-10-20',
  project: 'api',
  branch: 'main',
  branches: ['main'],
  startTime: '09:00',
  endTime: '10:00',
  durationMinutes: 60,
  events: [],
  commits: [],
  ...(agentSessions === undefined ? {} : { agentSessions }),
})

const printed = () => mockLog.plain.mock.calls.map(([line]) => String(line))

describe('printRecapsOffHint', () => {
  it("says Claude Code's recaps are off, and what turns them on, when a session ran and the setting is off", () => {
    printRecapsOffHint([sessionWith([claudeSession])], { capture: { agentMessages: false } } as never)

    expect(printed().join('\n')).toContain("Claude Code's recaps are off")
    expect(printed().join('\n')).toContain('workscribe config set capture.agentMessages true')
  })

  it('also says it when the config has no capture section at all', () => {
    printRecapsOffHint([sessionWith([claudeSession])], {})

    expect(mockLog.plain).toHaveBeenCalled()
  })

  it('says nothing when the recaps are on', () => {
    printRecapsOffHint([sessionWith([claudeSession])], { capture: { agentMessages: true } } as never)

    expect(mockLog.plain).not.toHaveBeenCalled()
  })

  it('says nothing for a day with no agent session, or only an agent that sends no recaps', () => {
    printRecapsOffHint([sessionWith(), sessionWith([])], {})
    printRecapsOffHint([sessionWith([{ ...claudeSession, source: 'antigravity' }])], {})

    expect(mockLog.plain).not.toHaveBeenCalled()
  })

  it('says it once for a day of several sessions', () => {
    printRecapsOffHint([sessionWith([claudeSession]), sessionWith([{ ...claudeSession, id: 2 }])], {})

    expect(printed().filter((line) => line.includes('recaps are off'))).toHaveLength(1)
  })
})
