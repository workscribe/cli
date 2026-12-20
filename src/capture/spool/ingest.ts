// The import (RFC §3.4): the records shells spooled become events, through the same capture path as any command, with
// the record's own time and branch. One run at a time (a lease in `meta`), each file resumed from its cursor, the
// records of all files in the order they ended, and a time slice so a backlog never holds up the command that asked.
import path from 'path'
import { randomUUID } from 'crypto'
import type { MigrationDatabase } from '../../db/migration-types'
import { BUSY_TIMEOUT_MS, isDatabaseLocked } from '../../db/transaction'
import type { CaptureOutcome } from '../index'
import {
  claimedFileNames,
  claimSpoolFiles,
  hasSpoolFiles,
  nodeSpoolFileSystem,
  readUnreadLines,
  removeSpoolFile,
  takeDroppedCount,
  type SpoolFileSystem,
  type SpoolLine,
} from './files'
import { BACKGROUND_DECRYPT_TIMEOUT_MS, createDpapiDecryptor } from './dpapi'
import { addSpoolLosses, incrementSpoolLosses } from './losses'
import {
  decodeSpoolLines,
  parseSpoolLine,
  SPOOL_RECORD_MAX_AGE_MS,
  type DecodedLine,
  type SpoolDecryptor,
  type SpoolRecord,
} from './record'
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
  /** Whether the journal already holds this record: what a replay after a crash is told apart from new work by */
  isAlreadyStored?: (record: SpoolRecord) => boolean
  /** Stop after this long, leaving the rest for the next run; none for the hook's background run */
  budgetMs?: number
  /** Wait at most this long for another process's write lock */
  lockWaitMs?: number
  /** Read at most this much of each file per run, so a backlog can't make the read itself outlast the budget */
  readLimitBytes?: number
  /** Decrypts what a PowerShell hook encrypted; by default Windows PowerShell, run once and only when a line is encrypted */
  decrypt?: SpoolDecryptor
  /** How long the default decryptor may take. It isn't charged to `budgetMs`: that starts once the lines are decoded */
  decryptTimeoutMs?: number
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
  /** Records shells dropped at the file cap, from the counts they left */
  droppedRecords: number
  /** Encrypted records this user or machine can't decrypt: skipped */
  undecryptable: number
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
  droppedRecords: 0,
  undecryptable: 0,
  remaining: 0,
  busy: false,
})

interface PendingLine {
  file: string
  /** Where the line ends in its file, which is where a cursor kept after it resumes */
  endOffset: number
  record: SpoolRecord | null
  /** Why there is no record: not one at all, or encrypted and unreadable here */
  gap: 'invalid' | 'undecryptable' | null
  /** When it ended, never later than now; a line that isn't a record, or that ends before the line before it, takes that one's time */
  sortTime: number
  position: number
}

/** A claimed file as read: its lines still as they are on disk. */
interface RawFile {
  name: string
  reachedEnd: boolean
  lines: SpoolLine[]
}

interface ReadFile {
  name: string
  reachedEnd: boolean
  lines: PendingLine[]
  /** Lines left for the next run because the decryptor didn't run: this one and everything after it in the file */
  deferred: number
}

interface ReadContext {
  db: MigrationDatabase
  fileSystem: SpoolFileSystem
  directory: string
  readLimitBytes: number | undefined
}

function readClaimedFile(name: string, { db, fileSystem, directory, readLimitBytes }: ReadContext): RawFile {
  const { lines, reachedEnd } = readUnreadLines(
    fileSystem,
    path.join(directory, name),
    getCursor(db, directory, name),
    readLimitBytes
  )
  return { name, reachedEnd, lines }
}

/**
 * A file's lines as records. From the first line the decryptor didn't answer for, the rest of the file waits: the cursor
 * can't move past a line nobody has read, and the file must not be deleted.
 */
function toReadFile(file: RawFile, decoded: DecodedLine[], nowMs: number): ReadFile {
  const firstUnavailable = decoded.findIndex((line) => line.kind === 'unavailable')
  const kept = firstUnavailable === -1 ? decoded.length : firstUnavailable
  let latest = Number.NEGATIVE_INFINITY
  const pending: PendingLine[] = []
  for (const [position, line] of decoded.slice(0, kept).entries()) {
    const record = line.kind === 'text' ? parseSpoolLine(line.text) : null
    // A running maximum keeps a file's lines in file order, so its cursor only ever moves forward; a clock ahead of
    // this one is read as now, so it can't put a file's later lines after a time that hasn't come
    if (record !== null) latest = Math.max(latest, Math.min(Date.parse(record.endedAt), nowMs))
    const gap = record !== null ? null : line.kind === 'undecryptable' ? 'undecryptable' : 'invalid'
    pending.push({
      file: file.name,
      endOffset: file.lines[position].endOffset,
      record,
      gap,
      sortTime: latest,
      position,
    })
  }
  return {
    name: file.name,
    reachedEnd: file.reachedEnd && firstUnavailable === -1,
    lines: pending,
    deferred: decoded.length - kept,
  }
}

