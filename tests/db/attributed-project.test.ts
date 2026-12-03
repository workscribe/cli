import { describe, it, expect, vi } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { applyMigrations } from '../../src/db/migrate'
import { MIGRATIONS } from '../../src/db/migrations'
import { addProject, projectsDatabase } from '../helpers/projects-db'
import { insertEventRecord, type NewEvent } from '../../src/db/event-writer'
import { getProjectEventsSince } from '../../src/db/history'
import { findLatestProjectEvent } from '../../src/db/context-lookup'
import { projectOfEvent } from '../../src/db/event-project'
import { currentDayStamp, getEventsInRange } from '../../src/db/thread-store'
import { buildDayBlocks } from '../../src/sessions/blocks'
import { createScopeMatcher } from '../../src/summary/directory-scope'

// Migration 006 normalises stored events using the user's config — keep it off the real one
vi.mock('../../src/config', () => ({ readConfig: vi.fn(() => ({ capture: { aiTools: true } })) }))
vi.mock('../../src/profiles/loader', () => ({ getActiveProfileRules: vi.fn(() => []) }))

const RANGE = { start: '2026-10-28T00:00:00.000Z', end: '2026-10-29T00:00:00.000Z' }
const IDLE_GAP_MS = 30 * 60 * 1000
const BASIS = { groupingVersion: 1, idleMs: IDLE_GAP_MS }
const BOUNDS = { startMs: Date.parse(RANGE.start), endMs: Date.parse(RANGE.end) }
const CLI = 'remote:host/cli'

function database(): DatabaseSync {
  const db = projectsDatabase()
  addProject(db, 'cli')
  addProject(db, 'web')
  return db
}

interface StoredEvent {
  capturedAt: string
  projectId?: number | null
  attributedProjectId?: number | null
}

function insertEvent(db: DatabaseSync, event: StoredEvent): number {
  const result = db
    .prepare(
      `INSERT INTO events (captured_at, command, cwd, category, project_id, attributed_project_id, agent_session_id)
       VALUES (?, 'npm test', '/s/workscribe', 'testing', ?, ?, NULL)`
    )
    .run(event.capturedAt, event.projectId ?? null, event.attributedProjectId ?? null)
  return Number(result.lastInsertRowid)
}

describe('migration 017', () => {
  it('adds the column and its index, empty for every stored event, and can run again', () => {
    const db = new DatabaseSync(':memory:')
    applyMigrations(
      db,
      MIGRATIONS.filter((migration) => migration.version < 17)
    )
    db.prepare(
      "INSERT INTO events (captured_at, command, cwd, category) VALUES ('2026-10-28T12:00:00.000Z', 'ls', '/s', 'files')"
    ).run()

    applyMigrations(db, MIGRATIONS)
    applyMigrations(db, MIGRATIONS)

    expect(db.prepare('SELECT attributed_project_id AS id FROM events').all()).toEqual([{ id: null }])
    const indexes = db.prepare("SELECT name FROM sqlite_master WHERE type = 'index'").all() as { name: string }[]
    expect(indexes.map((index) => index.name)).toContain('idx_events_attributed_project_time')
  })
})

describe('projectOfEvent', () => {
  it("is the event's own project, else the one it was attributed to, else none", () => {
    expect(projectOfEvent({ project_id: 3, attributed_project_id: 5 })).toBe(3)
    expect(projectOfEvent({ project_id: null, attributed_project_id: 5 })).toBe(5)
    expect(projectOfEvent({ attributed_project_id: 5 })).toBe(5)
    expect(projectOfEvent({ project_id: null })).toBeNull()
    expect(projectOfEvent({})).toBeNull()
  })
})

