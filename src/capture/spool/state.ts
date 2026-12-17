// What the spool import remembers between runs (RFC §3.4), all in `meta`: where it got to in each file, and who is
// importing now. `node:sqlite`-free, like the retention state.
import type { MigrationDatabase } from '../../db/migration-types'
import { deleteMetaValue, getMetaValue, getMetaValuesWithPrefix, setMetaValue } from '../../db/jobs/store'
import { createHash } from 'crypto'
import path from 'path'
import { withImmediateTransaction } from '../../db/transaction'

const CURSOR_PREFIX = 'spool.cursor:'
const DIRECTORY_KEY_LENGTH = 12
const LEASE_KEY = 'spool.lease'
/** Longer than the slowest single record: a 5 s lock wait and a few git calls */
export const LEASE_TTL_MS = 60_000
/** A renewal is a write: made at most this often */
export const LEASE_RENEW_EVERY_MS = 10_000

interface Lease {
  owner: string
  until: number
}

function readLease(db: MigrationDatabase): Lease | null {
  const stored = getMetaValue(db, LEASE_KEY)
  if (stored === null) return null
  try {
    const parsed = JSON.parse(stored) as Partial<Lease>
    return typeof parsed.owner === 'string' && typeof parsed.until === 'number'
      ? { owner: parsed.owner, until: parsed.until }
      : null
  } catch {
    return null
  }
}

/**
 * Which folder a cursor belongs to: a short hash of where it is, so the default folder and one `_ingest --dir` names
 * never share a cursor, or prune each other's. Case and separators don't tell Windows folders apart.
 */
function directoryKeyOf(directory: string): string {
  const identity = path.resolve(directory).replaceAll('\\', '/').toLowerCase()
  return createHash('sha1').update(identity).digest('hex').slice(0, DIRECTORY_KEY_LENGTH)
}

const cursorKeyOf = (directory: string, fileName: string): string =>
  `${CURSOR_PREFIX}${directoryKeyOf(directory)}:${fileName}`

/** The byte offset a claimed file has been imported up to; 0 for one never started. */
export function getCursor(db: MigrationDatabase, directory: string, fileName: string): number {
  const offset = Number(getMetaValue(db, cursorKeyOf(directory, fileName)))
  return Number.isInteger(offset) && offset > 0 ? offset : 0
}

/**
 * Moves a file's cursor, only while `owner` still holds the lease: a run that was suspended past its time and then
 * found another one importing must not write an older position over the successor's. False means it no longer does.
 * `whileHeld` runs in the same transaction, once the lease is confirmed, so what it writes commits with the cursor or not at all.
 */
export function setCursor(
  db: MigrationDatabase,
  owner: string,
  directory: string,
  fileName: string,
  offset: number,
  whileHeld?: () => void
): boolean {
  return withImmediateTransaction(db, () => {
    if (readLease(db)?.owner !== owner) return false
    setMetaValue(db, cursorKeyOf(directory, fileName), String(offset))
    whileHeld?.()
    return true
  })
}

export function deleteCursor(db: MigrationDatabase, directory: string, fileName: string): void {
  deleteMetaValue(db, cursorKeyOf(directory, fileName))
}

/**
 * Forgets a folder's cursors for files that are gone from it, so `meta` doesn't keep a line for every file there ever
 * was. `existingFiles` is what the folder lists, not what was claimed or read: a file that couldn't be looked at once
 * is still there, and keeps its cursor. Other folders' cursors are never touched.
 */
export function pruneCursors(db: MigrationDatabase, directory: string, existingFiles: string[]): void {
  const prefix = `${directoryKeyOf(directory)}:`
  const existing = new Set(existingFiles)
  for (const [keyRest] of getMetaValuesWithPrefix(db, `${CURSOR_PREFIX}${prefix}`)) {
    if (!existing.has(keyRest)) deleteMetaValue(db, `${CURSOR_PREFIX}${prefix}${keyRest}`)
  }
}

/** Takes the right to import unless another run holds it and is still within its time. */
export function acquireLease(db: MigrationDatabase, owner: string, nowMs: number): boolean {
  return withImmediateTransaction(db, () => {
    const held = readLease(db)
    if (held !== null && held.owner !== owner && held.until > nowMs) return false
    setMetaValue(db, LEASE_KEY, JSON.stringify({ owner, until: nowMs + LEASE_TTL_MS }))
    return true
  })
}

/** Extends the lease; false when another run has taken it over, and this one must stop. */
export function renewLease(db: MigrationDatabase, owner: string, nowMs: number): boolean {
  return withImmediateTransaction(db, () => {
    const held = readLease(db)
    if (held === null || held.owner !== owner) return false
    setMetaValue(db, LEASE_KEY, JSON.stringify({ owner, until: nowMs + LEASE_TTL_MS }))
    return true
  })
}

export function releaseLease(db: MigrationDatabase, owner: string): void {
  withImmediateTransaction(db, () => {
    if (readLease(db)?.owner === owner) deleteMetaValue(db, LEASE_KEY)
  })
}
