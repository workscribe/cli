import { describe, it, expect } from 'vitest'
import { ownerKeyOf, partLabelsOf, YOU_KEY } from '../../../../src/ai/engines/template/agent-label'
import { event } from './fixtures'

const byAgent = (
  agentSessionId: number | undefined,
  capturedAt = '2026-10-20T09:00:00.000Z',
  source = 'claude-code'
) => ({
  ...event('testing'),
  source,
  capturedAt,
  ...(agentSessionId === undefined ? {} : { agentSessionId }),
})
const conversation = (id: number, sessionId: string) => ({
  id,
  sessionId,
  source: 'claude-code',
  lastSeenAt: '2026-10-20T10:00:00.000Z',
  recap: null,
})

describe('ownerKeyOf', () => {
  it('names the agent session an agent event belongs to, and "you" for anything else', () => {
    expect(ownerKeyOf(byAgent(3))).toBe('agent:3')
    expect(ownerKeyOf(event('code_edit'))).toBe(YOU_KEY)
    expect(ownerKeyOf({ ...event('testing'), source: 'vscode' })).toBe(YOU_KEY)
    expect(ownerKeyOf({ ...event('testing'), source: 'zsh' })).toBe(YOU_KEY)
  })

  it('keeps the events of an agent that sends no session id together, by the agent', () => {
    expect(ownerKeyOf(byAgent(undefined))).toBe('agent:claude-code')
  })
})

describe('partLabelsOf', () => {
  it("labels an agent session with its name and the first 6 characters of the agent's own session id", () => {
    const labels = partLabelsOf([byAgent(1)], [conversation(1, '7e40d9aa-1111-4222-8333-444455556666')])

    expect(labels.get('agent:1')).toBe('Claude Code (7e40d9)')
  })

  it('labels the developer "You"', () => {
    expect(partLabelsOf([event('code_edit')], []).get(YOU_KEY)).toBe('You')
  })

  it('shows more characters when two sessions share the first six', () => {
    const labels = partLabelsOf(
      [byAgent(1), byAgent(2)],
      [conversation(1, 'abcdef1-aaaa'), conversation(2, 'abcdef2-bbbb')]
    )

    expect(labels.get('agent:1')).toBe('Claude Code (abcdef1)')
    expect(labels.get('agent:2')).toBe('Claude Code (abcdef2)')
  })

  it("labels an agent with no id by 6 hex characters of its first event's time, the same whenever it is asked", () => {
    const events = [byAgent(undefined, '2026-10-20T09:00:00.000Z'), byAgent(undefined, '2026-10-20T10:00:00.000Z')]

    const label = partLabelsOf(events, []).get('agent:claude-code')

    expect(label).toMatch(/^Claude Code \([0-9a-f]{6}\)$/)
    expect(partLabelsOf([...events].reverse(), []).get('agent:claude-code')).toBe(label)
  })

  it('falls back to the time hash for an agent session whose id is not in the payload', () => {
    expect(partLabelsOf([byAgent(9)], []).get('agent:9')).toMatch(/^Claude Code \([0-9a-f]{6}\)$/)
  })

  it('labels an agent that only made a commit, or only said something, as itself, never as you', () => {
    const commits = [{ source: 'claude-code', agentSessionId: 3, committedAt: '2026-10-20T09:00:00.000Z' }]
    const labels = partLabelsOf([], [conversation(3, 'cccccc33'), conversation(4, 'dddddd44')], commits)

    expect(labels.get('agent:3')).toBe('Claude Code (cccccc)')
    expect(labels.get('agent:4')).toBe('Claude Code (dddddd)')
  })

  it('gives the same label to a session on another day', () => {
    const sessions = [conversation(1, '7e40d9aa')]

    expect(partLabelsOf([byAgent(1, '2026-10-21T09:00:00.000Z')], sessions).get('agent:1')).toBe('Claude Code (7e40d9)')
  })
})
