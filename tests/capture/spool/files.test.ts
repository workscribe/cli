import { describe, it, expect } from 'vitest'
import path from 'path'
import {
  claimedFileNames,
  claimSpoolFiles,
  discardSpoolFiles,
  hasSpoolFiles,
  readUnreadLines,
} from '../../../src/capture/spool/files'
import { SPOOL_FILE_CAP_BYTES } from '../../../src/capture/spool/record'
import { MemorySpool, NOW, SPOOL } from './helpers'

describe('hasSpoolFiles', () => {
  it('is false for a folder that is empty or missing, and for files that are not the spool', () => {
    const spool = new MemorySpool()
    expect(hasSpoolFiles(spool, SPOOL)).toBe(false)
    spool.add('notes.txt', 'x')
    expect(hasSpoolFiles(spool, SPOOL)).toBe(false)
  })

  it('is true for a spool file and for one an earlier run claimed', () => {
    const spool = new MemorySpool()
    spool.add('20261205-a.jsonl', 'x')
    expect(hasSpoolFiles(spool, SPOOL)).toBe(true)
    const claimed = new MemorySpool()
    claimed.add('20261205-a.1.ingesting', 'x')
    expect(hasSpoolFiles(claimed, SPOOL)).toBe(true)
  })
})

describe('hasSpoolFiles and the drop counts', () => {
  it('is true for a count a shell left, so a folder with nothing else is still looked at', () => {
    const spool = new MemorySpool()
    spool.add('20261205-a.dropped', '3')
    expect(hasSpoolFiles(spool, SPOOL)).toBe(true)
    const taken = new MemorySpool()
    taken.add('20261205-a.dropped.1.counted', '3')
    expect(hasSpoolFiles(taken, SPOOL)).toBe(true)
  })

  it('does not claim or expire a count as a record file', () => {
    const spool = new MemorySpool()
    spool.add('20261205-a.dropped', '3', NOW - 48 * 60 * 60 * 1000)

    expect(claimSpoolFiles(spool, SPOOL, NOW)).toEqual({ claimed: [], expired: 0 })
    expect(spool.names()).toEqual(['20261205-a.dropped'])
  })
})

describe('claimSpoolFiles', () => {
  it("renames a spool file to a name of its own, so the shell's next append starts a new file", () => {
    const spool = new MemorySpool()
    spool.add('20261205-a.jsonl', 'one\n')

    const { claimed } = claimSpoolFiles(spool, SPOOL, NOW)

    expect(claimed).toEqual([`20261205-a.${NOW}.ingesting`])
    expect(spool.names()).toEqual([`20261205-a.${NOW}.ingesting`])
  })

  it('never replaces what an earlier run left unread, when the shell has made the file again', () => {
    const spool = new MemorySpool()
    spool.add('20261205-a.100.ingesting', 'left\n')
    spool.add('20261205-a.jsonl', 'new\n')

    const { claimed } = claimSpoolFiles(spool, SPOOL, NOW)

    expect(claimed).toHaveLength(2)
    expect(spool.textOf('20261205-a.100.ingesting')).toBe('left\n')
    expect(spool.textOf(`20261205-a.${NOW}.ingesting`)).toBe('new\n')
  })

  it('skips a file the shell has open until next time', () => {
    const spool = new MemorySpool()
    spool.add('20261205-a.jsonl', 'one\n')
    spool.renameFailures.add('20261205-a.jsonl')

    expect(claimSpoolFiles(spool, SPOOL, NOW).claimed).toEqual([])
    expect(spool.names()).toEqual(['20261205-a.jsonl'])
  })

  it('deletes a file older than 24 hours without reading it', () => {
    const spool = new MemorySpool()
    spool.add('20261203-old.jsonl', 'one\n', NOW - 25 * 60 * 60 * 1000)
    spool.add('20261205-new.jsonl', 'one\n')

    const { claimed, expired } = claimSpoolFiles(spool, SPOOL, NOW)

    expect(expired).toBe(1)
    expect(spool.removed).toEqual(['20261203-old.jsonl'])
    expect(claimed).toHaveLength(1)
  })
})

