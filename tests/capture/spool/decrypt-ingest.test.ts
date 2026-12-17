import { describe, it, expect } from 'vitest'
import { ingestSpool } from '../../../src/capture/spool/ingest'
import { readSpoolLosses } from '../../../src/capture/spool/losses'
import { acquireLease, getCursor } from '../../../src/capture/spool/state'
import type { Decryption, SpoolDecryptor, SpoolRecord } from '../../../src/capture/spool/record'
import { line, MemorySpool, metaDatabase, NOW, SPOOL } from './helpers'

/** What a PowerShell hook writes, with base64 standing in for DPAPI: the decryptors below read it back. */
const encrypted = (overrides: Partial<SpoolRecord> = {}): string =>
  `${Buffer.from(line(overrides).trim(), 'utf-8').toString('base64')}\n`
const UNREADABLE = 'AAAAunreadable\n'
const at = (second: number) => `2026-12-05T09:14:${String(second).padStart(2, '0')}.000Z`

/** Reads the stand-in encryption; a line that isn't it is "another user's". */
const standIn: SpoolDecryptor = (lines) =>
  lines.map((encryptedLine): Decryption => {
    const text = Buffer.from(encryptedLine, 'base64').toString('utf-8')
    return text.startsWith('{') ? { kind: 'text', text } : { kind: 'undecryptable' }
  })
const notRunning: SpoolDecryptor = (lines) => lines.map((): Decryption => ({ kind: 'unavailable' }))

function run(
  spool: MemorySpool,
  decrypt: SpoolDecryptor,
  db = metaDatabase(),
  now: () => number = () => NOW,
  outcome: 'stored' | 'paused' = 'stored'
) {
  const imported: string[] = []
  const result = ingestSpool({
    spoolDirectory: SPOOL,
    getDatabase: () => db,
    fileSystem: spool,
    now,
    owner: 'test',
    decrypt,
    capture: (record) => (imported.push(record.cmd), outcome),
  })
  return { db, result, imported }
}

