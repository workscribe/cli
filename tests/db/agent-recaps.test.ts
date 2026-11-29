import { describe, it, expect, vi } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { applyMigrations } from '../../src/db/migrate'
import { MIGRATIONS } from '../../src/db/migrations'
import { insertEventRecord, type NewEvent } from '../../src/db/event-writer'
import {
  MAX_RECAPS_PER_SESSION,
  clearAgentMessages,
  deleteEmptyAgentSessions,
  getAgentSessionsOfEvents,
  pruneOrphanRecaps,
  recordAgentMessage,
} from '../../src/db/agent-sessions'
import { deleteEventRows } from '../../src/db/event-delete'

// Migration 006 normalises stored events using the user's config — keep it off the real one
vi.mock('../../src/config', () => ({ readConfig: vi.fn(() => ({ capture: { aiTools: true } })) }))
vi.mock('../../src/profiles/loader', () => ({ getActiveProfileRules: vi.fn(() => []) }))

const CONVERSATION = { source: 'claude-code', sessionId: 'conversation-1' }

// Local calendar times, so "the same day" means the same thing wherever the tests run
const localTimeIso = (day: number, hour: number, minute = 0, second = 0) =>
  new Date(2026, 9, day, hour, minute, second).toISOString()

function database(): DatabaseSync {
  const db = new DatabaseSync(':memory:')
  db.exec('PRAGMA foreign_keys = ON')
  applyMigrations(db, MIGRATIONS)
  return db
}

function event(capturedAt: string, overrides: Partial<NewEvent> = {}): NewEvent {
  return {
    captured_at: capturedAt,
    command: 'npm test',
    cwd: '/code/api',
    exit_code: 0,
    duration_ms: 10,
    repo_name: 'api',
    branch: 'main',
    category: 'testing',
    metadata: null,
    source: 'claude-code',
    file_path: null,
    agentSession: CONVERSATION,
    ...overrides,
  }
}

const recap = (text: string, capturedAt: string) => ({ ...CONVERSATION, kind: 'recap' as const, text, capturedAt })
const rows = (db: DatabaseSync) =>
  db.prepare('SELECT captured_at AS capturedAt, text FROM agent_recaps ORDER BY captured_at, id').all() as {
    capturedAt: string
    text: string
  }[]
const latest = (db: DatabaseSync) =>
  (db.prepare('SELECT recap FROM agent_sessions').get() as { recap: string | null } | undefined)?.recap

describe('recordAgentMessage: every turn is kept', () => {
  it("keeps each turn's recap with its time, and the latest in the session's column", () => {
    const db = database()
    insertEventRecord(db, event(localTimeIso(2, 9)))

    recordAgentMessage(db, recap('First turn', localTimeIso(2, 9, 5)))
    recordAgentMessage(db, recap('Second turn', localTimeIso(2, 10)))

    expect(rows(db)).toEqual([
      { capturedAt: localTimeIso(2, 9, 5), text: 'First turn' },
      { capturedAt: localTimeIso(2, 10), text: 'Second turn' },
    ])
    expect(latest(db)).toBe('Second turn')
  })

  it("skips a recap equal to the session's newest, and adds one equal to an older one", () => {
    const db = database()
    insertEventRecord(db, event(localTimeIso(2, 9)))

    recordAgentMessage(db, recap('Same', localTimeIso(2, 9, 5)))
    recordAgentMessage(db, recap('Same', localTimeIso(2, 9, 10)))
    recordAgentMessage(db, recap('Different', localTimeIso(2, 9, 15)))
    recordAgentMessage(db, recap('Same', localTimeIso(2, 9, 20)))

    expect(rows(db).map((row) => row.text)).toEqual(['Same', 'Different', 'Same'])
  })

  it('keeps the newest fifty per session, and every one of another session', () => {
    const db = database()
    insertEventRecord(db, event(localTimeIso(2, 8)))
    const other = { source: 'claude-code', sessionId: 'conversation-2' }
    insertEventRecord(db, event(localTimeIso(2, 8, 1), { agentSession: other }))

    for (let turn = 0; turn <= MAX_RECAPS_PER_SESSION; turn++) {
      recordAgentMessage(db, recap(`Turn ${turn}`, localTimeIso(2, 9, 0, turn)))
    }
    recordAgentMessage(db, { ...other, kind: 'recap', text: 'Other', capturedAt: localTimeIso(2, 9) })

    const texts = rows(db).map((row) => row.text)
    expect(MAX_RECAPS_PER_SESSION).toBe(50)
    expect(texts).toHaveLength(51)
    expect(texts).not.toContain('Turn 0')
    expect(texts).toContain('Turn 1')
    expect(texts).toContain(`Turn ${MAX_RECAPS_PER_SESSION}`)
    expect(texts).toContain('Other')
  })

  it('adds nothing for a conversation that captured nothing, and creates no session', () => {
    const db = database()

    recordAgentMessage(db, recap('Nothing captured', localTimeIso(2, 9)))

    expect(rows(db)).toEqual([])
    expect(db.prepare('SELECT COUNT(*) AS n FROM agent_sessions').get()).toEqual({ n: 0 })
  })

  it('keeps a compaction summary in its column only', () => {
    const db = database()
    insertEventRecord(db, event(localTimeIso(2, 9)))

    recordAgentMessage(db, {
      ...CONVERSATION,
      kind: 'compactSummary',
      text: 'Compacted',
      capturedAt: localTimeIso(2, 9, 5),
    })

    expect(rows(db)).toEqual([])
    expect(db.prepare('SELECT compact_summary AS summary FROM agent_sessions').get()).toEqual({ summary: 'Compacted' })
  })

  it('takes the time of the call when none is given', () => {
    const db = database()
    insertEventRecord(db, event(new Date(Date.now() - 1000).toISOString()))

    recordAgentMessage(db, { ...CONVERSATION, kind: 'recap', text: 'Now' })

    const [row] = rows(db)
    expect(Math.abs(Date.now() - Date.parse(row.capturedAt))).toBeLessThan(5000)
  })
})

