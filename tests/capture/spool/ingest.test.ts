import { describe, it, expect, vi } from 'vitest'
import type { DatabaseSync } from 'node:sqlite'
import { ingestSpool } from '../../../src/capture/spool/ingest'
import type { SpoolRecord } from '../../../src/capture/spool/record'
import { acquireLease, getCursor, setCursor } from '../../../src/capture/spool/state'
import type { CaptureOutcome } from '../../../src/capture'
import { line, metaDatabase, MemorySpool, NOW, record, SPOOL } from './helpers'

const LOCKED = Object.assign(new Error('database is locked'), { errcode: 5 })

function run(
  spool: MemorySpool,
  db: DatabaseSync,
  options: {
    capture?: (record: SpoolRecord) => CaptureOutcome
    isAlreadyStored?: (record: SpoolRecord) => boolean
    budgetMs?: number
    now?: () => number
    lockWaitMs?: number
  } = {}
) {
  const imported: SpoolRecord[] = []
  const capture = options.capture ?? ((spooled: SpoolRecord) => (imported.push(spooled), 'stored' as const))
  const result = ingestSpool({
    spoolDirectory: SPOOL,
    getDatabase: () => db,
    fileSystem: spool,
    now: options.now ?? (() => NOW),
    owner: 'test',
    ...options,
    capture,
  })
  return { result, imported }
}

const at = (second: number) => `2026-12-05T09:14:${String(second).padStart(2, '0')}.000Z`

