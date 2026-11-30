import { describe, it, expect } from 'vitest'
import { partLabelsOf } from '../../../../src/ai/engines/template/agent-label'
import { partsOf, type BranchWork } from '../../../../src/ai/engines/template/session-parts'
import { commit, event } from './fixtures'

const agent = (category: string, agentSessionId: number | undefined, metadata = {}, exitCode: number | null = 0) => ({
  ...event(category, metadata, exitCode),
  source: 'claude-code',
  ...(agentSessionId === undefined ? {} : { agentSessionId }),
})
const conversation = (id: number, sessionId: string) => ({
  id,
  sessionId,
  source: 'claude-code',
  lastSeenAt: '2026-10-20T10:00:00.000Z',
  recap: null,
})
const SESSIONS = [conversation(1, 'aaaaaa11'), conversation(2, 'bbbbbb22')]

function workOf(events: ReturnType<typeof event>[], overrides: Partial<BranchWork> = {}): BranchWork {
  return {
    all: events,
    included: events,
    commits: [],
    moves: [],
    recaps: new Map(),
    labels: partLabelsOf(events, SESSIONS),
    ...overrides,
  }
}

describe('partsOf', () => {
  it('tells each agent session and the developer apart, agents first in the order they started, "You" last', () => {
    const events = [event('testing', {}, 1), agent('testing', 2), agent('building', 1)]

    expect(partsOf(workOf(events)).map((part) => part.label)).toEqual([
      'Claude Code (bbbbbb)',
      'Claude Code (aaaaaa)',
      'You',
    ])
  })

  it("tells outcomes by the part that ran them: one agent's passing tests are not another's failing ones", () => {
    const events = [agent('testing', 1, {}, 0), agent('testing', 2, {}, 1)]

    expect(partsOf(workOf(events))).toEqual([
      { label: 'Claude Code (aaaaaa)', bullets: ['Tests passing'] },
      { label: 'Claude Code (bbbbbb)', bullets: ['Tests failing'] },
    ])
  })

  it('gives a commit to the session of its capture, and to "You" when no agent made it', () => {
    const commits = [
      { ...commit('feat: by the agent'), source: 'claude-code', agentSessionId: 2 },
      commit('feat: by hand'),
    ]
    const events = [agent('testing', 2), event('shipping')]

    expect(partsOf(workOf(events, { commits }))).toEqual([
      { label: 'Claude Code (bbbbbb)', bullets: ['Committed: feat: by the agent', 'Tests passing'] },
      { label: 'You', bullets: ['Committed: feat: by hand'] },
    ])
  })

  it('names every edited file under whoever changed it', () => {
    const edit = (filePath: string, source?: string, agentSessionId?: number) => ({
      ...event('code_edit', { linesAdded: 3, linesRemoved: 1 }),
      changedPath: filePath,
      ...(source === undefined ? {} : { source, agentSessionId }),
    })

    expect(partsOf(workOf([edit('src/a.ts', 'claude-code', 1), edit('README.md')]))).toEqual([
      { label: 'Claude Code (aaaaaa)', bullets: ['Changed src/a.ts (+3 −1)'] },
      { label: 'You', bullets: ['Changed README.md (+3 −1)'] },
    ])
  })

  it('tells what was read, the scripts, the moves and the recaps of a part in order', () => {
    const read = { ...agent('exploring', 1), reads: ['src/a.ts'] }
    const moves = [{ line: 'Created feat/x from main', event: agent('versioning', 1) }]
    const recaps = new Map([['agent:1', ['Claude Code: Added reading']]])

    expect(partsOf(workOf([read], { moves, recaps }))).toEqual([
      {
        label: 'Claude Code (aaaaaa)',
        bullets: ['Read src/a.ts', 'Created feat/x from main', 'Claude Code: Added reading'],
      },
    ])
  })

  it('gives a move with no event of its own, a stash nobody restored, to "You"', () => {
    const moves = [{ line: 'Left changes stashed (git stash)', event: null }]

    expect(partsOf(workOf([agent('testing', 1)], { moves }))).toEqual([
      { label: 'Claude Code (aaaaaa)', bullets: ['Tests passing'] },
      { label: 'You', bullets: ['Left changes stashed (git stash)'] },
    ])
  })

  it('names an agent that sends no session id by the agent and a hash of its first event', () => {
    const [part] = partsOf(workOf([agent('testing', undefined)]))

    expect(part.label).toMatch(/^Claude Code \([0-9a-f]{6}\)$/)
  })

  it('never calls an agent "You" when only something it left is told and no label was made for it', () => {
    const commits = [{ ...commit('feat: x'), source: 'claude-code', agentSessionId: 9 }]

    expect(partsOf(workOf([], { commits, labels: new Map([['you', 'You']]) }))).toEqual([
      { label: 'An agent', bullets: ['Committed: feat: x'] },
    ])
  })

  it('leaves out a part with nothing to tell', () => {
    expect(partsOf(workOf([event('exploring')], { included: [] }))).toEqual([])
  })

  it('tells reads from every event, though the story leaves exploring out of what it counts', () => {
    const read = { ...event('exploring'), reads: ['src/a.ts'] }

    expect(partsOf(workOf([read], { included: [] }))).toEqual([{ label: 'You', bullets: ['Read src/a.ts'] }])
  })
})