describe('recordAgentMessage: a recap needs an event of its day to belong to', () => {
  it('keeps no row for a Stop just after midnight when the last event was the evening before', () => {
    const db = database()
    insertEventRecord(db, event(localTimeIso(2, 23, 50)))

    recordAgentMessage(db, recap('After midnight', localTimeIso(3, 0, 10)))

    expect(rows(db)).toEqual([])
    expect(latest(db)).toBe('After midnight')
  })

  it('keeps a row for a Stop after midnight when the session had an event that day, before it', () => {
    const db = database()
    insertEventRecord(db, event(localTimeIso(2, 23, 50)))
    insertEventRecord(db, event(localTimeIso(3, 0, 5)))

    recordAgentMessage(db, recap('After midnight', localTimeIso(3, 0, 10)))

    expect(rows(db)).toHaveLength(1)
  })

  it('keeps no row for a recap that is older than every event of the session that day', () => {
    const db = database()
    insertEventRecord(db, event(localTimeIso(2, 12)))

    recordAgentMessage(db, recap('Before its first event', localTimeIso(2, 9)))

    expect(rows(db)).toEqual([])
  })
})

describe('forgetting recaps', () => {
  it("deletes a session's recaps with it", () => {
    const db = database()
    insertEventRecord(db, event(localTimeIso(2, 9)))
    recordAgentMessage(db, recap('Turn', localTimeIso(2, 9, 5)))

    db.exec('DELETE FROM events')
    deleteEmptyAgentSessions(db, [1])

    expect(rows(db)).toEqual([])
  })

  it('clears every recap when the agent words are no longer kept', () => {
    const db = database()
    insertEventRecord(db, event(localTimeIso(2, 9)))
    recordAgentMessage(db, recap('Turn', localTimeIso(2, 9, 5)))

    clearAgentMessages(db)

    expect(rows(db)).toEqual([])
    expect(latest(db)).toBeNull()
  })
})

