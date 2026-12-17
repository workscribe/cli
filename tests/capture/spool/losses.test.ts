import { describe, it, expect } from 'vitest'
import { addSpoolLosses, describeSpoolLosses, readSpoolLosses } from '../../../src/capture/spool/losses'
import { takeDroppedCount } from '../../../src/capture/spool/files'
import { ingestSpool } from '../../../src/capture/spool/ingest'
import { line, metaDatabase, MemorySpool, NOW, SPOOL } from './helpers'

const NONE = { droppedRecords: 0, expiredRecords: 0, expiredFiles: 0 }

describe('spool losses', () => {
  it('start at nothing, and add up across runs', () => {
    const db = metaDatabase()
    expect(readSpoolLosses(db)).toEqual({ ...NONE, lastLossAt: null })

    addSpoolLosses(db, { droppedRecords: 2, expiredRecords: 1, expiredFiles: 0 }, new Date(NOW))
    addSpoolLosses(db, { droppedRecords: 3, expiredRecords: 0, expiredFiles: 1 }, new Date(NOW + 1000))

    expect(readSpoolLosses(db)).toEqual({
      droppedRecords: 5,
      expiredRecords: 1,
      expiredFiles: 1,
      lastLossAt: new Date(NOW + 1000).toISOString(),
    })
  })

  it('write nothing for a run that lost nothing', () => {
    const db = metaDatabase()
    addSpoolLosses(db, NONE, new Date(NOW))

    expect(db.prepare('SELECT key FROM meta').all()).toEqual([])
  })

  it('are told only when something was lost', () => {
    expect(describeSpoolLosses({ ...NONE, lastLossAt: null })).toBeNull()
    expect(describeSpoolLosses({ droppedRecords: 12, expiredRecords: 1, expiredFiles: 2, lastLossAt: null })).toBe(
      '12 records dropped (spool file full), 1 record expired (not imported within 24 hours), 2 files expired unread (not imported within 24 hours)'
    )
  })
})

describe('takeDroppedCount', () => {
  it('adds up the counts the shells left, and consumes each file', () => {
    const spool = new MemorySpool()
    spool.add('20261205-a.dropped', '4\n')
    spool.add('20261205-b.dropped', '3')
    spool.add('20261205-a.jsonl', line())

    expect(takeDroppedCount(spool, SPOOL, NOW)).toBe(7)
    expect(spool.names()).toEqual(['20261205-a.jsonl'])
    expect(takeDroppedCount(spool, SPOOL, NOW)).toBe(0)
  })

  it('counts a file however old it is', () => {
    const spool = new MemorySpool()
    spool.add('20261101-a.dropped', '9', NOW - 30 * 24 * 60 * 60 * 1000)

    expect(takeDroppedCount(spool, SPOOL, NOW)).toBe(9)
  })

  it('counts nothing for text that is not a whole number, and still removes the file', () => {
    const spool = new MemorySpool()
    for (const [index, text] of ['', 'many', '-3', '1.5', '0', '1e400'].entries()) {
      spool.add(`20261205-${index}.dropped`, text)
    }

    expect(takeDroppedCount(spool, SPOOL, NOW)).toBe(0)
    expect(spool.names()).toEqual([])
  })

  it('finishes a count an earlier run took and did not delete', () => {
    const spool = new MemorySpool()
    spool.add('20261205-a.dropped.1.counted', '5')

    expect(takeDroppedCount(spool, SPOOL, NOW)).toBe(5)
    expect(spool.names()).toEqual([])
  })

  it('leaves a file it cannot take for the next run', () => {
    const spool = new MemorySpool()
    spool.add('20261205-a.dropped', '5')
    spool.renameFailures.add('20261205-a.dropped')

    expect(takeDroppedCount(spool, SPOOL, NOW)).toBe(0)
    expect(spool.names()).toEqual(['20261205-a.dropped'])
  })

  it('only touches the names a hook gives', () => {
    const spool = new MemorySpool()
    spool.add('notes.dropped', '5')

    expect(takeDroppedCount(spool, SPOOL, NOW)).toBe(0)
    expect(spool.names()).toEqual(['notes.dropped'])
  })
})

describe('ingestSpool and the losses', () => {
  const run = (spool: MemorySpool, db = metaDatabase()) => ({
    db,
    result: ingestSpool({
      spoolDirectory: SPOOL,
      getDatabase: () => db,
      fileSystem: spool,
      now: () => NOW,
      owner: 'test',
      capture: () => 'stored',
    }),
  })

  it('keeps what expired and what shells dropped, with the run that found it', () => {
    const spool = new MemorySpool()
    spool.add('20261203-old.jsonl', line(), NOW - 25 * 60 * 60 * 1000)
    spool.add('20261205-a.dropped', '6')

    const { db, result } = run(spool)

    expect(result).toMatchObject({ expiredFiles: 1, droppedRecords: 6 })
    expect(readSpoolLosses(db)).toEqual({
      droppedRecords: 6,
      expiredRecords: 0,
      expiredFiles: 1,
      lastLossAt: new Date(NOW).toISOString(),
    })
  })

  it('imports nothing but still counts when only a drop count is waiting', () => {
    const spool = new MemorySpool()
    spool.add('20261205-a.dropped', '2')

    const { db } = run(spool)

    expect(readSpoolLosses(db).droppedRecords).toBe(2)
  })

  it('a second run does not count them again', () => {
    const spool = new MemorySpool()
    spool.add('20261205-a.dropped', '2')
    const first = run(spool)

    run(spool, first.db)

    expect(readSpoolLosses(first.db).droppedRecords).toBe(2)
  })
})
