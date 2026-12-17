// A lock between processes, for the few files that more than one `workscribe` may write at once (the configuration and
// the folders file a hook reads). It is a file created exclusively: whoever creates it holds the lock, and a lock older
// than `staleMs` belongs to a process that died, so it is taken over. Synchronous, like the writes it guards.
import fs from 'fs'
import { randomUUID } from 'crypto'
import { sleepSync } from './locked-files'

const DEFAULT_STALE_MS = 10_000
const RETRY_EVERY_MS = 25
/** Waiting past the time a lock goes stale means a dead holder's lock is always taken over before giving up */
const WAIT_BEYOND_STALE_MS = 1000

export interface FileLockOptions {
  /** A lock this old is a dead process's */
  staleMs?: number
  /** Give up waiting after this long and run the work unlocked; by default a little past `staleMs` */
  waitMs?: number
  now?: () => number
  sleep?: (milliseconds: number) => void
}

/** Takes the lock, or null when it is held and not stale. */
function tryTake(lockPath: string, token: string): number | null {
  try {
    const descriptor = fs.openSync(lockPath, 'wx', 0o600)
    fs.writeSync(descriptor, token)
    return descriptor
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return null
    throw error
  }
}

function isStale(lockPath: string, staleMs: number, now: () => number): boolean {
  try {
    return now() - fs.statSync(lockPath).mtimeMs >= staleMs
  } catch {
    return false // gone already: the next try takes it
  }
}

function release(lockPath: string, descriptor: number, token: string): void {
  try {
    fs.closeSync(descriptor)
  } catch {
    // Closed already
  }
  try {
    // Only a lock still ours: a stale lock someone took over is theirs now
    if (fs.readFileSync(lockPath, 'utf-8') === token) fs.unlinkSync(lockPath)
  } catch {
    // Already gone
  }
}

/**
 * Runs `work` while holding the lock at `lockPath`. If the lock can't be taken in time the work runs anyway: a write
 * that must not fail is better done unlocked than not at all. The lock's folder must exist.
 */
export function withFileLock<Result>(lockPath: string, work: () => Result, options: FileLockOptions = {}): Result {
  const staleMs = options.staleMs ?? DEFAULT_STALE_MS
  const waitMs = options.waitMs ?? staleMs + WAIT_BEYOND_STALE_MS
  const now = options.now ?? Date.now
  const sleep = options.sleep ?? sleepSync
  const token = randomUUID()
  const deadline = now() + waitMs
  let descriptor: number | null = null
  try {
    for (;;) {
      descriptor = tryTake(lockPath, token)
      if (descriptor !== null) break
      if (isStale(lockPath, staleMs, now)) {
        try {
          fs.unlinkSync(lockPath)
          continue
        } catch {
          // Someone else took it over first, or it can't be deleted: wait like for any held lock, so a lock that can't be
          // removed ends at the deadline instead of spinning
        }
      }
      if (now() >= deadline) break
      sleep(RETRY_EVERY_MS)
    }
  } catch {
    descriptor = null // a folder that can't hold a lock file must not stop the write
  }
  try {
    return work()
  } finally {
    if (descriptor !== null) release(lockPath, descriptor, token)
  }
}