describe('readUnreadLines', () => {
  const claimedFilePath = path.join(SPOOL, 'f.ingesting')

  it('reads the complete lines from the cursor, with where each ends', () => {
    const spool = new MemorySpool()
    spool.add('f.ingesting', 'one\ntwo\r\nthree\n')

    const { lines, reachedEnd } = readUnreadLines(spool, claimedFilePath, 4)

    expect(lines).toEqual([
      { text: 'two', endOffset: 9 },
      { text: 'three', endOffset: 15 },
    ])
    expect(reachedEnd).toBe(true)
  })

  it('leaves a last line with no newline unread', () => {
    const spool = new MemorySpool()
    spool.add('f.ingesting', 'one\npartial')

    expect(readUnreadLines(spool, claimedFilePath, 0).lines).toEqual([{ text: 'one', endOffset: 4 }])
  })

  it('counts a multi-byte line in bytes, so a cursor lands on the next line', () => {
    const spool = new MemorySpool()
    spool.add('f.ingesting', 'é\nb\n')

    expect(readUnreadLines(spool, claimedFilePath, 0).lines.map((line) => line.endOffset)).toEqual([3, 5])
  })

  it('reads nothing from a file that is gone (not the end of it) or finished', () => {
    const spool = new MemorySpool()
    spool.add('f.ingesting', 'one\n')
    expect(readUnreadLines(spool, path.join(SPOOL, 'gone'), 0)).toEqual({ lines: [], reachedEnd: false })
    expect(readUnreadLines(spool, claimedFilePath, 4)).toEqual({ lines: [], reachedEnd: true })
  })

  it('reads at most the cap, and says there is more', () => {
    const spool = new MemorySpool()
    spool.add('f.ingesting', `${'x'.repeat(100)}\n`.repeat(Math.ceil((SPOOL_FILE_CAP_BYTES + 5000) / 101)))

    const { lines, reachedEnd } = readUnreadLines(spool, claimedFilePath, 0)

    expect(reachedEnd).toBe(false)
    expect(lines.at(-1)?.endOffset).toBeLessThanOrEqual(SPOOL_FILE_CAP_BYTES)
  })
})

describe('claimSpoolFiles and what it never touches', () => {
  it('leaves a file that is not named as a hook names its files, expired or not', () => {
    const spool = new MemorySpool()
    spool.add('session.jsonl', 'x\n', NOW - 48 * 60 * 60 * 1000)
    spool.add('20261205-a.jsonl.bak', 'x\n')

    const { claimed, expired } = claimSpoolFiles(spool, SPOOL, NOW)

    expect(claimed).toEqual([])
    expect(expired).toBe(0)
    expect(spool.names()).toEqual(['20261205-a.jsonl.bak', 'session.jsonl'])
  })

  it('does not count, or stop at, an expired file it cannot delete', () => {
    const spool = new MemorySpool()
    spool.add('20261203-old.jsonl', 'x\n', NOW - 48 * 60 * 60 * 1000)
    spool.add('20261205-a.jsonl', 'one\n')
    spool.removeFailures = true

    const { claimed, expired } = claimSpoolFiles(spool, SPOOL, NOW)

    expect(expired).toBe(0)
    expect(claimed).toHaveLength(1)
  })
})

