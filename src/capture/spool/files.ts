// The spool folder on disk (RFC §3.2, §3.4): which files there are, claiming one for import, and reading its records.
// The file system is injected so every rule is tested without one, and the rename that decides who owns a file is the
// only coordination the shell needs: its next append makes a new file.
import fs from 'fs'
import path from 'path'
import { MAX_LINE_LENGTH, SPOOL_FILE_CAP_BYTES, SPOOL_RECORD_MAX_AGE_MS } from './record'

const SPOOL_EXTENSION = '.jsonl'
const CLAIMED_EXTENSION = '.ingesting'
const NEWLINE = 0x0a
// The names a hook gives (`<yyyymmdd>-<session>.jsonl`) and the import gives a claimed file: the folder is the hook's, but
// `_ingest --dir` could be pointed at any folder, and a log of something else must never be renamed or deleted
const SPOOL_FILE_NAME = /^\d{8}-[\w.-]+\.jsonl$/
const CLAIMED_FILE_NAME = /^\d{8}-[\w.-]+\.\d+\.ingesting$/
// What a shell leaves when a file hit its size cap: `<yyyymmdd>-<session>.dropped`, a count of the records it didn't keep.
// Counted by taking it (renamed to `x.dropped.<time>.counted`, so the shell's next count starts a new file), never
// by the 24-hour rule: a loss is worth telling however old
const DROPPED_FILE_NAME = /^\d{8}-[\w.-]+\.dropped$/
const COUNTED_FILE_NAME = /^\d{8}-[\w.-]+\.dropped\.\d+\.counted$/
const DROPPED_COUNT_MAX_BYTES = 32
// A file system's clock for write times can run a little behind `Date.now()`
const FILE_TIME_TOLERANCE_MS = 1000

export interface SpoolFileSystem {
  /** The names in a folder; none when it doesn't exist, and a throw when it can't be listed */
  list(directory: string): string[]
  /** null for a file that is gone */
  stat(filePath: string): { size: number; modifiedAtMs: number } | null
  rename(from: string, to: string): void
  remove(filePath: string): void
  /** The bytes from `offset`, at most `length` of them */
  readRange(filePath: string, offset: number, length: number): Buffer
}

export const nodeSpoolFileSystem: SpoolFileSystem = {
  list(directory) {
    try {
      return fs.readdirSync(directory)
    } catch (error) {
      // Only a folder that isn't there is empty: one that can't be read may hold files `init` has to delete
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
      throw error
    }
  },
  stat(filePath) {
    try {
      const info = fs.lstatSync(filePath)
      // A link is not a file the hook wrote: it is left alone, never read through
      return info.isFile() ? { size: info.size, modifiedAtMs: info.mtimeMs } : null
    } catch {
      return null
    }
  },
  rename: (from, to) => fs.renameSync(from, to),
  remove(filePath) {
    fs.rmSync(filePath, { force: true })
  },
  readRange(filePath, offset, length) {
    const descriptor = fs.openSync(filePath, 'r')
    try {
      const buffer = Buffer.alloc(length)
      const bytesRead = fs.readSync(descriptor, buffer, 0, length, offset)
      return buffer.subarray(0, bytesRead)
    } finally {
      fs.closeSync(descriptor)
    }
  },
}

/** Whether the folder holds anything to import, a look that never opens the database. */
export function hasSpoolFiles(fileSystem: SpoolFileSystem, directory: string): boolean {
  return fileSystem
    .list(directory)
    .some(
      (name) =>
        SPOOL_FILE_NAME.test(name) ||
        CLAIMED_FILE_NAME.test(name) ||
        DROPPED_FILE_NAME.test(name) ||
        COUNTED_FILE_NAME.test(name)
    )
}

/** Deletes a file; one that stays (an antivirus or an editor has it open) is for the next run, and says so. */
function removeQuietly(fileSystem: SpoolFileSystem, filePath: string): boolean {
  try {
    fileSystem.remove(filePath)
    return true
  } catch {
    return false
  }
}

