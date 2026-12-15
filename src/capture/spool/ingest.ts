// The import (RFC §3.4): the records shells spooled become events, through the same capture path as any command, with
// the record's own time and branch. One run at a time (a lease in `meta`), each file resumed from its cursor, the
// records of all files in the order they ended, and a time slice so a backlog never holds up the command that asked.
import path from 'path'
import { randomUUID } from 'crypto'
import type { MigrationDatabase } from '../../db/migration-types'
import { BUSY_TIMEOUT_MS, isDatabaseLocked } from '../../db/transaction'
import type { CaptureOutcome } from '../index'
import {
  claimSpoolFiles,
  hasSpoolFiles,
  nodeSpoolFileSystem,
  readUnreadLines,
  removeSpoolFile,
  type SpoolFileSystem,
} from './files'
import { decodeSpoolLines, parseSpoolLine, SPOOL_RECORD_MAX_AGE_MS, type SpoolRecord } from './record'
import {
  acquireLease,
  deleteCursor,
  getCursor,
  LEASE_RENEW_EVERY_MS,
  pruneCursors,
  releaseLease,
  renewLease,
  setCursor,
} from './state'

export interface IngestOptions {
  spoolDirectory: string
  /** The database, asked for only when there is something to import: an empty folder never opens it */
  getDatabase: () => MigrationDatabase
  /** Stores one record through the capture path */
  capture: (record: SpoolRecord) => CaptureOutcome
  /** Stop after this long, leaving the rest for the next run; none for the hook's background run */
  budgetMs?: number
  /** Wait at most this long for another process's write lock */
  lockWaitMs?: number
  /** Read at most this much of each file per run, so a backlog can't make the read itself outlast the budget */
  readLimitBytes?: number
  fileSystem?: SpoolFileSystem
  now?: () => number
  owner?: string
}

export interface IngestResult {
  stored: number
  filtered: number
  duplicate: number
  paused: number
  excluded: number
  /** `capture` threw something other than a locked database */
  failed: number
  /** A line that isn't a version 1 record, or that couldn't be decoded */
  invalid: number
  /** A record older than 24 hours, and the files that were */
  expiredRecords: number
  expiredFiles: number
  /** Records left for the next run (at least one for each file not read): out of time, or the database was locked */
  remaining: number
  /** Another run holds the import */
  busy: boolean
}

const emptyResult = (): IngestResult => ({
  stored: 0,
  filtered: 0,
  duplicate: 0,
  paused: 0,
  excluded: 0,
  failed: 0,
  invalid: 0,
  expiredRecords: 0,
  expiredFiles: 0,
  remaining: 0,
  busy: false,
})

interface PendingLine {
  file: string
  /** Where the line ends in its file, which is where a cursor kept after it resumes */
  endOffset: number
  record: SpoolRecord | null
  /** When it ended, never later than now; a line that isn't a record, or that ends before the line before it, takes that one's time */
  sortTime: number
  position: number
}

interface ReadFile {
  name: string
  reachedEnd: boolean
  lines: PendingLine[]
}

interface ReadContext {
  db: MigrationDatabase
  fileSystem: SpoolFileSystem
  directory: string
  nowMs: number
  readLimitBytes: number | undefined
}

function readClaimedFile(name: string, { db, fileSystem, directory, nowMs, readLimitBytes }: ReadContext): ReadFile {
  const { lines, reachedEnd } = readUnreadLines(
    fileSystem,
    path.join(directory, name),
    getCursor(db, name),
    readLimitBytes
  )
  const decoded = decodeSpoolLines(lines.map((line) => line.text))
  let latest = Number.NEGATIVE_INFINITY
  const pending = lines.map((line, position): PendingLine => {
    const text = decoded[position]
    const record = text === null || text === undefined ? null : parseSpoolLine(text)
    // A running maximum keeps a file's lines in file order, so its cursor only ever moves forward; a clock ahead of
    // this one is read as now, so it can't put a file's later lines after a time that hasn't come
    if (record !== null) latest = Math.max(latest, Math.min(Date.parse(record.endedAt), nowMs))
    return { file: name, endOffset: line.endOffset, record, sortTime: latest, position }
  })
  return { name, reachedEnd, lines: pending }
}

function inOrder(first: PendingLine, second: PendingLine): number {
  return first.sortTime - second.sortTime || first.file.localeCompare(second.file) || first.position - second.position
}

interface ImportContext {
  db: MigrationDatabase
  owner: string
  capture: IngestOptions['capture']
  now: () => number
  startedAt: number
  budgetMs: number | undefined
  result: IngestResult
}