/** Decodes every file's lines in one batch, so a run starts the decryptor at most once. */
function decodeFiles(files: RawFile[], decrypt: SpoolDecryptor, nowMs: number): ReadFile[] {
  const decoded = decodeSpoolLines(
    files.flatMap((file) => file.lines.map((line) => line.text)),
    decrypt
  )
  let start = 0
  return files.map((file) => {
    const slice = decoded.slice(start, start + file.lines.length)
    start += file.lines.length
    return toReadFile(file, slice, nowMs)
  })
}

function inOrder(first: PendingLine, second: PendingLine): number {
  return first.sortTime - second.sortTime || first.file.localeCompare(second.file) || first.position - second.position
}

interface ImportContext {
  db: MigrationDatabase
  owner: string
  directory: string
  capture: IngestOptions['capture']
  isAlreadyStored: IngestOptions['isAlreadyStored']
  now: () => number
  startedAt: number
  budgetMs: number | undefined
  result: IngestResult
}

/**
 * Stores one line, counting what became of it. `wait` means the line is not done with and must stay at the cursor: the
 * database is locked, or capture is paused (commands that ran before the pause are imported after it, not thrown away).
 * `expired` and `undecryptable` are done with too, but their loss is counted by the caller, in the transaction that moves
 * the cursor past them.
 */
function importLine(
  line: PendingLine,
  { capture, isAlreadyStored, now, result }: ImportContext
): 'done' | 'wait' | 'expired' | 'undecryptable' {
  const { record } = line
  if (record === null) {
    if (line.gap === 'undecryptable') return 'undecryptable'
    result.invalid++
  } else if (now() - Date.parse(record.endedAt) > SPOOL_RECORD_MAX_AGE_MS) {
    return 'expired'
  } else if (line.position === 0 && isAlreadyStored?.(record)) {
    // Only the first line a run reads from a file can be a replay (a crash after storing a record, before its cursor
    // moved). Asking of every line would drop a different command that ended in the same instant in the same folder.
    result.duplicate++
  } else {
    try {
      const outcome = capture(record)
      if (outcome === 'paused') return 'wait'
      result[outcome]++
    } catch (error) {
      if (isDatabaseLocked(error)) return 'wait'
      result.failed++
    }
  }
  return 'done'
}

interface QueueResult {
  remaining: number
  processed: Map<string, number>
  /** Another run took the import over: nothing this one saw is still its to change */
  lostLease: boolean
}

/**
 * Imports the queue in order until it is done, out of time, kept waiting or no longer the importer. The cursor moves
 * after a record is stored, and only while this run holds the lease: a crash in between replays that one record, which
 * the journal already holds (`isAlreadyStored`, asked of a file's first line only), and a lock or a pause leaves the cursor where it was, so nothing is
 * lost. At least one line is imported however long the claiming and reading took, or a slow start could starve a backlog.
 */
function importQueue(queue: PendingLine[], context: ImportContext): QueueResult {
  const { db, owner, directory, now, startedAt, budgetMs } = context
  const processed = new Map<string, number>()
  let lastRenewedAt = startedAt
  const stopped = (index: number, lostLease = false): QueueResult => ({
    remaining: queue.length - index,
    processed,
    lostLease,
  })
  for (const [index, line] of queue.entries()) {
    if (index > 0 && budgetMs !== undefined && now() - startedAt >= budgetMs) return stopped(index)
    if (now() - lastRenewedAt >= LEASE_RENEW_EVERY_MS) {
      if (!renewLease(db, owner, now())) return stopped(index, true)
      lastRenewedAt = now()
    }
    const outcome = importLine(line, context)
    if (outcome === 'wait') return stopped(index)
    try {
      // A lost record (expired, or encrypted and unreadable here) is counted in the same transaction as the cursor that
      // passes it: a run that can't move the cursor (a lock, a lost lease) counts nothing, and the run that does count it
      // never sees the record again
      const isLoss = outcome === 'expired' || outcome === 'undecryptable'
      const countLoss = () =>
        incrementSpoolLosses(
          db,
          {
            droppedRecords: 0,
            expiredRecords: outcome === 'expired' ? 1 : 0,
            expiredFiles: 0,
            undecryptableRecords: outcome === 'undecryptable' ? 1 : 0,
          },
          new Date(now())
        )
      const isHeld = setCursor(db, owner, directory, line.file, line.endOffset, isLoss ? countLoss : undefined)
      if (!isHeld) return stopped(index + 1, true)
      if (outcome === 'expired') context.result.expiredRecords++
      if (outcome === 'undecryptable') context.result.undecryptable++
    } catch (error) {
      if (isDatabaseLocked(error)) return stopped(index)
      throw error
    }
    processed.set(line.file, (processed.get(line.file) ?? 0) + 1)
  }
  return { remaining: 0, processed, lostLease: false }
}