describe('ingestSpool with encrypted records', () => {
  it('imports encrypted and plaintext records together, in the order they ended', () => {
    const spool = new MemorySpool()
    spool.add(
      '20261205-ps.jsonl',
      encrypted({ cmd: 'one', endedAt: at(1) }) + encrypted({ cmd: 'three', endedAt: at(3) })
    )
    spool.add('20261205-bash.jsonl', line({ cmd: 'two', endedAt: at(2) }))

    const { result, imported } = run(spool, standIn)

    expect(imported).toEqual(['one', 'two', 'three'])
    expect(result).toMatchObject({ stored: 3, undecryptable: 0, remaining: 0 })
    expect(spool.names()).toEqual([])
  })

  it('starts no decryptor when nothing is encrypted', () => {
    const spool = new MemorySpool()
    spool.add('20261205-bash.jsonl', line({ cmd: 'plain' }))
    const neverCalled: SpoolDecryptor = () => {
      throw new Error('nothing to decrypt')
    }

    expect(run(spool, neverCalled).result.stored).toBe(1)
  })

  it('skips a record it cannot decrypt, counts it with its cursor, and imports the rest', () => {
    const spool = new MemorySpool()
    spool.add(
      '20261205-ps.jsonl',
      encrypted({ cmd: 'before', endedAt: at(1) }) + UNREADABLE + encrypted({ cmd: 'after', endedAt: at(3) })
    )

    const { db, result, imported } = run(spool, standIn)

    expect(imported).toEqual(['before', 'after'])
    expect(result).toMatchObject({ stored: 2, undecryptable: 1, invalid: 0 })
    expect(readSpoolLosses(db).undecryptableRecords).toBe(1)
    expect(spool.names()).toEqual([])
  })

  it('counts an unreadable record once, however often the file is read again', () => {
    const spool = new MemorySpool()
    spool.add('20261205-ps.jsonl', UNREADABLE + encrypted({ cmd: 'next', endedAt: at(2) }))
    const db = metaDatabase()

    // Capture is paused at the record after it, so the file stays claimed with its cursor just past the unreadable one
    const first = run(spool, standIn, db, () => NOW, 'paused')
    expect(first.result).toMatchObject({ undecryptable: 1, stored: 0, remaining: 1 })
    expect(getCursor(db, SPOOL, `20261205-ps.${NOW}.ingesting`)).toBeGreaterThan(0)
    expect(readSpoolLosses(db).undecryptableRecords).toBe(1)

    const second = run(spool, standIn, db)
    expect(second.imported).toEqual(['next'])
    expect(second.result.undecryptable).toBe(0)
    expect(readSpoolLosses(db).undecryptableRecords).toBe(1)
    expect(spool.names()).toEqual([])
  })

  it('imports nothing when the import was taken over while it decrypted', () => {
    const spool = new MemorySpool()
    spool.add('20261205-ps.jsonl', encrypted({ cmd: 'mine', endedAt: at(1) }))
    const db = metaDatabase()
    let clock = NOW
    const stalled: SpoolDecryptor = (lines) => {
      clock += 120_000 // the lease runs out, and another run takes the import
      acquireLease(db, 'other', clock)
      return standIn(lines)
    }

    const { imported, result } = run(spool, stalled, db, () => clock)

    expect(imported).toEqual([])
    expect(result.remaining).toBe(1)
    expect(spool.names()).toHaveLength(1)
  })

  it('leaves a file alone, with its cursor where it was, when the decryptor did not run', () => {
    const spool = new MemorySpool()
    spool.add('20261205-ps.jsonl', encrypted({ cmd: 'wait', endedAt: at(1) }))

    const { db, result, imported } = run(spool, notRunning)

    expect(imported).toEqual([])
    expect(result).toMatchObject({ stored: 0, undecryptable: 0, remaining: 1 })
    expect(readSpoolLosses(db).undecryptableRecords).toBe(0)
    expect(spool.names()).toEqual([`20261205-ps.${NOW}.ingesting`])
    expect(getCursor(db, SPOOL, `20261205-ps.${NOW}.ingesting`)).toBe(0)
  })

  it('imports what it can read, and waits from the first line the decryptor did not answer for', () => {
    const spool = new MemorySpool()
    spool.add(
      '20261205-ps.jsonl',
      line({ cmd: 'plain', endedAt: at(1) }) +
        encrypted({ cmd: 'stuck', endedAt: at(2) }) +
        line({ cmd: 'later', endedAt: at(3) })
    )
    const db = metaDatabase()

    const first = run(spool, notRunning, db)
    expect(first.imported).toEqual(['plain'])
    expect(first.result.remaining).toBe(2)
    expect(spool.names()).toHaveLength(1)

    // Next time the decryptor works: the rest is read from where the cursor was
    const second = run(spool, standIn, db)
    expect(second.imported).toEqual(['stuck', 'later'])
    expect(spool.names()).toEqual([])
  })

  it('does not charge the time decrypting to the import budget', () => {
    const spool = new MemorySpool()
    spool.add(
      '20261205-ps.jsonl',
      encrypted({ cmd: 'a', endedAt: at(1) }) +
        encrypted({ cmd: 'b', endedAt: at(2) }) +
        encrypted({ cmd: 'c', endedAt: at(3) })
    )
    const imported: string[] = []
    let clock = NOW
    const slowDecryptor: SpoolDecryptor = (lines) => {
      clock += 1200 // the powershell.exe start
      return standIn(lines)
    }

    ingestSpool({
      spoolDirectory: SPOOL,
      getDatabase: () => metaDatabase(),
      fileSystem: spool,
      now: () => clock,
      owner: 'test',
      budgetMs: 300,
      decrypt: slowDecryptor,
      capture: (record) => {
        clock += 10
        imported.push(record.cmd)
        return 'stored'
      },
    })

    expect(imported).toEqual(['a', 'b', 'c'])
  })
})