describe('readUnreadLines limits', () => {
  const claimedFilePath = path.join(SPOOL, 'f.ingesting')

  it('reads at most the limit it is given, and says there is more', () => {
    const spool = new MemorySpool()
    spool.add('f.ingesting', 'one\ntwo\nthree\n')

    const { lines, reachedEnd } = readUnreadLines(spool, claimedFilePath, 0, 8)

    expect(lines.map((spooled) => spooled.text)).toEqual(['one', 'two'])
    expect(reachedEnd).toBe(false)
  })

  it('skips a chunk with no newline that is longer than any record, so the cursor can move on', () => {
    const spool = new MemorySpool()
    spool.add('f.ingesting', `${'x'.repeat(70_000)}\nnext\n`)

    const first = readUnreadLines(spool, claimedFilePath, 0, 66_000)

    expect(first.lines).toEqual([{ text: '', endOffset: 66_000 }])
    expect(first.reachedEnd).toBe(false)
  })

  it('reads nothing, to try again, from a file that stopped being readable', () => {
    const spool = new MemorySpool()
    spool.add('f.ingesting', 'one\n')
    spool.readFailures.add('f.ingesting')

    expect(readUnreadLines(spool, claimedFilePath, 0)).toEqual({ lines: [], reachedEnd: false })
  })
})

describe('a claim never replaces a claimed file', () => {
  it('takes the next free name when the time of its claim is already used', () => {
    const spool = new MemorySpool()
    spool.add(`20261205-a.${NOW}.ingesting`, 'left\n')
    spool.add('20261205-a.jsonl', 'new\n')

    const { claimed } = claimSpoolFiles(spool, SPOOL, NOW)

    expect(spool.textOf(`20261205-a.${NOW}.ingesting`)).toBe('left\n')
    expect(spool.textOf(`20261205-a.${NOW + 1}.ingesting`)).toBe('new\n')
    expect(claimed).toHaveLength(2)
  })
})

describe('claimedFileNames', () => {
  it('lists the claimed files in the folder, whatever a look at them says', () => {
    const spool = new MemorySpool()
    spool.add('20261205-a.100.ingesting', 'x\n')
    spool.add('20261205-b.jsonl', 'x\n')
    spool.statFailures.add('20261205-a.100.ingesting')

    expect(claimedFileNames(spool, SPOOL)).toEqual(['20261205-a.100.ingesting'])
  })
})

describe('readUnreadLines and the end of a file', () => {
  const claimedFilePath = path.join(SPOOL, 'f.ingesting')

  it('is not the end for a file that could not be looked at', () => {
    const spool = new MemorySpool()
    spool.add('f.ingesting', 'one\n')
    spool.statFailures.add('f.ingesting')

    expect(readUnreadLines(spool, claimedFilePath, 0)).toEqual({ lines: [], reachedEnd: false })
  })

  it('is not the end when a read stopped short of what was asked for', () => {
    const spool = new MemorySpool()
    spool.add('f.ingesting', 'one\ntwo\nthree\n')
    spool.shortReadBytes = 6

    const { lines, reachedEnd } = readUnreadLines(spool, claimedFilePath, 0)

    expect(lines.map((spooled) => spooled.text)).toEqual(['one'])
    expect(reachedEnd).toBe(false)
  })
})

describe('discardSpoolFiles', () => {
  it('deletes the files waiting to be imported, claimed or not, and nothing else', () => {
    const spool = new MemorySpool()
    for (const name of ['20261224-a.jsonl', '20261224-a.1.ingesting', '20261224-a.dropped', 'other.jsonl']) {
      spool.add(name, 'x')
    }

    discardSpoolFiles(spool, SPOOL, null)

    expect([...spool.list(SPOOL)].sort()).toEqual(['20261224-a.dropped', 'other.jsonl'])
  })

  it('keeps a file last written before the uninstall', () => {
    const spool = new MemorySpool()
    spool.add('20261224-before.jsonl', 'x', 5_000)
    spool.add('20261224-after.jsonl', 'x', 20_000)

    discardSpoolFiles(spool, SPOOL, 10_000)

    expect(spool.names()).toEqual(['20261224-before.jsonl'])
  })

  it('throws when a file cannot be deleted', () => {
    const spool = new MemorySpool()
    spool.add('20261224-a.jsonl', 'x')
    spool.removeFailures = true

    expect(() => discardSpoolFiles(spool, SPOOL, null)).toThrow('EBUSY')
  })
})