export interface ClaimResult {
  /** Claimed files, left over from an earlier run or claimed now: the ones to read */
  claimed: string[]
  /** Files older than a record may be, deleted unread */
  expired: number
}

/** A name for a claimed file that no file has: the time, and a number after it when two claims share a millisecond. */
function unusedClaimName(fileSystem: SpoolFileSystem, directory: string, name: string, nowMs: number): string {
  const stem = name.slice(0, -SPOOL_EXTENSION.length)
  for (let attempt = 0; ; attempt++) {
    const claimedName = `${stem}.${nowMs + attempt}${CLAIMED_EXTENSION}`
    if (fileSystem.stat(path.join(directory, claimedName)) === null) return claimedName
  }
}

/** Claims `x.jsonl` as `x.<time>.ingesting`; null when the shell has it open, which waits for the next run. */
function claimOne(fileSystem: SpoolFileSystem, directory: string, name: string, nowMs: number): string | null {
  const claimedName = unusedClaimName(fileSystem, directory, name, nowMs)
  try {
    fileSystem.rename(path.join(directory, name), path.join(directory, claimedName))
    return claimedName
  } catch {
    return null
  }
}

/** The count a `.dropped` file holds: a whole number written by a hook, nothing else counts (0). */
function droppedCountOf(text: string): number {
  const count = Number(text.trim())
  return Number.isSafeInteger(count) && count > 0 ? count : 0
}

/**
 * The records shells dropped at the size cap since the last call, from their `.dropped` files, which are consumed:
 * each is renamed away before it is read, so a count a shell adds meanwhile lands in a new file and is never lost. A count
 * is reported only once its file is deleted, so one that can't be deleted waits, uncounted, for the next run instead of
 * being counted twice. A file an earlier run renamed and didn't finish is read again. Only regular files are touched: a
 * link, or anything that isn't a file, is left alone and never opened.
 */
export function takeDroppedCount(fileSystem: SpoolFileSystem, directory: string, nowMs: number): number {
  let total = 0
  for (const name of fileSystem.list(directory).sort()) {
    const isTaken = COUNTED_FILE_NAME.test(name)
    if (!isTaken && !DROPPED_FILE_NAME.test(name)) continue
    const original = path.join(directory, name)
    if (fileSystem.stat(original) === null) continue
    const takenPath = isTaken ? original : path.join(directory, `${name}.${nowMs}.counted`)
    let count: number
    try {
      if (!isTaken) fileSystem.rename(original, takenPath)
      count = droppedCountOf(fileSystem.readRange(takenPath, 0, DROPPED_COUNT_MAX_BYTES).toString('utf-8'))
    } catch {
      continue
    }
    if (removeQuietly(fileSystem, takenPath)) total += count
  }
  return total
}

/** The claimed files in the folder now, whether or not a look at them succeeded: what a cursor may still belong to. */
export function claimedFileNames(fileSystem: SpoolFileSystem, directory: string): string[] {
  return fileSystem.list(directory).filter((name) => CLAIMED_FILE_NAME.test(name))
}

/**
 * Deletes what is too old to import, then claims each `x.jsonl` by renaming it to `x.<time>.ingesting`. A rename that
 * fails because the shell has the file open is skipped until next time, and the shell's next append makes a new file
 * of the old name, so a claim never replaces what an earlier run left unread. Only files named as the hooks name them
 * are touched.
 */
