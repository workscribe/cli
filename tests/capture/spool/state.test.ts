import { describe, it, expect } from 'vitest'
import {
  acquireLease,
  deleteCursor,
  getCursor,
  LEASE_TTL_MS,
  pruneCursors,
  releaseLease,
  renewLease,
  setCursor,
} from '../../../src/capture/spool/state'
import { metaDatabase } from './helpers'

describe('the cursor of a spool file', () => {
  const FOLDER = '/state/spool'

  it('starts at 0, is kept and is forgotten', () => {
    const db = metaDatabase()
    acquireLease(db, 'run', 0)
    expect(getCursor(db, FOLDER, 'a.ingesting')).toBe(0)
    expect(setCursor(db, 'run', FOLDER, 'a.ingesting', 120)).toBe(true)
    expect(getCursor(db, FOLDER, 'a.ingesting')).toBe(120)
    deleteCursor(db, FOLDER, 'a.ingesting')
    expect(getCursor(db, FOLDER, 'a.ingesting')).toBe(0)
  })

  it('reads a damaged value as the start of the file', () => {
    const db = metaDatabase()
    acquireLease(db, 'run', 0)
    setCursor(db, 'run', FOLDER, 'a.ingesting', 5)
    db.prepare("UPDATE meta SET value = 'abc' WHERE key LIKE 'spool.cursor:%'").run()
    expect(getCursor(db, FOLDER, 'a.ingesting')).toBe(0)
  })

  it('is not moved by a run that no longer holds the lease', () => {
    const db = metaDatabase()
    acquireLease(db, 'first', 0)
    setCursor(db, 'first', FOLDER, 'a.ingesting', 100)
    acquireLease(db, 'second', LEASE_TTL_MS + 1)

    expect(setCursor(db, 'first', FOLDER, 'a.ingesting', 40)).toBe(false)
    expect(getCursor(db, FOLDER, 'a.ingesting')).toBe(100)
    expect(setCursor(db, 'second', FOLDER, 'a.ingesting', 160)).toBe(true)
  })

  it('belongs to its folder: two folders never share a cursor, and spellings of one folder do', () => {
    const db = metaDatabase()
    acquireLease(db, 'run', 0)
    setCursor(db, 'run', '/one/spool', 'a.ingesting', 10)

    expect(getCursor(db, '/two/spool', 'a.ingesting')).toBe(0)
    expect(getCursor(db, '/one/spool/', 'a.ingesting')).toBe(10)
  })

  it('is dropped for a file that is gone from its folder, and kept for one that is not, or for another folder', () => {
    const db = metaDatabase()
    acquireLease(db, 'run', 0)
    setCursor(db, 'run', FOLDER, 'gone.ingesting', 5)
    setCursor(db, 'run', FOLDER, 'here.ingesting', 9)
    setCursor(db, 'run', '/other/spool', 'gone.ingesting', 7)

    pruneCursors(db, FOLDER, ['here.ingesting'])

    expect(getCursor(db, FOLDER, 'gone.ingesting')).toBe(0)
    expect(getCursor(db, FOLDER, 'here.ingesting')).toBe(9)
    expect(getCursor(db, '/other/spool', 'gone.ingesting')).toBe(7)
  })
})

describe('the lease', () => {
  it('is refused while another run holds it, and taken over once it has run out', () => {
    const db = metaDatabase()
    expect(acquireLease(db, 'first', 1000)).toBe(true)
    expect(acquireLease(db, 'second', 1000 + LEASE_TTL_MS - 1)).toBe(false)
    expect(acquireLease(db, 'second', 1000 + LEASE_TTL_MS)).toBe(true)
  })

  it('is renewed by its owner, and not by a run that lost it', () => {
    const db = metaDatabase()
    acquireLease(db, 'first', 0)
    expect(renewLease(db, 'first', 30_000)).toBe(true)
    acquireLease(db, 'second', 30_000 + LEASE_TTL_MS)
    expect(renewLease(db, 'first', 30_000 + LEASE_TTL_MS + 1)).toBe(false)
  })

  it('is released by its owner only', () => {
    const db = metaDatabase()
    acquireLease(db, 'first', 0)
    releaseLease(db, 'second')
    expect(acquireLease(db, 'second', 1)).toBe(false)
    releaseLease(db, 'first')
    expect(acquireLease(db, 'second', 1)).toBe(true)
  })

  it('is taken again by its owner without waiting, and a damaged lease is no lease', () => {
    const db = metaDatabase()
    acquireLease(db, 'first', 0)
    expect(acquireLease(db, 'first', 1)).toBe(true)
    db.prepare("UPDATE meta SET value = 'garbage' WHERE key = 'spool.lease'").run()
    expect(acquireLease(db, 'second', 2)).toBe(true)
  })
})