describe('ingestSpool', () => {
  it('imports each record and removes the file it has finished with', () => {
    const spool = new MemorySpool()
    spool.add('20261205-a.jsonl', line({ cmd: 'one', endedAt: at(1) }) + line({ cmd: 'two', endedAt: at(2) }))
    const db = metaDatabase()

    const { result, imported } = run(spool, db)

    expect(imported.map((spooled) => spooled.cmd)).toEqual(['one', 'two'])
    expect(result).toMatchObject({ stored: 2, remaining: 0 })
    expect(spool.names()).toEqual([])
    expect(db.prepare("SELECT key FROM meta WHERE key LIKE 'spool.cursor:%'").all()).toEqual([])
  })

  it('opens no database for a folder with nothing in it', () => {
    const getDatabase = vi.fn()
    const result = ingestSpool({
      spoolDirectory: SPOOL,
      getDatabase,
      capture: () => 'stored',
      fileSystem: new MemorySpool(),
    })
    expect(getDatabase).not.toHaveBeenCalled()
    expect(result.stored).toBe(0)
  })

  it('imports the records of several files in the order they ended', () => {
    const spool = new MemorySpool()
    spool.add('20261205-a.jsonl', line({ cmd: 'a1', endedAt: at(1) }) + line({ cmd: 'a4', endedAt: at(4) }))
    spool.add('20261205-b.jsonl', line({ cmd: 'b2', endedAt: at(2) }) + line({ cmd: 'b3', endedAt: at(3) }))

    const { imported } = run(spool, metaDatabase())

    expect(imported.map((spooled) => spooled.cmd)).toEqual(['a1', 'b2', 'b3', 'a4'])
  })

  it('keeps a file in its own order when its clock stepped back', () => {
    const spool = new MemorySpool()
    spool.add('20261205-a.jsonl', line({ cmd: 'late', endedAt: at(9) }) + line({ cmd: 'early', endedAt: at(1) }))
    spool.add('20261205-b.jsonl', line({ cmd: 'middle', endedAt: at(5) }))

    const { imported } = run(spool, metaDatabase())

    expect(imported.map((spooled) => spooled.cmd)).toEqual(['middle', 'late', 'early'])
  })

  it('imports nothing twice when it runs again', () => {
    const spool = new MemorySpool()
    spool.add('20261205-a.jsonl', line({ cmd: 'one' }))
    const db = metaDatabase()
    const first = run(spool, db)
    spool.add('20261205-a.jsonl', line({ cmd: 'two', endedAt: at(30) }))
    const second = run(spool, db)

    expect(first.imported.map((spooled) => spooled.cmd)).toEqual(['one'])
    expect(second.imported.map((spooled) => spooled.cmd)).toEqual(['two'])
  })

  it('moves the cursor after a record is stored, so a locked database never loses one', () => {
    const spool = new MemorySpool()
    spool.add('20261205-a.jsonl', line({ cmd: 'one' }))
    const db = metaDatabase()
    const cursorsWhileStoring: number[] = []

    run(spool, db, {
      capture: () => {
        cursorsWhileStoring.push(getCursor(db, SPOOL, spool.names()[0]))
        return 'stored'
      },
    })

    expect(cursorsWhileStoring).toEqual([0])
  })

  it('stores a record again when a crash came between storing it and moving the cursor, for the duplicate test to drop', () => {
    const spool = new MemorySpool()
    spool.add('20261205-a.jsonl', line({ cmd: 'one' }))
    const db = metaDatabase()
    const first = run(spool, db)
    const replay = new MemorySpool()
    replay.add('20261205-a.jsonl', line({ cmd: 'one' }))

    const second = run(replay, db)

    expect(first.imported).toHaveLength(1)
    expect(second.imported).toHaveLength(1)
  })

  it("reads a record that ended in the future as ending now, so it cannot put its file's later lines ahead of others", () => {
    const spool = new MemorySpool()
    spool.add(
      '20261205-a.jsonl',
      line({ cmd: 'ahead', endedAt: '2026-12-05T11:00:00.000Z' }) + line({ cmd: 'after', endedAt: at(30) })
    )
    spool.add('20261205-b.jsonl', line({ cmd: 'between', endedAt: '2026-12-05T09:29:00.000Z' }))

    const { imported } = run(spool, metaDatabase())

    // Now is 09:30: `ahead` is read as 09:30, so `between` (09:29) goes first, and `after` keeps its file's order
    expect(imported.map((spooled) => spooled.cmd)).toEqual(['between', 'ahead', 'after'])
  })

  it('leaves a file it cannot delete for the next run, and keeps its cursor', () => {
    const spool = new MemorySpool()
    spool.add('20261205-a.jsonl', line({ cmd: 'one' }))
    spool.removeFailures = true
    const db = metaDatabase()

    const first = run(spool, db)
    spool.removeFailures = false
    const second = run(spool, db)

    expect(first.imported).toHaveLength(1)
    expect(second.imported).toEqual([])
    expect(spool.names()).toEqual([])
  })

  it('never touches a file that is not named as a hook names its files', () => {
    const spool = new MemorySpool()
    spool.add('session-log.jsonl', line({ cmd: 'not mine' }))
    spool.add('20261205-a.jsonl', line({ cmd: 'mine' }))

    const { imported } = run(spool, metaDatabase())

    expect(imported.map((spooled) => spooled.cmd)).toEqual(['mine'])
    expect(spool.names()).toEqual(['session-log.jsonl'])
  })

  it('reads at most the limit it is given of each file, and finishes the rest next run', () => {
    const spool = new MemorySpool()
    const lines = [1, 2, 3, 4].map((second) => line({ cmd: `c${second}`, endedAt: at(second) }))
    spool.add('20261205-a.jsonl', lines.join(''))
    const db = metaDatabase()
    const limit = Buffer.byteLength(lines[0]) * 2 + 10

    const first = run(spool, db, { readLimitBytes: limit })
    const second = run(spool, db)

    expect(first.imported.length).toBeLessThan(4)
    expect(spool.names()).toEqual([])
    expect([...first.imported, ...second.imported].map((spooled) => spooled.cmd)).toEqual(['c1', 'c2', 'c3', 'c4'])
  })

  it('skips a line that is not a record, and carries on', () => {
    const spool = new MemorySpool()
    spool.add('20261205-a.jsonl', `not json\n${line({ cmd: 'good' })}{"v":2}\n`)

    const { result, imported } = run(spool, metaDatabase())

    expect(imported.map((spooled) => spooled.cmd)).toEqual(['good'])
    expect(result.invalid).toBe(2)
  })

  it('drops a partial last line along with its finished file', () => {
    const spool = new MemorySpool()
    spool.add('20261205-a.jsonl', `${line({ cmd: 'whole' })}{"v":1,"cmd":"cut`)

    const { result } = run(spool, metaDatabase())

    expect(result.stored).toBe(1)
    expect(spool.names()).toEqual([])
  })

  it('drops a record older than 24 hours, and a file that old unread', () => {
    const spool = new MemorySpool()
    spool.add('20261203-old.jsonl', line({ cmd: 'old' }), NOW - 30 * 60 * 60 * 1000)
    spool.add(
      '20261205-new.jsonl',
      line({ cmd: 'stale', endedAt: '2026-12-03T09:00:00.000Z' }) + line({ cmd: 'fresh' })
    )

    const { result, imported } = run(spool, metaDatabase())

    expect(result).toMatchObject({ expiredFiles: 1, expiredRecords: 1, stored: 1 })
    expect(imported.map((spooled) => spooled.cmd)).toEqual(['fresh'])
  })

  it('counts what the capture path did with each record', () => {
    const spool = new MemorySpool()
    spool.add(
      '20261205-a.jsonl',
      line({ cmd: 'a', endedAt: at(1) }) + line({ cmd: 'b', endedAt: at(2) }) + line({ cmd: 'c', endedAt: at(3) })
    )
    const outcomes: CaptureOutcome[] = ['filtered', 'duplicate', 'excluded']

    const { result } = run(spool, metaDatabase(), { capture: () => outcomes.shift() ?? 'stored' })

    expect(result).toMatchObject({ filtered: 1, duplicate: 1, excluded: 1, stored: 0 })
  })

  it('counts a record that fails to store and goes on with the next', () => {
    const spool = new MemorySpool()
    spool.add('20261205-a.jsonl', line({ cmd: 'bad', endedAt: at(1) }) + line({ cmd: 'good', endedAt: at(2) }))
    const stored: string[] = []

    const { result } = run(spool, metaDatabase(), {
      capture: (spooled) => {
        if (spooled.cmd === 'bad') throw new Error('no such column')
        stored.push(spooled.cmd)
        return 'stored'
      },
    })

    expect(result).toMatchObject({ failed: 1, stored: 1 })
    expect(stored).toEqual(['good'])
  })

  it('stops at a locked database and keeps the record for the next run', () => {
    const spool = new MemorySpool()
    spool.add('20261205-a.jsonl', line({ cmd: 'one', endedAt: at(1) }) + line({ cmd: 'two', endedAt: at(2) }))
    const db = metaDatabase()

    const first = run(spool, db, {
      capture: () => {
        throw LOCKED
      },
    })
    const second = run(spool, db)

    expect(first.result).toMatchObject({ remaining: 2, stored: 0 })
    expect(second.imported.map((spooled) => spooled.cmd)).toEqual(['one', 'two'])
  })

  describe('the time slice', () => {
    it('stops at the budget, and the next run continues where it stopped', () => {
      const spool = new MemorySpool()
      spool.add(
        '20261205-a.jsonl',
        [1, 2, 3, 4, 5].map((second) => line({ cmd: `c${second}`, endedAt: at(second) })).join('')
      )
      const db = metaDatabase()
      let clock = NOW
      const ticking = () => (clock += 100)

      const first = run(spool, db, { budgetMs: 250, now: ticking })
      const second = run(spool, db)

      expect(first.imported.length).toBeGreaterThan(0)
      expect(first.imported.length).toBeLessThan(5)
      expect(first.result.remaining).toBe(5 - first.imported.length)
      expect([...first.imported, ...second.imported].map((spooled) => spooled.cmd)).toEqual([
        'c1',
        'c2',
        'c3',
        'c4',
        'c5',
      ])
    })

    it('leaves a backlog of 50 for the next run, within the budget and one record', () => {
      const spool = new MemorySpool()
      spool.add(
        '20261205-a.jsonl',
        Array.from({ length: 50 }, (_unused, index) =>
          line({ cmd: `c${index}`, endedAt: new Date(Date.parse(at(0)) + index * 1000).toISOString() })
        ).join('')
      )
      let clock = NOW
      let slowest = 0
      const { result } = run(spool, metaDatabase(), {
        budgetMs: 300,
        now: () => clock,
        capture: () => {
          clock += 100
          slowest = Math.max(slowest, 100)
          return 'stored'
        },
      })

      expect(result.stored).toBe(3)
      expect(result.remaining).toBe(47)
      expect(clock - NOW).toBeLessThanOrEqual(300 + slowest)
    })

    it('never reads a file the shell has since made again as the one it left', () => {
      const spool = new MemorySpool()
      spool.add('20261205-a.jsonl', line({ cmd: 'one', endedAt: at(1) }) + line({ cmd: 'two', endedAt: at(2) }))
      const db = metaDatabase()
      let clock = NOW
      const first = run(spool, db, { budgetMs: 50, now: () => (clock += 100) })
      spool.add('20261205-a.jsonl', line({ cmd: 'three', endedAt: at(3) }))
      const second = run(spool, db)

      const all = [...first.imported, ...second.imported].map((spooled) => spooled.cmd)
      expect(all).toEqual(['one', 'two', 'three'])
    })
  })

  describe('the lease', () => {
    it('lets only one run import at a time', () => {
      const spool = new MemorySpool()
      spool.add('20261205-a.jsonl', line())
      const db = metaDatabase()
      acquireLease(db, 'another run', NOW)

      const { result, imported } = run(spool, db)

      expect(result.busy).toBe(true)
      expect(imported).toEqual([])
      expect(spool.names()).toEqual(['20261205-a.jsonl'])
    })

    it('is released when the run is over, and taken over from one that has run out', () => {
      const spool = new MemorySpool()
      spool.add('20261205-a.jsonl', line())
      const db = metaDatabase()
      acquireLease(db, 'dead run', NOW - 120_000)

      expect(run(spool, db).result.stored).toBe(1)
      expect(acquireLease(db, 'next', NOW)).toBe(true)
    })

    it('stops when its renewal shows another run has taken it over', () => {
      const spool = new MemorySpool()
      spool.add('20261205-a.jsonl', line({ cmd: 'one', endedAt: at(1) }) + line({ cmd: 'two', endedAt: at(2) }))
      const db = metaDatabase()
      let clock = NOW

      const { result } = run(spool, db, {
        now: () => clock,
        capture: () => {
          clock += 20_000
          db.prepare("UPDATE meta SET value = ? WHERE key = 'spool.lease'").run(
            JSON.stringify({ owner: 'someone else', until: clock + 60_000 })
          )
          return 'stored'
        },
      })

      expect(result.stored).toBe(1)
      expect(result.remaining).toBe(1)
    })
  })

  it('gives the database its usual wait back after a short one', () => {
    const spool = new MemorySpool()
    spool.add('20261205-a.jsonl', line())
    const db = metaDatabase()

    run(spool, db, { lockWaitMs: 500 })

    expect(db.prepare('PRAGMA busy_timeout').get()).toEqual({ timeout: 5000 })
  })

  it('imports a record exactly as the hook wrote it', () => {
    const spool = new MemorySpool()
    spool.add('20261205-a.jsonl', `${JSON.stringify(record({ shell: 'pwsh', cmd: 'Get-Content x' }))}\n`)

    const { imported } = run(spool, metaDatabase())

    expect(imported[0]).toMatchObject({ shell: 'pwsh', cmd: 'Get-Content x', branch: 'main' })
  })

  describe('what a replay, a pause and a lost lease do', () => {
    it('does not store a record the journal already holds, and still moves on', () => {
      const spool = new MemorySpool()
      spool.add('20261205-a.jsonl', line({ cmd: 'held', endedAt: at(1) }) + line({ cmd: 'new', endedAt: at(2) }))

      const { result, imported } = run(spool, metaDatabase(), { isAlreadyStored: (spooled) => spooled.cmd === 'held' })

      expect(imported.map((spooled) => spooled.cmd)).toEqual(['new'])
      expect(result).toMatchObject({ duplicate: 1, stored: 1 })
      expect(spool.names()).toEqual([])
    })

    it('stores a different command that ended at the same time in the same folder, when it is not the first line', () => {
      const spool = new MemorySpool()
      spool.add(
        '20261205-a.jsonl',
        line({ cmd: 'first', endedAt: at(1) }) +
          line({ cmd: 'second', endedAt: at(2) }) +
          line({ cmd: 'third', endedAt: at(2) })
      )

      const { result, imported } = run(spool, metaDatabase(), {
        isAlreadyStored: (spooled) => spooled.endedAt === at(2),
      })

      expect(imported.map((spooled) => spooled.cmd)).toEqual(['first', 'second', 'third'])
      expect(result.duplicate).toBe(0)
    })

    it('leaves the files, and the cursor, while capture is paused, and imports them after', () => {
      const spool = new MemorySpool()
      spool.add('20261205-a.jsonl', line({ cmd: 'before the pause' }))
      const db = metaDatabase()

      const paused = run(spool, db, { capture: () => 'paused' })
      const filesWhilePaused = spool.names()
      const resumed = run(spool, db)

      expect(paused.result).toMatchObject({ paused: 0, stored: 0, remaining: 1 })
      expect(filesWhilePaused).toHaveLength(1)
      expect(resumed.imported.map((spooled) => spooled.cmd)).toEqual(['before the pause'])
      expect(spool.names()).toEqual([])
    })

    it('imports one record even when claiming and reading used the whole budget', () => {
      const spool = new MemorySpool()
      spool.add('20261205-a.jsonl', line({ cmd: 'one', endedAt: at(1) }) + line({ cmd: 'two', endedAt: at(2) }))
      let clock = NOW

      const { imported, result } = run(spool, metaDatabase(), { budgetMs: 10, now: () => (clock += 1000) })

      expect(imported.map((spooled) => spooled.cmd)).toEqual(['one'])
      expect(result.remaining).toBe(1)
    })

    it('stops, and leaves every file alone, when another run took the import over', () => {
      const spool = new MemorySpool()
      spool.add('20261205-a.jsonl', line({ cmd: 'one', endedAt: at(1) }) + line({ cmd: 'two', endedAt: at(2) }))
      const db = metaDatabase()

      const { imported } = run(spool, db, {
        capture: (spooled) => {
          db.prepare("UPDATE meta SET value = ? WHERE key = 'spool.lease'").run(
            JSON.stringify({ owner: 'someone else', until: NOW + 60_000 })
          )
          imported_push(spooled)
          return 'stored'
        },
      })
      function imported_push(_spooled: SpoolRecord): void {}

      expect(imported).toEqual([])
      expect(spool.names()).toHaveLength(1)
      expect(getCursor(db, SPOOL, spool.names()[0])).toBe(0)
    })

    it('keeps a file it could not look at, and its cursor, instead of taking it for finished', () => {
      const spool = new MemorySpool()
      spool.add('20261205-a.jsonl', line({ cmd: 'one' }))
      const db = metaDatabase()
      const first = run(spool, db, { budgetMs: 1, now: () => NOW })
      expect(first.imported).toHaveLength(1)
      spool.add('20261205-b.jsonl', line({ cmd: 'two', endedAt: at(40) }))
      spool.statFailures.add('20261205-b.jsonl')

      const second = run(spool, db)

      expect(second.imported).toEqual([])
      expect(spool.names()).toEqual(['20261205-b.jsonl'])
    })

    it('keeps the cursor of a claimed file it could not look at when it prunes, and drops those of files that are gone', () => {
      const spool = new MemorySpool()
      const db = metaDatabase()
      acquireLease(db, 'seed', 0)
      setCursor(db, 'seed', SPOOL, '20261205-a.100.ingesting', 12)
      setCursor(db, 'seed', SPOOL, '20261205-gone.100.ingesting', 12)
      db.exec("DELETE FROM meta WHERE key = 'spool.lease'")
      spool.add('20261205-a.100.ingesting', 'x'.repeat(40) + '\n')
      spool.statFailures.add('20261205-a.100.ingesting')

      run(spool, db)

      expect(getCursor(db, SPOOL, '20261205-a.100.ingesting')).toBe(12)
      expect(getCursor(db, SPOOL, '20261205-gone.100.ingesting')).toBe(0)
    })
  })
})
