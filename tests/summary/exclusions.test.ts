import { describe, it, expect } from 'vitest'
import { buildExcludedSet, countExcludedEvents } from '../../src/summary/exclusions'
import type { EventPayload, SessionPayload } from '../../src/ai/types'

function session(categories: string[]): SessionPayload {
  const events: EventPayload[] = categories.map((category) => ({
    category,
    metadata: {},
    exitCode: 0,
    durationMs: null,
    branch: null,
    capturedAt: '2026-10-26T09:00:00.000Z',
  }))
  return {
    date: '2026-10-26',
    project: 'api',
    branch: null,
    branches: [],
    startTime: '09:00',
    endTime: '10:00',
    durationMinutes: 60,
    events,
  }
}

describe('countExcludedEvents', () => {
  it('counts each excluded category across sessions', () => {
    const sessions = [session(['exploring', 'shipping', 'linting']), session(['exploring'])]

    expect(countExcludedEvents(sessions, buildExcludedSet())).toEqual(
      new Map([
        ['exploring', 2],
        ['linting', 1],
      ])
    )
  })

  it('counts nothing for a category the user re-included', () => {
    expect(countExcludedEvents([session(['linting'])], buildExcludedSet(['linting'])).size).toBe(0)
  })
})

describe('the events of a deleted or renamed file (WOR-175)', () => {
  it('are left out of the summary by default, and counted for its footer', () => {
    const excluded = buildExcludedSet()

    expect(excluded.has('file_delete')).toBe(true)
    expect(excluded.has('file_rename')).toBe(true)
    expect(
      countExcludedEvents([session(['file_delete', 'file_rename', 'file_delete', 'code_edit'])], excluded)
    ).toEqual(
      new Map([
        ['file_delete', 2],
        ['file_rename', 1],
      ])
    )
  })

  it('can be opted in like any category', () => {
    expect(buildExcludedSet(['file_delete']).has('file_delete')).toBe(false)
  })
})
