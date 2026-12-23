// Which repo an agent's command ran in when the hook reported only the folder the session started in (WOR-201): the folders
// its `cd` and `git -C` went to. Pure: what a folder is, and whether capture skips it, are given.
import type { ProjectRecord } from '../db/dimensions'
import { directoriesOfCommand } from '../normalize/command-directories'
import { DEFAULT_DIALECT, type ShellDialect } from './shell-dialect'

export interface AttributionInput {
  command: string
  /** What `~` stands for in the command */
  home: string
  /** The project of the repo a folder is in, null for a folder in none */
  projectAt: (directory: string) => ProjectRecord | null
  /** Whether `capture.excludePaths` says to leave the folder out */
  isExcludedFolder: (directory: string) => boolean
  /** The shell that wrote the command; PowerShell's folders aren't read yet, so it leads to none */
  dialect?: ShellDialect
  /** Whose paths are read: by default this machine's */
  platform?: NodeJS.Platform
}

/** `excluded`: a folder it ran in is left out of capture, so the event is too. */
export type Attribution = { kind: 'none' } | { kind: 'excluded' } | { kind: 'project'; project: ProjectRecord }

/** The one project the command's folders lead to; none for no repo or several, and the event dropped for an excluded folder. */
export function attributeCommand({
  command,
  home,
  projectAt,
  isExcludedFolder,
  dialect = DEFAULT_DIALECT,
  platform,
}: AttributionInput): Attribution {
  const directories = directoriesOfCommand({ command, home, dialect, platform })
  if (directories === null || directories.length === 0) return { kind: 'none' }
  if (directories.some(isExcludedFolder)) return { kind: 'excluded' }
  const projects = new Map(
    directories.flatMap((directory) => projectAt(directory) ?? []).map((project) => [project.identity, project])
  )
  const [only, ...others] = projects.values()
  return only !== undefined && others.length === 0 ? { kind: 'project', project: only } : { kind: 'none' }
}
