// Runs the spool import for the commands that ask for it: `_ingest` (the Windows hooks' background run) and the
// commands that read, which import first so the last minute of commands is in what they show (RFC §4.4).
import fs from 'fs'
import { Command } from 'commander'
import { captureCommand } from '../capture'
import { getRepoContext, type RepoContext } from '../capture/git'
import { toWindowsPath } from '../capture/spool/msys-path'
import { dialectOfShell, durationOf, exitCodeOf, type SpoolRecord } from '../capture/spool/record'
import { hasSpoolFiles, nodeSpoolFileSystem } from '../capture/spool/files'
import { ingestSpool, type IngestResult } from '../capture/spool/ingest'
import { BACKGROUND_DECRYPT_TIMEOUT_MS, READ_COMMAND_DECRYPT_TIMEOUT_MS } from '../capture/spool/dpapi'
import { readConfig } from '../config'
import { getDb, hasShellEventAt } from '../db'
import { debugLog } from '../utils/logger'
import { PAUSE_FLAG_PATH, SPOOL_DIR } from '../utils/paths'
import { isUninstalled } from '../utils/uninstalled'

/** A command that reads waits this long at most for the import, then shows what it has */
const READ_COMMAND_BUDGET_MS = 300
const READ_COMMAND_LOCK_WAIT_MS = 500
/** …and reads at most this much of each file, so a backlog can't make the reading outlast that */
const READ_COMMAND_READ_BYTES = 256 * 1024
/** The hooks' background run has time, but a synchronous loop can't be cut short by a timer, so it has an end too */
const BACKGROUND_BUDGET_MS = 20_000

interface SpoolIngestOptions {
  spoolDirectory?: string
  budgetMs: number
  lockWaitMs?: number
  readLimitBytes?: number
  /** How long decrypting may take: one `powershell.exe` start, outside `budgetMs` */
  decryptTimeoutMs: number
}

/** When a record is stored as ending: a clock that ran ahead of this one is read as now, as nothing happened in the future. */
const endedAtOf = (record: SpoolRecord): Date => new Date(Math.min(Date.parse(record.endedAt), Date.now()))

/** The folder a record ran in, as Windows spells it: Git Bash writes `/c/Users/dev`, which is `C:\Users\dev` here. */
export const cwdOfRecord = (record: SpoolRecord): string => toWindowsPath(record.cwd)

/** What git says about a folder that isn't one: no repo, so no project. */
const NO_REPO: RepoContext = { repoName: null, branch: null, root: null, remote: null, project: null }

/**
 * A Git Bash folder that is not a drive mount (`/tmp/build`), left as it was written. Windows git would read it as
 * `C:\tmp\build`, which may be another folder or a repo of someone else's, so it is never asked.
 */
const isUnresolvedMsysPath = (directory: string): boolean =>
  process.platform === 'win32' && directory.startsWith('/') && !directory.startsWith('//')

/** Stores one record through the capture path, the repo of each folder asked of git once for the whole run. */
function captureRecord(record: SpoolRecord, repoContext: (directory: string) => RepoContext) {
  return captureCommand({
    command: record.cmd,
    cwd: cwdOfRecord(record),
    exitCode: exitCodeOf(record),
    durationMs: durationOf(record),
    capturedAt: endedAtOf(record),
    dialect: dialectOfShell(record.shell),
    branch: record.branch,
    repoContext,
  })
}

/** Imports the spool folder; null when `capture.spool` is off or the folder holds nothing. */
export function runSpoolIngest({
  spoolDirectory = SPOOL_DIR,
  budgetMs,
  lockWaitMs,
  readLimitBytes,
  decryptTimeoutMs,
}: SpoolIngestOptions): IngestResult | null {
  // A look at the folder before the configuration is read: an empty one, nearly always, costs nothing
  if (!hasSpoolFiles(nodeSpoolFileSystem, spoolDirectory)) return null
  // While paused nothing is imported: what ran before the pause is imported after it, not thrown away unread
  if (isUninstalled() || fs.existsSync(PAUSE_FLAG_PATH)) return null
  const config = readConfig()
  if (config.capture.spool === false) return null
  const contexts = new Map<string, RepoContext>()
  const repoContext = (directory: string): RepoContext => {
    if (isUnresolvedMsysPath(directory)) return NO_REPO
    const known = contexts.get(directory)
    if (known) return known
    const asked = getRepoContext(directory, config)
    contexts.set(directory, asked)
    return asked
  }
  return ingestSpool({
    spoolDirectory,
    budgetMs,
    lockWaitMs,
    readLimitBytes,
    decryptTimeoutMs,
    getDatabase: getDb,
    capture: (record) => captureRecord(record, repoContext),
    isAlreadyStored: (record) => hasShellEventAt(endedAtOf(record).toISOString(), cwdOfRecord(record)),
  })
}

/** Before a command that reads: a short import that never fails the command. */
export function runIngestBeforeCommand(): void {
  try {
    runSpoolIngest({
      budgetMs: READ_COMMAND_BUDGET_MS,
      lockWaitMs: READ_COMMAND_LOCK_WAIT_MS,
      readLimitBytes: READ_COMMAND_READ_BYTES,
      decryptTimeoutMs: READ_COMMAND_DECRYPT_TIMEOUT_MS,
    })
  } catch (error) {
    debugLog('ingest', error)
  }
}

/** `workscribe _ingest [--dir <path>]`: what the Windows hooks start in the background; hidden, and silent. */
export function registerIngest(program: Command): void {
  program
    .command('_ingest')
    .description('Import commands a shell spooled (internal)')
    .option('--dir <path>', 'the spool folder the hook was told at install')
    .action((options: { dir?: string }) => {
      try {
        runSpoolIngest({
          spoolDirectory: options.dir,
          budgetMs: BACKGROUND_BUDGET_MS,
          decryptTimeoutMs: BACKGROUND_DECRYPT_TIMEOUT_MS,
        })
      } catch (error) {
        debugLog('_ingest', error)
      }
    })
}
