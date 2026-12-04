import { describe, it, expect, vi } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { applyMigrations } from '../../src/db/migrate'
import { MIGRATIONS } from '../../src/db/migrations'
import {
  isStackStale,
  markProjectStackChecked,
  parseStoredStack,
  readProjectStack,
  saveProjectStack,
} from '../../src/db/project-stack'
import { MS_PER_DAY } from '../../src/utils/format'

// Migration 006 normalises stored events using the user's config — keep it off the real one
vi.mock('../../src/config', () => ({ readConfig: vi.fn(() => ({ capture: { aiTools: true } })) }))

const NOW = Date.parse('2026-12-04T12:00:00.000Z')
const NEXT_JS = { languages: ['TypeScript'], frameworks: ['Next.js', 'React'], tools: ['Vitest'] }

function database(): DatabaseSync {
  const db = new DatabaseSync(':memory:')
  applyMigrations(db, MIGRATIONS)
  return db
}

function addProject(db: DatabaseSync, identity: string): number {
  const result = db.prepare("INSERT INTO project (identity, kind, name) VALUES (?, 'remote', 'app')").run(identity)
  return Number(result.lastInsertRowid)
}

describe('migration 018', () => {
  it('adds the two columns to a database that already has projects, leaving them empty', () => {
    const db = new DatabaseSync(':memory:')
    applyMigrations(
      db,
      MIGRATIONS.filter((migration) => migration.version <= 17)
    )
    db.prepare("INSERT INTO project (identity, kind, name) VALUES ('remote:host/app', 'remote', 'app')").run()

    applyMigrations(db, MIGRATIONS)

    expect(db.prepare('SELECT stack, stack_checked_at FROM project').get()).toEqual({
      stack: null,
      stack_checked_at: null,
    })
  })
})

describe('saveProjectStack and readProjectStack', () => {
  it('reads back what was saved, with the time it was read', () => {
    const db = database()
    const projectId = addProject(db, 'remote:host/app')

    saveProjectStack(db, projectId, NEXT_JS, '2026-12-04T12:00:00.000Z')

    expect(readProjectStack(db, 'remote:host/app')).toEqual({
      projectId,
      stack: NEXT_JS,
      checkedAt: '2026-12-04T12:00:00.000Z',
    })
  })

  it('reads a project nobody detected as never detected', () => {
    const db = database()
    const projectId = addProject(db, 'remote:host/app')

    expect(readProjectStack(db, 'remote:host/app')).toEqual({ projectId, stack: null, checkedAt: null })
  })

  it('keeps an empty stack apart from a stack that was never read', () => {
    const db = database()
    const projectId = addProject(db, 'remote:host/app')

    saveProjectStack(db, projectId, { languages: [], frameworks: [], tools: [] }, '2026-12-04T12:00:00.000Z')

    expect(readProjectStack(db, 'remote:host/app')?.stack).toEqual({ languages: [], frameworks: [], tools: [] })
  })

  it('is null for a project that does not exist', () => {
    expect(readProjectStack(database(), 'remote:host/missing')).toBeNull()
  })

  it('replaces the earlier stack of the same project and touches no other', () => {
    const db = database()
    const first = addProject(db, 'remote:host/first')
    const second = addProject(db, 'remote:host/second')
    saveProjectStack(db, first, NEXT_JS, '2026-11-01T00:00:00.000Z')
    saveProjectStack(db, second, NEXT_JS, '2026-11-01T00:00:00.000Z')

    saveProjectStack(db, first, { languages: ['Go'], frameworks: [], tools: [] }, '2026-12-04T12:00:00.000Z')

    expect(readProjectStack(db, 'remote:host/first')?.stack?.languages).toEqual(['Go'])
    expect(readProjectStack(db, 'remote:host/second')?.stack).toEqual(NEXT_JS)
  })
})

describe('markProjectStackChecked', () => {
  it('records the time and leaves the stack as it was', () => {
    const db = database()
    const projectId = addProject(db, 'remote:host/app')
    saveProjectStack(db, projectId, NEXT_JS, '2026-11-01T00:00:00.000Z')

    markProjectStackChecked(db, projectId, '2026-12-04T12:00:00.000Z')

    expect(readProjectStack(db, 'remote:host/app')).toEqual({
      projectId,
      stack: NEXT_JS,
      checkedAt: '2026-12-04T12:00:00.000Z',
    })
  })
})

describe('parseStoredStack', () => {
  it.each([
    ['null', null],
    ['text that is not JSON', '{not json'],
    ['a JSON value that is not an object', '"next"'],
    ['null JSON', 'null'],
    ['a list', '[]'],
    ['an object missing a list', '{"languages":["Go"],"frameworks":[]}'],
    ['lists of something else', '{"languages":[1],"frameworks":[],"tools":[]}'],
  ])('reads %s as never detected', (_name, text) => {
    expect(parseStoredStack(text)).toBeNull()
  })

  it('reads a stored stack, and drops a key it does not know', () => {
    const text = JSON.stringify({ ...NEXT_JS, extra: ['x'] })

    expect(parseStoredStack(text)).toEqual(NEXT_JS)
  })
})

describe('isStackStale', () => {
  const ago = (days: number) => new Date(NOW - days * MS_PER_DAY).toISOString()

  it('is stale when it was never read', () => {
    expect(isStackStale(null, NOW)).toBe(true)
  })

  it.each([0, 1, 6.9])('is fresh when it was read %s days ago', (days) => {
    expect(isStackStale(ago(days), NOW)).toBe(false)
  })

  it.each([7, 8, 30])('is stale when it was read %s days ago', (days) => {
    expect(isStackStale(ago(days), NOW)).toBe(true)
  })

  it('is stale when the time is in the future, where waiting would never end', () => {
    expect(isStackStale(ago(-1), NOW)).toBe(true)
  })

  it('is stale when the time can not be read', () => {
    expect(isStackStale('not a date', NOW)).toBe(true)
  })
})