describe('the day stamp', () => {
  it("is what it was for a day with no attributed event, and changes when only an event's attribution does", () => {
    const db = database()
    const first = insertEvent(db, { capturedAt: '2026-10-28T12:00:00.000Z' })
    insertEvent(db, { capturedAt: '2026-10-28T12:10:00.000Z', projectId: 1 })
    const before = currentDayStamp(db, RANGE, BASIS)

    db.prepare('UPDATE events SET attributed_project_id = 1 WHERE id = ?').run(first)
    const after = currentDayStamp(db, RANGE, BASIS)

    expect(before.linkChecksum).toBe(2)
    expect(after.linkChecksum).not.toBe(before.linkChecksum)
    expect(after.linkSpread).not.toBe(before.linkSpread)
    expect(after.eventCount).toBe(before.eventCount)
  })

  it('tells two projects attributed to swapped events apart', () => {
    const db = database()
    const first = insertEvent(db, { capturedAt: '2026-10-28T12:00:00.000Z', attributedProjectId: 1 })
    const second = insertEvent(db, { capturedAt: '2026-10-28T12:10:00.000Z', attributedProjectId: 2 })
    const before = currentDayStamp(db, RANGE, BASIS)

    db.prepare('UPDATE events SET attributed_project_id = 2 WHERE id = ?').run(first)
    db.prepare('UPDATE events SET attributed_project_id = 1 WHERE id = ?').run(second)

    expect(currentDayStamp(db, RANGE, BASIS)).not.toEqual(before)
  })
})

describe('grouping', () => {
  it("puts an attributed event in its project's thread, and out of the work with no project", () => {
    const db = database()
    insertEvent(db, { capturedAt: '2026-10-28T12:00:00.000Z' })
    insertEvent(db, { capturedAt: '2026-10-28T12:05:00.000Z', attributedProjectId: 1 })
    insertEvent(db, { capturedAt: '2026-10-28T12:10:00.000Z', projectId: 1 })

    const { blocks } = buildDayBlocks(getEventsInRange(db, RANGE), BASIS.idleMs, BOUNDS)

    expect(blocks).toHaveLength(1)
    expect(blocks[0].threads.map((thread) => [thread.projectId, thread.eventIds.length])).toEqual([
      [null, 1],
      [1, 2],
    ])
  })
})

describe('the scope matcher', () => {
  const projects = [
    { id: 1, paths: ['/s/workscribe/workscribe-cli'] },
    { id: 2, paths: ['/s/workscribe/workscribe-landing-page'] },
  ]
  const sameSpelling = (target: string) => target
  const parentEvent = { cwd: '/s/workscribe', project_id: null, attributed_project_id: 1 }

  it('holds an attributed event for its project, and for a folder above it, not for another project', () => {
    const inCli = createScopeMatcher(
      { kind: 'project', projectId: 1, directory: '/s/workscribe/workscribe-cli' },
      projects,
      sameSpelling
    )
    const inSite = createScopeMatcher(
      { kind: 'project', projectId: 2, directory: '/s/workscribe/workscribe-landing-page' },
      projects,
      sameSpelling
    )
    const above = createScopeMatcher(
      { kind: 'directory', directory: '/s/workscribe', projectIds: [1, 2] },
      projects,
      sameSpelling
    )

    expect(inCli.isInScope(parentEvent)).toBe(true)
    expect(inSite.isInScope(parentEvent)).toBe(false)
    expect(above.isInScope(parentEvent)).toBe(true)
  })

  it('still holds an event with neither link by the folder it ran in', () => {
    const inCli = createScopeMatcher(
      { kind: 'project', projectId: 1, directory: '/s/workscribe/workscribe-cli' },
      projects,
      sameSpelling
    )

    expect(inCli.isInScope({ cwd: '/s/workscribe/workscribe-cli/src' })).toBe(true)
    expect(inCli.isInScope({ cwd: '/s/workscribe/docs' })).toBe(false)
  })
})

