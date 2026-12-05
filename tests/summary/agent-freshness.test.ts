import { describe, it, expect } from 'vitest'
import { freshnessOf, withFreshness } from '../../src/summary/agent-freshness'

const SAVED_AT = '2026-10-28T10:00:00.000Z'

const event = (capturedAt: string, metadata: string | null = null) => ({ captured_at: capturedAt, metadata })

describe('freshnessOf', () => {
  it('counts the events after the summary was saved, and when the latest happened', () => {
    const events = [
      event('2026-10-28T09:00:00.000Z'),
      event('2026-10-28T11:00:00.000Z'),
      event('2026-10-28T15:30:00.000Z'),
    ]

    expect(freshnessOf(events, SAVED_AT)).toEqual({ newerEvents: 2, lastNewerAt: '2026-10-28T15:30:00.000Z' })
  })

  it('counts a repeated edit merged into an earlier event, which keeps its own time', () => {
    const merged = event('2026-10-28T09:00:00.000Z', JSON.stringify({ lastEditAt: '2026-10-28T12:00:00.000Z' }))

    expect(freshnessOf([merged], SAVED_AT)).toEqual({ newerEvents: 1, lastNewerAt: '2026-10-28T12:00:00.000Z' })
  })

  it('counts nothing for a merged edit that stopped before the summary was saved', () => {
    const merged = event('2026-10-28T08:00:00.000Z', JSON.stringify({ lastEditAt: '2026-10-28T09:00:00.000Z' }))

    expect(freshnessOf([merged], SAVED_AT)).toEqual({ newerEvents: 0, lastNewerAt: null })
  })

  it('does not count an event at the very moment the summary was saved', () => {
    expect(freshnessOf([event(SAVED_AT)], SAVED_AT).newerEvents).toBe(0)
  })

  it('reads damaged metadata as an event with only its own time', () => {
    expect(freshnessOf([event('2026-10-28T11:00:00.000Z', '{not json')], SAVED_AT).newerEvents).toBe(1)
    expect(freshnessOf([event('2026-10-28T09:00:00.000Z', '{"lastEditAt":42}')], SAVED_AT).newerEvents).toBe(0)
  })

  it('is up to date for a thread with no events', () => {
    expect(freshnessOf([], SAVED_AT)).toEqual({ newerEvents: 0, lastNewerAt: null })
  })
})

describe('withFreshness', () => {
  it('is null when nothing was saved', () => {
    expect(withFreshness(null, [event('2026-10-28T11:00:00.000Z')])).toBeNull()
  })

  it('adds the work after the summary to it, measured from when it was saved', () => {
    const saved = { text: '- Done', fromSkill: true, createdAt: SAVED_AT }

    expect(withFreshness(saved, [event('2026-10-28T11:00:00.000Z')])).toEqual({
      ...saved,
      newerEvents: 1,
      lastNewerAt: '2026-10-28T11:00:00.000Z',
    })
  })
})
