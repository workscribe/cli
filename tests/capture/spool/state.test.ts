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
  it('starts at 0, is kept and is forgotten', () => {
    const db = metaDatabase()
    expect(getCursor(db, 'a.ingesting')).toBe(0)
    setCursor(db, 'a.ingesting', 120)
    expect(getCursor(db, 'a.ingesting')).toBe(120)
    deleteCursor(db, 'a.ingesting')
    expect(getCursor(db, 'a.ingesting')).toBe(0)
  })

  it('reads a damaged value as the start of the file', () => {
    const db = metaDatabase()
    db.prepare("INSERT INTO meta (key, value) VALUES ('spool.cursor:a.ingesting', 'abc')").run()
    expect(getCursor(db, 'a.ingesting')).toBe(0)
  })

  it('is dropped for a file that is gone, and kept for one that is not', () => {
    const db = metaDatabase()
    setCursor(db, 'gone.ingesting', 5)
    setCursor(db, 'here.ingesting', 9)

    pruneCursors(db, ['here.ingesting'])

    expect(getCursor(db, 'gone.ingesting')).toBe(0)
    expect(getCursor(db, 'here.ingesting')).toBe(9)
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