export function claimSpoolFiles(fileSystem: SpoolFileSystem, directory: string, nowMs: number): ClaimResult {
  let expired = 0
  const claimed: string[] = []
  for (const name of fileSystem.list(directory).sort()) {
    const isSpool = SPOOL_FILE_NAME.test(name)
    if (!isSpool && !CLAIMED_FILE_NAME.test(name)) continue
    const info = fileSystem.stat(path.join(directory, name))
    if (info === null) continue
    if (nowMs - info.modifiedAtMs > SPOOL_RECORD_MAX_AGE_MS) {
      if (removeQuietly(fileSystem, path.join(directory, name))) expired++
      continue
    }
    const claimedName = isSpool ? claimOne(fileSystem, directory, name, nowMs) : name
    if (claimedName !== null) claimed.push(claimedName)
  }
  return { claimed, expired }
}

export interface SpoolLine {
  text: string
  /** Where the next line starts, so a cursor kept after this line resumes after it */
  endOffset: number
}

export interface UnreadLines {
  lines: SpoolLine[]
  /** Whether what was read ran to the end of the file: false when the cap cut it short and more is left */
  reachedEnd: boolean
}

/**
 * The complete lines of a file from `offset`, at most `limitBytes` of it (the cap by default). A last line with no
 * newline yet is not a record: it stays unread, unless the whole chunk read has no newline at all and is longer than a
 * record can be, which is skipped, so a damaged file doesn't hold the cursor until it expires.
 */
export function readUnreadLines(
  fileSystem: SpoolFileSystem,
  filePath: string,
  offset: number,
  limitBytes: number = SPOOL_FILE_CAP_BYTES
): UnreadLines {
  const info = fileSystem.stat(filePath)
  // A file that can't be looked at isn't a file that has ended: it is left, with its cursor, for the next run
  if (info === null) return { lines: [], reachedEnd: false }
  if (offset >= info.size) return { lines: [], reachedEnd: true }
  const length = Math.min(info.size - offset, Math.min(limitBytes, SPOOL_FILE_CAP_BYTES))
  let bytes: Buffer
  try {
    bytes = fileSystem.readRange(filePath, offset, length)
  } catch {
    return { lines: [], reachedEnd: false } // gone or locked since the look: the next run reads it
  }
  const lines: SpoolLine[] = []
  let lineStart = 0
  for (let index = bytes.indexOf(NEWLINE); index !== -1; index = bytes.indexOf(NEWLINE, lineStart)) {
    const text = bytes.toString('utf8', lineStart, index).replace(/\r$/, '')
    lines.push({ text, endOffset: offset + index + 1 })
    lineStart = index + 1
  }
  if (lines.length === 0 && bytes.length > MAX_LINE_LENGTH) lines.push({ text: '', endOffset: offset + bytes.length })
  // What was returned, not what was asked for: a short read doesn't reach the end
  return { lines, reachedEnd: offset + bytes.length >= info.size }
}

/**
 * Deletes, unread, every waiting file written since `uninstall`. For the `init` that follows: a shell whose hook is too
 * old to see the marker went on writing, and those commands were run while capture was off. A file last written before
 * that holds only earlier commands and stays. It throws when the folder can't be listed or a file can't be deleted, so
 * capture isn't turned on with such a record still waiting. `uninstalledAtMs` null (not known) deletes them all.
 */
export function discardSpoolFiles(
  fileSystem: SpoolFileSystem,
  directory: string,
  uninstalledAtMs: number | null
): void {
  for (const name of fileSystem.list(directory)) {
    if (!SPOOL_FILE_NAME.test(name) && !CLAIMED_FILE_NAME.test(name)) continue
    const filePath = path.join(directory, name)
    // A file that can't be looked at can't be shown to be older, so it goes
    const info = fileSystem.stat(filePath)
    const isOlder =
      uninstalledAtMs !== null && info !== null && info.modifiedAtMs < uninstalledAtMs - FILE_TIME_TOLERANCE_MS
    if (!isOlder) fileSystem.remove(filePath)
  }
}

/** Deletes a claimed file once it has nothing left to import. */
export function removeSpoolFile(fileSystem: SpoolFileSystem, directory: string, name: string): boolean {
  return removeQuietly(fileSystem, path.join(directory, name))
}