describe('what is read by project', () => {
  it("lists the project's events since a time, its own and the attributed ones, oldest first", () => {
    const db = database()
    insertEvent(db, { capturedAt: '2026-10-28T12:20:00.000Z', attributedProjectId: 1 })
    insertEvent(db, { capturedAt: '2026-10-28T12:10:00.000Z', projectId: 1 })
    insertEvent(db, { capturedAt: '2026-10-28T12:15:00.000Z', projectId: 2 })
    insertEvent(db, { capturedAt: '2026-10-28T12:25:00.000Z', attributedProjectId: 2 })
    insertEvent(db, { capturedAt: '2026-10-28T11:00:00.000Z', attributedProjectId: 1 })

    const events = getProjectEventsSince(db, CLI, '2026-10-28T12:00:00.000Z')

    expect(events.map((event) => event.captured_at)).toEqual(['2026-10-28T12:10:00.000Z', '2026-10-28T12:20:00.000Z'])
  })

  it("finds the project's latest event among its own and the attributed ones", () => {
    const db = database()
    insertEvent(db, { capturedAt: '2026-10-28T12:10:00.000Z', projectId: 1 })
    const attributed = insertEvent(db, { capturedAt: '2026-10-28T12:30:00.000Z', attributedProjectId: 1 })
    insertEvent(db, { capturedAt: '2026-10-28T12:40:00.000Z', projectId: 2 })

    expect(findLatestProjectEvent(db, CLI)).toEqual({ id: attributed, capturedAt: '2026-10-28T12:30:00.000Z' })
  })

  it("finds an attributed event when it is the project's only one", () => {
    const db = database()
    const only = insertEvent(db, { capturedAt: '2026-10-28T12:30:00.000Z', attributedProjectId: 1 })

    expect(findLatestProjectEvent(db, CLI)?.id).toBe(only)
  })

  it('finds none for a project with no event of either kind', () => {
    expect(findLatestProjectEvent(database(), CLI)).toBeNull()
  })
})

describe('storing an attributed event', () => {
  const API = { identity: 'remote:github.com/acme/api', kind: 'remote' as const, name: 'api', root: '/Users/dev/api' }
  const agentEvent = (overrides: Partial<NewEvent> = {}): NewEvent => ({
    captured_at: '2026-10-28T12:00:00.000Z',
    command: 'cd /Users/dev/api && git commit -m "WOR-9 tidy"',
    cwd: '/Users/dev',
    exit_code: 0,
    duration_ms: 10,
    repo_name: null,
    branch: null,
    category: 'shipping',
    metadata: null,
    source: 'claude-code',
    file_path: null,
    agentSession: { source: 'claude-code', sessionId: 's1' },
    ...overrides,
  })

  it("writes the project into the column, creates it with its folder, and leaves the event's own links empty", () => {
    const db = database()

    insertEventRecord(db, agentEvent({ attributedProject: API, tickets: { branch: [], commits: ['WOR-9'] } }))

    const stored = db
      .prepare('SELECT project_id, branch_id, attributed_project_id AS attributed FROM events')
      .get() as {
      project_id: number | null
      branch_id: number | null
      attributed: number
    }
    expect(stored.project_id).toBeNull()
    expect(stored.branch_id).toBeNull()
    expect(db.prepare('SELECT identity FROM project WHERE id = ?').get(stored.attributed)).toEqual({
      identity: API.identity,
    })
    expect(db.prepare('SELECT path FROM project_path WHERE project_id = ?').all(stored.attributed)).toEqual([
      { path: '/Users/dev/api' },
    ])
    expect(
      db.prepare('SELECT ticket.key AS key FROM ticket_ref JOIN ticket ON ticket.id = ticket_ref.ticket_id').all()
    ).toEqual([{ key: 'WOR-9' }])
  })

  it('stores an event without one as before', () => {
    const db = database()

    insertEventRecord(db, agentEvent())

    expect(db.prepare('SELECT attributed_project_id AS attributed FROM events').get()).toEqual({ attributed: null })
  })
})
