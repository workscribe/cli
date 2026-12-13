import { describe, it, expect, vi } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { applyMigrations } from '../../src/db/migrate'
import { MIGRATIONS } from '../../src/db/migrations'
import { countEventsUnderFolder } from '../../src/db/path-events'

vi.mock('../../src/config', () => ({ readConfig: vi.fn(() => ({ capture: { aiTools: true } })) }))

function databaseWith(events: { cwd: string; filePath?: string }[]): DatabaseSync {
  const db = new DatabaseSync(':memory:')
  applyMigrations(db, MIGRATIONS)
  const insert = db.prepare(
    `INSERT INTO events (captured_at, command, cwd, category, file_path) VALUES ('2026-11-09T10:00:00.000Z', 'x', ?, 'other', ?)`
  )
  for (const event of events) insert.run(event.cwd, event.filePath ?? null)
  return db
}

describe('countEventsUnderFolder', () => {
  const db = databaseWith([
    { cwd: '/w/client' },
    { cwd: '/w/client/src' },
    { cwd: '/w/client-old' },
    { cwd: '/w', filePath: '/w/client/app.ts' },
    { cwd: '/w', filePath: '/w/client-old/app.ts' },
    { cwd: '/w/cl_ent' },
    { cwd: '/w/other' },
  ])

  it('counts the folder, below it and edits to files under it, never a sibling', () => {
    expect(countEventsUnderFolder(db, '/w/client')).toBe(3)
  })

  it('takes _ and % in a folder name as themselves', () => {
    expect(countEventsUnderFolder(db, '/w/cl_ent')).toBe(1)
    expect(countEventsUnderFolder(db, '/w/cl%')).toBe(0)
  })

  it('is zero when nothing was recorded there', () => {
    expect(countEventsUnderFolder(db, '/nowhere')).toBe(0)
  })
})

describe('countEventsUnderFolder on Windows', () => {
  const db = databaseWith([
    { cwd: 'C:\\Work\\Client' },
    { cwd: 'c:/work/client/src' },
    { cwd: 'C:\\Work\\Client-old' },
    { cwd: 'C:\\Work', filePath: 'C:\\WORK\\client\\app.ts' },
    { cwd: 'D:\\Work\\Client' },
  ])

  it('reads a stored folder by its key: other separators and capitals are the same folder', () => {
    expect(countEventsUnderFolder(db, 'c:/work/client', 'win32')).toBe(3)
    expect(countEventsUnderFolder(db, 'C:\\WORK\\Client', 'win32')).toBe(3)
  })

  it('still counts whole segments, and keeps other drives apart', () => {
    expect(countEventsUnderFolder(db, 'C:\\Work\\Cl', 'win32')).toBe(0)
    expect(countEventsUnderFolder(db, 'D:\\Work', 'win32')).toBe(1)
  })

  it('is exact elsewhere: a different spelling is another folder', () => {
    expect(countEventsUnderFolder(db, 'c:/work/client', 'linux')).toBe(1)
  })
})
