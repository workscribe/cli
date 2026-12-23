// The folders a command's steps ran in, read from the `cd` and `git -C` in its text (WOR-201). For an agent, whose hook
// reports the folder the session started in, this is where the work really happened. Pure: paths are only read, never
// looked at on disk.
import type path from 'path'
import { commandSteps, simpleCommandOf } from '../capture/command-steps'
import { shellWords } from '../capture/shell-syntax'
import { parseGitInvocation } from './git-invocation'
import { DEFAULT_DIALECT, isPowerShell, type ShellDialect } from '../capture/shell-dialect'
import { pathModuleOf } from '../utils/path-key'

/** What a path is read against: what `~` stands for, and whose rules say what a path is */
interface FolderReading {
  home: string
  pathRules: path.PlatformPath
}

// What the shell expands before `cd` sees it: none of these can be followed from the text
export const NOT_LITERAL = /[$`*?{}()[\]<>|;&]/

/**
 * A path as a folder: absolute, or `~` and `~/…` read against `home`. Null for anything else — a relative path (where
 * the shell stood is not known: a hook may report the folder after the command), `~user`, `-`, or an expansion.
 */
function folderOf(target: string, { home, pathRules }: FolderReading): string | null {
  if (target === '' || NOT_LITERAL.test(target)) return null
  if (target === '~') return home
  if (target.startsWith('~/')) return pathRules.join(home, target.slice(2))
  return pathRules.isAbsolute(target) ? pathRules.normalize(target) : null
}

/**
 * The folder a `cd` step goes to, or null when it can't be followed. `cd` alone and `cd -` go where only the shell knows.
 * Options (`-P`, `-L`, `-e`) and the `--` that ends them are not the folder; a lone `-` is, and `folderOf` refuses it.
 */
function cdFolder(words: string[], reading: FolderReading): string | null {
  const arguments_ = words.slice(1).filter((word) => word === '-' || !word.startsWith('-') || word === '--')
  const folders = arguments_.filter((word) => word !== '--')
  return folders.length === 1 ? folderOf(folders[0], reading) : null
}

/** A later `-C` is read from the one before it, unless it names a folder of its own (`~/…`). */
function nextFolder(current: string, next: string, reading: FolderReading): string | null {
  if (next.startsWith('~')) return folderOf(next, reading)
  return NOT_LITERAL.test(next) ? null : reading.pathRules.resolve(current, next)
}

/**
 * The folder a git command works in by its `-C` chain or `--work-tree`: a folder, null when it can't be followed, or
 * undefined when the step isn't a git command that changes folder. A `--git-dir` with no work tree points git at another
 * repo than the folder, so the folder says nothing of where it worked.
 */
function gitFolder(step: string, reading: FolderReading): string | null | undefined {
  const invocation = parseGitInvocation(step)
  if (invocation === null) return undefined
  const { directories, workTree, gitDir } = invocation
  if (workTree !== null) return folderOf(workTree, reading)
  if (gitDir !== null) return null
  if (directories.length === 0) return undefined
  const first = folderOf(directories[0], reading)
  if (first === null) return null
  return directories
    .slice(1)
    .reduce<string | null>((current, next) => (current === null ? null : nextFolder(current, next, reading)), first)
}

// The shell commands that move it somewhere without being a `cd` to follow: nothing after them can be placed
const UNFOLLOWED_MOVES = new Set(['pushd', 'popd'])
const BUILTIN_PREFIXES = new Set(['builtin', 'command'])
// A variable that points git at a repo of its own, whatever folder the command is in
const GIT_LOCATION_VARIABLE = /^\s*(?:[A-Za-z_]\w*=\S*\s+)*GIT_(?:DIR|WORK_TREE)=/

/** Whether the step moves the shell, or points git elsewhere, in a way this can't follow. */
function movesUnfollowably(step: string, words: string[]): boolean {
  if (GIT_LOCATION_VARIABLE.test(step)) return true
  return UNFOLLOWED_MOVES.has(words[0]) || (BUILTIN_PREFIXES.has(words[0]) && words[1] === 'cd')
}

export interface CommandDirectoriesInput {
  command: string
  /** What `~` stands for */
  home: string
  /** The shell that wrote the command; `cd` and `-C` are followed by POSIX rules only, so PowerShell can't be placed */
  dialect?: ShellDialect
  /** Whose paths are read: by default this machine's; a test names one to read Windows paths on any system */
  platform?: NodeJS.Platform
}

/**
 * The folders the command's steps ran in, in order: each `cd` target and each git `-C` or `--work-tree` folder. Empty for a
 * command that never changes folder; null when one change of folder can't be followed, since then nothing the command
 * did can be placed.
 */
export function directoriesOfCommand({
  command,
  home,
  dialect = DEFAULT_DIALECT,
  platform = process.platform,
}: CommandDirectoriesInput): string[] | null {
  if (isPowerShell(dialect)) return null
  const reading = { home, pathRules: pathModuleOf(platform) }
  const visited: string[] = []
  for (const step of commandSteps(command)) {
    const simple = simpleCommandOf(step)
    const words = shellWords(simple).map(({ word }) => word)
    if (movesUnfollowably(step, words)) return null
    const folder = words[0] === 'cd' ? cdFolder(words, reading) : gitFolder(simple, reading)
    if (folder === null) return null
    if (folder !== undefined) visited.push(folder)
  }
  return visited
}
