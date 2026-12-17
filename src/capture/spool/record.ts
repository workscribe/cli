// The spool record (RFC §3.1): one line of JSON per command a shell wrote for later, read back here. Pure.
import { FAILED_EXIT_CODE } from '../hooks/event'
import { DEFAULT_DIALECT, POWERSHELL_DIALECT, type ShellDialect } from '../shell-dialect'

/** A spool file stops growing here; the hook counts what it dropped, and the import never reads past it. */
export const SPOOL_FILE_CAP_BYTES = 5 * 1024 * 1024
/** A record nobody imported is dropped after this long (RFC §3.3 D4). */
export const SPOOL_RECORD_MAX_AGE_MS = 24 * 60 * 60 * 1000
/** A line longer than this is not a record. */
export const MAX_LINE_LENGTH = 64 * 1024
const POWERSHELL_SHELLS = new Set(['pwsh', 'powershell'])

export interface SpoolRecord {
  v: 1
  /** `<shell session id>:<history id>` */
  id: string
  shell: string
  cmd: string
  cwd: string
  ok: boolean
  /** The exit code when the hook knew it, else null */
  exit: number | null
  startedAt: string
  endedAt: string
  /** The branch the hook read; null for a detached HEAD or no repo, absent when it didn't look */
  branch?: string | null
}

const isText = (value: unknown): value is string => typeof value === 'string'
const isTime = (value: unknown): value is string => isText(value) && !Number.isNaN(Date.parse(value))

/** A record from one decoded line, or null for anything that is not a version 1 record. */
export function parseSpoolLine(line: string): SpoolRecord | null {
  if (line.length === 0 || line.length > MAX_LINE_LENGTH) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(line)
  } catch {
    return null
  }
  if (typeof parsed !== 'object' || parsed === null) return null
  const record = parsed as Record<string, unknown>
  const hasExit = record.exit === null || record.exit === undefined || typeof record.exit === 'number'
  const hasBranch = record.branch === undefined || record.branch === null || isText(record.branch)
  const isValid =
    record.v === 1 &&
    isText(record.id) &&
    isText(record.shell) &&
    isText(record.cmd) &&
    record.cmd.trim() !== '' &&
    isText(record.cwd) &&
    typeof record.ok === 'boolean' &&
    isTime(record.startedAt) &&
    isTime(record.endedAt) &&
    hasExit &&
    hasBranch
  if (!isValid) return null
  return {
    v: 1,
    id: record.id as string,
    shell: record.shell as string,
    cmd: record.cmd as string,
    cwd: record.cwd as string,
    ok: record.ok as boolean,
    exit: typeof record.exit === 'number' ? record.exit : null,
    startedAt: record.startedAt as string,
    endedAt: record.endedAt as string,
    ...(record.branch === undefined ? {} : { branch: record.branch as string | null }),
  }
}

/** `pwsh` and `powershell` (5.1) write PowerShell; every other shell a spool is written from reads as POSIX. */
export function dialectOfShell(shell: string): ShellDialect {
  return POWERSHELL_SHELLS.has(shell.toLowerCase()) ? POWERSHELL_DIALECT : DEFAULT_DIALECT
}

/** The exit code to store: the one the hook read, else 0 for a command that succeeded, else "failed, code unknown". */
export function exitCodeOf(record: Pick<SpoolRecord, 'ok' | 'exit'>): number {
  if (record.exit !== null) return record.exit
  return record.ok ? 0 : FAILED_EXIT_CODE
}

/** How long the command ran, never below zero for a clock that stepped back. */
export function durationOf(record: Pick<SpoolRecord, 'startedAt' | 'endedAt'>): number {
  return Math.max(0, Date.parse(record.endedAt) - Date.parse(record.startedAt))
}

/** One line of a spool file once read: the JSON of a record, or why there is none. */
export type DecodedLine =
  | { kind: 'text'; text: string }
  /** Not a record at all: neither JSON nor base64 */
  | { kind: 'invalid' }
  /** Encrypted, and this machine or user can't read it: skipped and counted, since waiting never helps */
  | { kind: 'undecryptable' }
  /** Encrypted, and the decryptor didn't run (no PowerShell, a timeout): left unread, it may work next time */
  | { kind: 'unavailable' }

/** What a decryptor says of each encrypted line it was given, in order. */
export type Decryption = Exclude<DecodedLine, { kind: 'invalid' }>

/** Decrypts a batch of encrypted lines in one go; one answer for each line. */
export type SpoolDecryptor = (encryptedLines: string[]) => Decryption[]

const BASE64_LINE = /^[A-Za-z0-9+/]+={0,2}$/

/** A line a PowerShell hook wrote: base64 of the DPAPI-encrypted JSON (RFC §3.3 D2). */
export function isEncryptedLine(line: string): boolean {
  return BASE64_LINE.test(line)
}

/** A line a shell without encryption wrote (Git Bash): the JSON itself. */
const isPlaintextLine = (line: string): boolean => line.startsWith('{')

/**
 * The lines of one batch as the records' JSON, in order. Plaintext lines pass through; the encrypted ones go to the
 * decryptor together, once, and not at all when there are none, so a spool with nothing encrypted never starts a process.
 */
export function decodeSpoolLines(lines: string[], decrypt: SpoolDecryptor): DecodedLine[] {
  const decoded: (DecodedLine | null)[] = lines.map((line) => {
    if (isPlaintextLine(line)) return { kind: 'text', text: line }
    return isEncryptedLine(line) ? null : { kind: 'invalid' }
  })
  const encryptedIndexes = decoded.flatMap((entry, index) => (entry === null ? [index] : []))
  if (encryptedIndexes.length > 0) {
    const answers = decrypt(encryptedIndexes.map((index) => lines[index]))
    // An answer missing for a line is the decryptor not having run for it, never a verdict on the record
    for (const [position, index] of encryptedIndexes.entries()) {
      decoded[index] = answers.length === encryptedIndexes.length ? answers[position] : { kind: 'unavailable' }
    }
  }
  return decoded as DecodedLine[]
}
