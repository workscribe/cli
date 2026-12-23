// What a command shows it did to a file (WOR-175): `rm` and `git rm` delete the paths they name, `mv` and `git mv` rename
// one. Only what the text and a clean exit can show: a flag that hides whether the path existed or was a directory (`-f`,
// `-r`), a glob, a variable, `touch`, a redirect, `cp` and `sed -i` all record nothing, since they can't say what happened
// to the file and nothing is credited by guesswork. Pure: the one look at the disk is the `isDirectory` it is given.
import type path from 'path'
import { commandSteps, simpleCommandOf } from '../capture/command-steps'
import { shellWords, type ShellWord } from '../capture/shell-syntax'
import { directoriesOfCommand, NOT_LITERAL } from './command-directories'
import { parseGitInvocation } from './git-invocation'
import { DEFAULT_DIALECT, isPowerShell, type ShellDialect } from '../capture/shell-dialect'
import { pathModuleOf } from '../utils/path-key'

export type FileOperation =
  | { action: 'delete'; path: string }
  /** `path` is where the file is now, `from` where it was */
  | { action: 'rename'; path: string; from: string }

export interface FileOperationsInput {
  command: string
  /** Where the command ran, as the hook reported it */
  cwd: string
  /** What `~` stands for */
  home: string
  /** Whether a path is a folder now: a `mv` onto a folder moves the file into it, which this can't name */
  isDirectory: (target: string) => boolean
  /** The shell that wrote the command; PowerShell's deletes and renames aren't read yet, so it has none */
  dialect?: ShellDialect
  /** Whose paths are read: by default this machine's; a test names one to read Windows paths on any system */
  platform?: NodeJS.Platform
}

/** A word of the command, and whether it was quoted: a quoted `~` is not the home folder to the shell. */
interface Operand {
  word: string
  isQuoted: boolean
}

interface PathReading {
  cwd: string
  home: string
  pathRules: path.PlatformPath
  /** A relative path can be read: no `cd` or `-C` moved the shell, so the folder the hook reported is where it ran */
  canReadRelative: boolean
}

/** What reading a command's operands needs: how to read a path, and whether a path is a folder. */
interface Reading {
  paths: PathReading
  isDirectory: FileOperationsInput['isDirectory']
}

/** One command that deletes or renames: the flags that change nothing about what happened, and how its operands read. */
interface CommandRule {
  flags: ReadonlySet<string>
  read: (operands: Operand[], reading: Reading) => FileOperation[]
}

const QUOTES = ['"', "'"]
// A pathspec (`:/file`, `:!x`, `:(glob)…`) is git's own syntax for a set of files, not a path
const GIT_PATHSPEC_MAGIC = ':'

/** The operands after the flags, or null when a flag outside `allowed` is there: the command's effect can't be read. */
function operandsOf(args: Operand[], allowed: ReadonlySet<string>): Operand[] | null {
  const operands: Operand[] = []
  let isAfterFlags = false
  for (const arg of args) {
    if (!isAfterFlags && arg.word === '--') {
      isAfterFlags = true
    } else if (!isAfterFlags && arg.word.startsWith('-') && arg.word.length > 1) {
      if (!allowed.has(arg.word)) return null
    } else {
      operands.push(arg)
    }
  }
  return operands
}

/** A path as a file: literal, and absolute, an unquoted `~/…`, or relative to where the command ran. Null for anything else. */
function pathOf({ word, isQuoted }: Operand, { cwd, home, pathRules, canReadRelative }: PathReading): string | null {
  if (word === '' || NOT_LITERAL.test(word)) return null
  if (word.startsWith('~')) return word.startsWith('~/') && !isQuoted ? pathRules.join(home, word.slice(2)) : null
  if (pathRules.isAbsolute(word)) return pathRules.normalize(word)
  return canReadRelative ? pathRules.resolve(cwd, word) : null
}

function deletes(operands: Operand[], { paths }: Reading): FileOperation[] {
  return operands.flatMap((operand) => {
    const target = pathOf(operand, paths)
    return target === null ? [] : [{ action: 'delete' as const, path: target }]
  })
}

function renames(operands: Operand[], { paths, isDirectory }: Reading): FileOperation[] {
  if (operands.length !== 2 || operands[1].word.endsWith('/')) return []
  const [from, target] = [pathOf(operands[0], paths), pathOf(operands[1], paths)]
  if (from === null || target === null || isDirectory(target)) return []
  return [{ action: 'rename', path: target, from }]
}

/** What git reads as a path only: an operand that is a pathspec says nothing of which file it means. */
const withoutPathspecs =
  (read: CommandRule['read']): CommandRule['read'] =>
  (operands, reading) =>
    read(
      operands.filter(({ word }) => !word.startsWith(GIT_PATHSPEC_MAGIC)),
      reading
    )

// The flags that change nothing about what was removed or moved. Every other flag may hide whether the file was there,
// was a folder, was skipped or was declined, so a command with one records nothing
const VERBOSE = new Set(['-v', '--verbose'])
const SHELL_COMMANDS: Record<string, CommandRule> = {
  rm: { flags: VERBOSE, read: deletes },
  mv: { flags: VERBOSE, read: renames },
}
const GIT_SUBCOMMANDS: Record<string, CommandRule> = {
  rm: { flags: new Set(['-q', '--quiet']), read: withoutPathspecs(deletes) },
  mv: { flags: new Set(['-v']), read: withoutPathspecs(renames) },
}

function operandsIn(text: string, words: ShellWord[]): Operand[] {
  return words.map(({ word, start }) => ({ word, isQuoted: QUOTES.includes(text[start]) }))
}

/** What one step does to files, by the command it runs. */
function operationsOfStep(step: string, reading: Reading): FileOperation[] {
  const simple = simpleCommandOf(step)
  const [command, ...args] = operandsIn(simple, shellWords(simple))
  const shellRule = command === undefined ? undefined : SHELL_COMMANDS[command.word]
  if (shellRule) return shellRule.read(operandsOf(args, shellRule.flags) ?? [], reading)
  const git = parseGitInvocation(simple)
  const gitRule = git?.subcommand ? GIT_SUBCOMMANDS[git.subcommand] : undefined
  if (git && gitRule) return gitRule.read(operandsOf(operandsIn(simple, git.args), gitRule.flags) ?? [], reading)
  return []
}

/** The files the command deleted or renamed, in order, a path once (the first operation on it wins). */
export function fileOperationsOf({
  command,
  cwd,
  home,
  isDirectory,
  dialect = DEFAULT_DIALECT,
  platform = process.platform,
}: FileOperationsInput): FileOperation[] {
  if (isPowerShell(dialect)) return []
  const directories = directoriesOfCommand({ command, home, platform })
  const paths: PathReading = {
    cwd,
    home,
    pathRules: pathModuleOf(platform),
    canReadRelative: directories !== null && directories.length === 0,
  }
  const operations = commandSteps(command).flatMap((step) => operationsOfStep(step, { paths, isDirectory }))
  const firstOfEachPath = new Map<string, FileOperation>()
  for (const operation of operations) {
    if (!firstOfEachPath.has(operation.path)) firstOfEachPath.set(operation.path, operation)
  }
  return [...firstOfEachPath.values()]
}
