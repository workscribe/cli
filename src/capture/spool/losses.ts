// What the spool lost, kept in `meta` so `status` can say so (RFC §3.3, D4): records a shell dropped at the file cap, and
// records or files that sat unimported past 24 hours. Totals, since nothing resets them. `node:sqlite`-free.
import type { MigrationDatabase } from '../../db/migration-types'
import { getMetaValue, setMetaValue } from '../../db/jobs/store'
import { withImmediateTransaction } from '../../db/transaction'

const DROPPED_KEY = 'spool.dropped-records'
const EXPIRED_RECORDS_KEY = 'spool.expired-records'
const EXPIRED_FILES_KEY = 'spool.expired-files'
const UNDECRYPTABLE_KEY = 'spool.undecryptable-records'
const LAST_LOSS_KEY = 'spool.last-loss-at'

export interface SpoolLosses {
  /** Records a shell didn't write because its file was at the size cap */
  droppedRecords: number
  /** Records older than 24 hours when they were read, and never imported */
  expiredRecords: number
  /** Files older than 24 hours, deleted unread (their records can't be counted) */
  expiredFiles: number
  /** Encrypted records this user or machine can't decrypt (another Windows user's, or damaged), skipped */
  undecryptableRecords: number
  /** When something was last lost (ISO), null when nothing ever was */
  lastLossAt: string | null
}

function countOf(db: MigrationDatabase, key: string): number {
  const count = Number(getMetaValue(db, key))
  return Number.isSafeInteger(count) && count > 0 ? count : 0
}

export function readSpoolLosses(db: MigrationDatabase): SpoolLosses {
  return {
    droppedRecords: countOf(db, DROPPED_KEY),
    expiredRecords: countOf(db, EXPIRED_RECORDS_KEY),
    expiredFiles: countOf(db, EXPIRED_FILES_KEY),
    undecryptableRecords: countOf(db, UNDECRYPTABLE_KEY),
    lastLossAt: getMetaValue(db, LAST_LOSS_KEY),
  }
}

type LossCounts = Pick<SpoolLosses, 'droppedRecords' | 'expiredRecords' | 'expiredFiles' | 'undecryptableRecords'>

/** Adds to the totals inside a transaction the caller already holds, so it commits with whatever else that writes. */
export function incrementSpoolLosses(db: MigrationDatabase, losses: LossCounts, at: Date): void {
  if (losses.droppedRecords + losses.expiredRecords + losses.expiredFiles + losses.undecryptableRecords === 0) return
  const totals = readSpoolLosses(db)
  setMetaValue(db, DROPPED_KEY, String(totals.droppedRecords + losses.droppedRecords))
  setMetaValue(db, EXPIRED_RECORDS_KEY, String(totals.expiredRecords + losses.expiredRecords))
  setMetaValue(db, EXPIRED_FILES_KEY, String(totals.expiredFiles + losses.expiredFiles))
  setMetaValue(db, UNDECRYPTABLE_KEY, String(totals.undecryptableRecords + losses.undecryptableRecords))
  setMetaValue(db, LAST_LOSS_KEY, at.toISOString())
}

/** Adds what one run lost to the totals; nothing is written for a run that lost nothing. */
export function addSpoolLosses(db: MigrationDatabase, losses: LossCounts, at: Date): void {
  if (losses.droppedRecords + losses.expiredRecords + losses.expiredFiles + losses.undecryptableRecords === 0) return
  withImmediateTransaction(db, () => incrementSpoolLosses(db, losses, at))
}

const plural = (count: number, noun: string): string => `${count} ${noun}${count === 1 ? '' : 's'}`

/** The `status` line's text, or null when nothing was lost. */
export function describeSpoolLosses(losses: SpoolLosses): string | null {
  const parts: string[] = []
  if (losses.droppedRecords > 0) parts.push(`${plural(losses.droppedRecords, 'record')} dropped (spool file full)`)
  if (losses.expiredRecords > 0)
    parts.push(`${plural(losses.expiredRecords, 'record')} expired (not imported within 24 hours)`)
  if (losses.expiredFiles > 0)
    parts.push(`${plural(losses.expiredFiles, 'file')} expired unread (not imported within 24 hours)`)
  if (losses.undecryptableRecords > 0) {
    parts.push(
      `${plural(losses.undecryptableRecords, 'record')} couldn't be decrypted (another Windows user's, or damaged)`
    )
  }
  return parts.length > 0 ? parts.join(', ') : null
}