/**
 * What one decryptor run is given, at most (plus the one file that crosses it). The decryptor answers each line with its
 * decrypted text in base64, about 4/3 of the line, and its whole reply is refused past 64 MiB, which would fail healthy
 * files with it. Files past the bound wait for the next run, so a backlog makes progress in batches that can succeed.
 */
export const MAX_DECRYPT_BATCH_BYTES = 32 * 1024 * 1024

const bytesOf = (file: RawFile): number => file.lines.reduce((total, line) => total + line.text.length, 0)

/** Reads the claimed files, stopping when the budget or the decrypt batch is spent; the files left unread stay claimed for the next run. */
function readClaimedFiles(
  names: string[],
  context: ReadContext & { isOutOfTime: () => boolean }
): { files: RawFile[]; unread: number } {
  const files: RawFile[] = []
  let batchBytes = 0
  for (const name of names) {
    if (files.length > 0 && (context.isOutOfTime() || batchBytes >= MAX_DECRYPT_BATCH_BYTES)) {
      return { files, unread: names.length - files.length }
    }
    const file = readClaimedFile(name, context)
    batchBytes += bytesOf(file)
    files.push(file)
  }
  return { files, unread: 0 }
}

/**
 * Imports what the shells spooled. A database that stays locked, or capture being paused, leaves the file for the next
 * run with its cursor at the record it reached; a record that can't be stored is counted as failed and skipped. It
 * throws only for a database error that isn't a lock.
 */
export function ingestSpool(options: IngestOptions): IngestResult {
  const { spoolDirectory, capture, isAlreadyStored, budgetMs, lockWaitMs, readLimitBytes } = options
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
    result.droppedRecords = takeDroppedCount(fileSystem, spoolDirectory, startedAt)
    pruneCursors(db, spoolDirectory, claimedFileNames(fileSystem, spoolDirectory))

    const isOutOfTime = () => budgetMs !== undefined && now() - startedAt >= budgetMs
    const { files: rawFiles, unread } = readClaimedFiles(claimed, {
      db,
      fileSystem,
      directory: spoolDirectory,
      readLimitBytes,
      isOutOfTime,
    })
    const decrypt =
      options.decrypt ?? createDpapiDecryptor({ timeoutMs: options.decryptTimeoutMs ?? BACKGROUND_DECRYPT_TIMEOUT_MS })
    const files = decodeFiles(rawFiles, decrypt, startedAt)
    // The decryptor took what time it took; the budget is for importing, so it starts now
    const importStartedAt = now()
    const queue = files.flatMap((file) => file.lines).sort(inOrder)
    // Reading and decrypting can outlast the lease: before the first record reaches the journal, which the lease does
    // not guard, make sure this run still holds the import
    const queued = renewLease(db, owner, importStartedAt)
      ? importQueue(queue, {
          db,
          owner,
          directory: spoolDirectory,
          capture,
          isAlreadyStored,
          now,
          startedAt: importStartedAt,
          budgetMs,
          result,
        })
      : { remaining: queue.length, processed: new Map<string, number>(), lostLease: true }
    result.remaining = queued.remaining + unread + files.reduce((total, file) => total + file.deferred, 0)

    // A run that lost the import leaves every file alone: its successor owns them now
    for (const file of queued.lostLease ? [] : files) {
      const isFinished = file.reachedEnd && (queued.processed.get(file.name) ?? 0) === file.lines.length
      if (isFinished && removeSpoolFile(fileSystem, spoolDirectory, file.name)) {
        deleteCursor(db, spoolDirectory, file.name)
      }
    }
  } catch (error) {
    if (!isDatabaseLocked(error)) throw error
  } finally {
    try {
      // Losses are told even when the run stopped early: the files are already deleted and the counts already taken.
      // Expired and undecryptable records are not here: each was counted with its cursor
      if (hasLease) {
        addSpoolLosses(
          db,
          {
            droppedRecords: result.droppedRecords,
            expiredRecords: 0,
            expiredFiles: result.expiredFiles,
            undecryptableRecords: 0,
          },
          new Date(now())
        )
      }
    } catch {
      // Not told this time; a lost count is not worth failing the import
    }
    try {
      if (hasLease) releaseLease(db, owner)
    } catch {
      // The lease runs out by itself
    }
    if (lockWaitMs !== undefined) db.exec(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS}`)
  }
  return result
}
