// The files a shell command deleted or renamed, as links for its own event (WOR-175). The event stays one row, so `undo`
// removes the command with its links; each file is linked only when the command worked, so a failed or unknown exit
// links nothing.
import fs from 'fs'
import os from 'os'
import { isExcluded } from './excluded-paths'
import { fileLinkInRepo } from './dimensions'
import { isExitOfEveryStep } from '../normalize/exit-evidence'
import { fileOperationsOf } from '../normalize/file-operations'
import type { FileLink } from '../db/dimensions'
import type { RepoContext } from './git'
import type { WorkscribeConfig } from '../config'
import { DEFAULT_DIALECT, type ShellDialect } from './shell-dialect'

interface CommandFileLinksInput {
  /** The command as stored (redacted: a path is never what is redacted) */
  command: string
  cwd: string
  /** As stored: null when the source reported none */
  exitCode: number | null
  /** The repo the command worked in */
  context: RepoContext
  config: WorkscribeConfig
  /** The shell that wrote the command (PowerShell's file operations aren't read yet, so it links nothing) */
  dialect?: ShellDialect
}

// A command naming more files than this links the first of them: capture runs after every command and must stay quick
const MAX_LINKED_FILES = 50

function isDirectory(target: string): boolean {
  try {
    return fs.statSync(target).isDirectory()
  } catch {
    return false // gone, or not readable: not a folder to move a file into
  }
}

/**
 * The command's deleted and renamed files that are in its repo and not in an excluded folder, when its exit says they
 * were: a 0 for a line like `rm a || echo failed` or `rm a; echo done` is not the `rm`'s, so it links nothing.
 */
export function commandFileLinks({
  command,
  cwd,
  exitCode,
  context,
  config,
  dialect = DEFAULT_DIALECT,
}: CommandFileLinksInput): FileLink[] {
  if (exitCode !== 0 || context.root === null || !isExitOfEveryStep(command, dialect)) return []
  const operations = fileOperationsOf({ command, cwd, home: os.homedir(), isDirectory, dialect })
  const links = operations.flatMap((operation) => {
    if (isExcluded({ cwd, file: operation.path }, config.capture.excludePaths)) return []
    const link = fileLinkInRepo(context, operation.path, operation.action)
    return link === null ? [] : [link]
  })
  return links.slice(0, MAX_LINKED_FILES)
}
