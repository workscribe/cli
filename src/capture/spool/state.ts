// What the spool import remembers between runs (RFC §3.4), all in `meta`: where it got to in each file, and who is
// importing now. `node:sqlite`-free, like the retention state.
import type { MigrationDatabase } from '../../db/migration-types'
import { deleteMetaValue, getMetaValue, getMetaValuesWithPrefix, setMetaValue } from '../../db/jobs/store'
import { withImmediateTransaction } from '../../db/transaction'

const CURSOR_PREFIX = 'spool.cursor:'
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

/** The byte offset a claimed file has been imported up to; 0 for one never started. */
export function getCursor(db: MigrationDatabase, fileName: string): number {
  const offset = Number(getMetaValue(db, `${CURSOR_PREFIX}${fileName}`))
  return Number.isInteger(offset) && offset > 0 ? offset : 0
}

export function setCursor(db: MigrationDatabase, fileName: string, offset: number): void {
  setMetaValue(db, `${CURSOR_PREFIX}${fileName}`, String(offset))
}

export function deleteCursor(db: MigrationDatabase, fileName: string): void {
  deleteMetaValue(db, `${CURSOR_PREFIX}${fileName}`)
}

/** Forgets the cursors of files that are gone, so `meta` doesn't keep a line for every file there ever was. */
export function pruneCursors(db: MigrationDatabase, existingFiles: string[]): void {
  const existing = new Set(existingFiles)
  for (const fileName of getMetaValuesWithPrefix(db, CURSOR_PREFIX).keys()) {
    if (!existing.has(fileName)) deleteCursor(db, fileName)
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