/** Stores one line, counting what became of it; false when the database is locked and the line must wait. */
function importLine(line: PendingLine, { capture, now, result }: ImportContext): boolean {
  if (line.record === null) {
    result.invalid++
  } else if (now() - Date.parse(line.record.endedAt) > SPOOL_RECORD_MAX_AGE_MS) {
    result.expiredRecords++
  } else {
    try {
      result[capture(line.record)]++
    } catch (error) {
      if (isDatabaseLocked(error)) return false
      result.failed++
    }
  }
  return true
}

/**
 * Imports the queue in order until it is done, out of time, locked out or no longer the importer. The cursor moves
 * after a record is stored: a crash in between replays that one record, which the duplicate test drops (it is the last
 * row and ended at the same time), and a locked database leaves the cursor where it was, so nothing is ever lost.
 * Returns how many lines were not reached, and how many of each file were.
 */
function importQueue(
  queue: PendingLine[],
  context: ImportContext
): { remaining: number; processed: Map<string, number> } {
  const { db, owner, now, startedAt, budgetMs } = context
  const processed = new Map<string, number>()
  let lastRenewedAt = startedAt
  for (const [index, line] of queue.entries()) {
    const isOutOfTime = budgetMs !== undefined && now() - startedAt >= budgetMs
    const mustRenew = now() - lastRenewedAt >= LEASE_RENEW_EVERY_MS
    if (isOutOfTime || (mustRenew && !renewLease(db, owner, now())))
      return { remaining: queue.length - index, processed }
    if (mustRenew) lastRenewedAt = now()
    if (!importLine(line, context)) return { remaining: queue.length - index, processed }
    try {
      setCursor(db, line.file, line.endOffset)
    } catch (error) {
      if (isDatabaseLocked(error)) return { remaining: queue.length - index, processed }
      throw error
    }
    processed.set(line.file, (processed.get(line.file) ?? 0) + 1)
  }
  return { remaining: 0, processed }
}

/** Reads the claimed files, stopping when the budget is spent; the files left unread stay claimed for the next run. */
function readClaimedFiles(
  names: string[],
  context: ReadContext & { isOutOfTime: () => boolean }
): { files: ReadFile[]; unread: number } {
  const files: ReadFile[] = []
  for (const name of names) {
    if (files.length > 0 && context.isOutOfTime()) return { files, unread: names.length - files.length }
    files.push(readClaimedFile(name, context))
  }
  return { files, unread: 0 }
}

/**
 * Imports what the shells spooled. A database that stays locked or a record that can't be stored leaves it for the
 * next run, and the cursor says exactly where that is; it throws only for a database error that isn't a lock.
 */
export function ingestSpool(options: IngestOptions): IngestResult {
  const { spoolDirectory, capture, budgetMs, lockWaitMs, readLimitBytes } = options
  const fileSystem = options.fileSystem ?? nodeSpoolFileSystem
  const now = options.now ?? Date.now
  const result = emptyResult()
  if (!hasSpoolFiles(fileSystem, spoolDirectory)) return result

  const db = options.getDatabase()
  const owner = options.owner ?? randomUUID()
  const startedAt = now()
  if (lockWaitMs !== undefined) db.exec(`PRAGMA busy_timeout = ${Math.max(0, Math.floor(lockWaitMs))}`)
  let hasLease = false
  try {
    if (!acquireLease(db, owner, startedAt)) return { ...result, busy: true }
    hasLease = true
    const { claimed, expired } = claimSpoolFiles(fileSystem, spoolDirectory, startedAt)
    result.expiredFiles = expired
    pruneCursors(db, claimed)

    const isOutOfTime = () => budgetMs !== undefined && now() - startedAt >= budgetMs
    const { files, unread } = readClaimedFiles(claimed, {
      db,
      fileSystem,
      directory: spoolDirectory,
      nowMs: startedAt,
      readLimitBytes,
      isOutOfTime,
    })
    const queue = files.flatMap((file) => file.lines).sort(inOrder)
    const { remaining, processed } = importQueue(queue, { db, owner, capture, now, startedAt, budgetMs, result })
    result.remaining = remaining + unread

    for (const file of files) {
      const isFinished = file.reachedEnd && (processed.get(file.name) ?? 0) === file.lines.length
      if (isFinished && removeSpoolFile(fileSystem, spoolDirectory, file.name)) deleteCursor(db, file.name)
    }
  } catch (error) {
    if (!isDatabaseLocked(error)) throw error
  } finally {
    try {
      if (hasLease) releaseLease(db, owner)
    } catch {
      // The lease runs out by itself
    }
    if (lockWaitMs !== undefined) db.exec(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS}`)
  }
  return result
}