describe('getAgentSessionsOfEvents: the recaps of a stretch of work', () => {
  // Written straight into the table, so the loader's own rule is what is tested, not the one that keeps them
  const addRecap = (db: DatabaseSync, text: string, capturedAt: string, sessionId = 1) =>
    db
      .prepare('INSERT INTO agent_recaps (agent_session_id, captured_at, text) VALUES (?, ?, ?)')
      .run(sessionId, capturedAt, text)
  const recapsOf = (db: DatabaseSync, eventIds: number[]) =>
    getAgentSessionsOfEvents(db, eventIds).flatMap((session) => session.recaps.map((entry) => entry.text))

  it("gives a recap to the stretch of work holding the session's latest event before it, and to no other", () => {
    const db = database()
    insertEventRecord(db, event(localTimeIso(2, 9)))
    insertEventRecord(db, event(localTimeIso(2, 10)))
    addRecap(db, 'After the first', localTimeIso(2, 9, 30))
    addRecap(db, 'After the second', localTimeIso(2, 10, 30))

    expect(recapsOf(db, [1])).toEqual(['After the first'])
    expect(recapsOf(db, [2])).toEqual(['After the second'])
    expect(recapsOf(db, [1, 2])).toEqual(['After the first', 'After the second'])
  })

  it('tells them oldest first, with their times', () => {
    const db = database()
    insertEventRecord(db, event(localTimeIso(2, 9)))
    addRecap(db, 'Later', localTimeIso(2, 9, 40))
    addRecap(db, 'Earlier', localTimeIso(2, 9, 10))

    const [session] = getAgentSessionsOfEvents(db, [1])

    expect(session.recaps).toEqual([
      { capturedAt: localTimeIso(2, 9, 10), text: 'Earlier' },
      { capturedAt: localTimeIso(2, 9, 40), text: 'Later' },
    ])
  })

  it("leaves out a recap that came before the session's first event of its day", () => {
    const db = database()
    insertEventRecord(db, event(localTimeIso(2, 12)))
    addRecap(db, 'Too early', localTimeIso(2, 9))

    expect(recapsOf(db, [1])).toEqual([])
  })

  it("leaves out a recap of another day, even when the session's events are the closest before it", () => {
    const db = database()
    insertEventRecord(db, event(localTimeIso(2, 23, 50)))
    addRecap(db, 'Next day', localTimeIso(3, 0, 10))

    expect(recapsOf(db, [1])).toEqual([])
  })

  it("tells each day's recaps with that day's events of a session that ran across midnight", () => {
    const db = database()
    insertEventRecord(db, event(localTimeIso(2, 23, 50)))
    insertEventRecord(db, event(localTimeIso(3, 0, 5)))
    addRecap(db, 'Evening', localTimeIso(2, 23, 55))
    addRecap(db, 'Morning', localTimeIso(3, 0, 10))

    expect(recapsOf(db, [1])).toEqual(['Evening'])
    expect(recapsOf(db, [2])).toEqual(['Morning'])
  })

  it('gives a session with no recap an empty list, and an event list with no event nothing', () => {
    const db = database()
    insertEventRecord(db, event(localTimeIso(2, 9)))

    expect(getAgentSessionsOfEvents(db, [1])[0].recaps).toEqual([])
    expect(getAgentSessionsOfEvents(db, [])).toEqual([])
    expect(getAgentSessionsOfEvents(db, [99])).toEqual([])
  })

  it("keeps one session's recaps out of another", () => {
    const db = database()
    const other = { source: 'claude-code', sessionId: 'conversation-2' }
    insertEventRecord(db, event(localTimeIso(2, 9)))
    insertEventRecord(db, event(localTimeIso(2, 9, 1), { agentSession: other }))
    addRecap(db, 'Mine', localTimeIso(2, 9, 30), 1)
    addRecap(db, 'Theirs', localTimeIso(2, 9, 31), 2)

    expect(recapsOf(db, [1])).toEqual(['Mine'])
    expect(recapsOf(db, [2])).toEqual(['Theirs'])
  })
})

describe('forgetting the recaps of events that are gone', () => {
  const addRecap = (db: DatabaseSync, text: string, capturedAt: string, sessionId = 1) =>
    db
      .prepare('INSERT INTO agent_recaps (agent_session_id, captured_at, text) VALUES (?, ?, ?)')
      .run(sessionId, capturedAt, text)
  const texts = (db: DatabaseSync) => rows(db).map((row) => row.text)

  it("removes a day's recaps with the last events that day, and keeps another day's", () => {
    const db = database()
    insertEventRecord(db, event(localTimeIso(2, 9)))
    insertEventRecord(db, event(localTimeIso(3, 9)))
    addRecap(db, 'Day one', localTimeIso(2, 9, 30))
    addRecap(db, 'Day two', localTimeIso(3, 9, 30))

    deleteEventRows(db, [1])

    expect(texts(db)).toEqual(['Day two'])
  })

  it('removes the recap of a turn whose events are gone, and keeps the one a later event still anchors', () => {
    const db = database()
    insertEventRecord(db, event(localTimeIso(2, 9)))
    insertEventRecord(db, event(localTimeIso(2, 10)))
    addRecap(db, 'After the first', localTimeIso(2, 9, 30))
    addRecap(db, 'After the second', localTimeIso(2, 10, 30))

    deleteEventRows(db, [1])

    expect(texts(db)).toEqual(['After the second'])
  })

  it("sweeps only the recaps of the sessions it is given, whichever day they're on", () => {
    const db = database()
    const other = { source: 'claude-code', sessionId: 'conversation-2' }
    insertEventRecord(db, event(localTimeIso(2, 9)))
    insertEventRecord(db, event(localTimeIso(2, 9, 1), { agentSession: other }))
    addRecap(db, 'Mine', localTimeIso(2, 9, 30), 1)
    addRecap(db, 'Mine, with no event of its own day', localTimeIso(3, 0, 10), 1)
    addRecap(db, 'Theirs, with no event of its own day', localTimeIso(3, 0, 10), 2)

    pruneOrphanRecaps(db, [1])

    expect(texts(db)).toEqual(['Mine', 'Theirs, with no event of its own day'])
  })

  it('does nothing when every recap has its event, when there are none, and for no sessions', () => {
    const db = database()
    insertEventRecord(db, event(localTimeIso(2, 9)))
    pruneOrphanRecaps(db, [1])
    addRecap(db, 'Kept', localTimeIso(2, 9, 30))
    addRecap(db, 'Orphan', localTimeIso(3, 0, 10))

    pruneOrphanRecaps(db, [])
    pruneOrphanRecaps(db, [1])

    expect(texts(db)).toEqual(['Kept'])
  })
})
