import fs from 'fs'

// On Windows a folder or file an editor, terminal, coding agent or antivirus has open can't be deleted or renamed,
// but only for a moment: the same call a little later works. These helpers wait that moment out.

const DELETE_RETRIES = 5
const DELETE_RETRY_DELAY_MS = 200
const RENAME_RETRIES = 5
const RENAME_RETRY_DELAY_MS = 100
const LOCKED_FILE_CODES = new Set(['EBUSY', 'EPERM', 'EACCES'])
const HOME_PREFIX = /^~[\\/]/
// PowerShell reads these typographic quotes as quote characters too (a profile named O’Brien), so each is doubled
const POWERSHELL_QUOTES = /['\u2018\u2019\u201A\u201B]/g
// Atomics.wait sleeps on a value nothing will ever change: a one-slot buffer that holds 0 and is waited on at 0
const WAIT_BUFFER_BYTES = 4
const WAIT_INDEX = 0
const NEVER_NOTIFIED_VALUE = 0

/** Deletes a folder and everything in it; Node itself retries a locked one (EBUSY, EPERM, ENOTEMPTY). */
export function removeFolder(directory: string): void {
  fs.rmSync(directory, {
    recursive: true,
    force: true,
    maxRetries: DELETE_RETRIES,
    retryDelay: DELETE_RETRY_DELAY_MS,
  })
}

/** Waits without a timer so the caller can stay synchronous; a short-lived command has nothing else to run. */
export function sleepSync(milliseconds: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(WAIT_BUFFER_BYTES)), WAIT_INDEX, NEVER_NOTIFIED_VALUE, milliseconds)
}

export interface RenameOptions {
  platform?: NodeJS.Platform
  sleep?: (milliseconds: number) => void
}

/** Renames a file or folder, retrying a lock on Windows. Elsewhere those errors are permanent, so it renames once. */
export function renameWithRetry(from: string, to: string, options: RenameOptions = {}): void {
  const { platform = process.platform, sleep = sleepSync } = options
  const retries = platform === 'win32' ? RENAME_RETRIES : 0
  for (let attempt = 0; ; attempt++) {
    try {
      fs.renameSync(from, to)
      return
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      const isLocked = code !== undefined && LOCKED_FILE_CODES.has(code)
      if (!isLocked || attempt >= retries) throw error
      sleep(RENAME_RETRY_DELAY_MS)
    }
  }
}

/** Escapes text for a single-quoted argument, where nothing is expanded: `'` becomes `'\''` (POSIX) or `''` (PowerShell). */
function singleQuoted(text: string, platform: NodeJS.Platform): string {
  const escaped =
    platform === 'win32' ? text.replace(POWERSHELL_QUOTES, (quote) => quote + quote) : text.replaceAll("'", "'\\''")
  return `'${escaped}'`
}

/**
 * The command that deletes a folder, for the user's shell. A path shown as `~/…` keeps its `~` outside the quotes,
 * where the shell expands it (PowerShell doesn't expand it in a path argument, so it joins `$HOME` instead).
 */
export function removalCommand(directory: string, platform: NodeJS.Platform = process.platform): string {
  const underHome = HOME_PREFIX.test(directory)
  const rest = underHome ? directory.slice(2) : directory
  if (platform === 'win32') {
    const target = underHome ? `(Join-Path $HOME ${singleQuoted(rest, platform)})` : singleQuoted(rest, platform)
    return `Remove-Item -LiteralPath ${target} -Recurse -Force`
  }
  return `rm -rf ${underHome ? '~/' : ''}${singleQuoted(rest, platform)}`
}
