import { Command } from 'commander'
import { log } from '../utils/logger'
import { shellNameOf } from '../capture/shell-targets'
import { SUMMARY_FORMATS } from '../summary/output-format'
import {
  CompletionCommand,
  CompletionNode,
  bashCompletion,
  zshCompletion,
  fishCompletion,
  powerShellCompletion,
} from '../utils/completion-scripts'

export type { CompletionCommand }
export { bashCompletion, zshCompletion, fishCompletion, powerShellCompletion }

export const HIDDEN_COMMANDS = new Set(['_capture', '_hook', '_ingest'])

// _capture/_hook fire on every shell command as a detached background process
// that must never add latency — startup checks (the update check) skip
// those outright rather than relying on a cache alone.
export function shouldRunStartupChecks(invokedCommand: string | undefined): boolean {
  if (invokedCommand === undefined) return true
  return !HIDDEN_COMMANDS.has(invokedCommand)
}

// Data jobs (src/db/jobs/) run only before these: commands people type that read the data. Never the background
// _capture/_hook, never `context` (the editor calls it with a 5 s timeout), never `sessions` (the agent skill calls
// it), and never commands that remove or reset the database (`uninstall`, `clear`, `init`).
export const DATA_JOB_COMMANDS = new Set(['status', 'summary', 'week', 'export', 'events', 'history', 'upgrade'])
// The extension detects the CLI with `--version` on a 2 s timeout; help output should never wait on a backup either
const INFORMATION_FLAGS = new Set(['--version', '-V', '--help', '-h'])

export function shouldRunDataJobs(args: readonly string[]): boolean {
  const [command] = args
  if (command === undefined || !DATA_JOB_COMMANDS.has(command)) return false
  return !args.some((arg) => INFORMATION_FLAGS.has(arg))
}

// The spool import (src/capture/spool/) runs before these too, and before `context` and `sessions`: they show what was
// just typed, which on Windows waits in the spool for up to a minute. A short budget, no data jobs, no backup.
export const INGEST_BEFORE_COMMANDS = new Set([...DATA_JOB_COMMANDS, 'context', 'sessions'])

export function shouldIngestBeforeCommand(args: readonly string[]): boolean {
  const [command] = args
  if (command === undefined || !INGEST_BEFORE_COMMANDS.has(command)) return false
  return !args.some((arg) => INFORMATION_FLAGS.has(arg))
}

/** Where a CLI update tells the user their agent skill is out of date: the typed data commands, but not `status`, which lists the skill itself. */
export function shouldShowSkillNotice(args: readonly string[]): boolean {
  return args[0] !== 'status' && shouldRunDataJobs(args)
}

export function getPublicCommands(program: Command): CompletionCommand[] {
  return program.commands
    .filter((command) => !HIDDEN_COMMANDS.has(command.name()))
    .map((command) => ({ name: command.name(), description: command.description() }))
}

/** The shells `completions` prints a script for, as the first argument names them. */
export const COMPLETION_SHELLS = ['bash', 'zsh', 'fish', 'powershell']

// Arguments commander doesn't know the values of
const POSITIONAL_VALUES: Record<string, string[]> = { completions: [...COMPLETION_SHELLS, 'pwsh'] }

/** The values a command's first argument takes: the ones we know of, else the ones its declaration lists. */
function valuesOf(command: Command, path: string[]): string[] {
  return POSITIONAL_VALUES[path.join(' ')] ?? command.registeredArguments[0]?.argChoices ?? []
}

// Options whose values the command checks itself, not through commander's choices (`--format` in `week.ts`)
const OPTION_VALUES: Record<string, string[]> = { '--format': [...SUMMARY_FORMATS], '--by': ['project', 'day'] }

function nodeOf(command: Command, path: string[]): CompletionNode {
  const help = command.createHelp()
  return {
    name: command.name(),
    description: command.description(),
    options: help.visibleOptions(command).map((option) => ({
      flags: [option.short, option.long].filter((flag): flag is string => Boolean(flag)),
      description: option.description,
      choices: option.argChoices ?? OPTION_VALUES[option.long ?? ''] ?? [],
    })),
    children: help
      .visibleCommands(command)
      .filter((child) => !HIDDEN_COMMANDS.has(child.name()) && child.name() !== 'help')
      .map((child) => nodeOf(child, [...path, child.name()])),
    values: valuesOf(command, path),
  }
}

/** Every public command with its subcommands and options, as commander knows them: what the PowerShell script is made from. */
export function getCompletionTree(program: Command): CompletionNode {
  return nodeOf(program, [])
}

/** The script for one of the shells `completions` knows. */
function scriptFor(shell: string, program: Command): string {
  if (shell === 'powershell') return powerShellCompletion(getCompletionTree(program))
  const commands = getPublicCommands(program)
  if (shell === 'bash') return bashCompletion(commands)
  if (shell === 'zsh') return zshCompletion(commands)
  return fishCompletion(commands)
}

export function registerCompletions(program: Command): void {
  program
    .command('completions [shell]')
    .description('Print shell completion script (bash, zsh, fish, powershell)')
    .action((shell?: string) => {
      // With no argument, `$SHELL`; on Windows, where that is unset, PowerShell
      const named = shell ?? process.env.SHELL ?? (process.platform === 'win32' ? 'powershell' : '')
      const detected = shellNameOf(named) === 'pwsh' ? 'powershell' : shellNameOf(named)

      if (!detected || !COMPLETION_SHELLS.includes(detected)) {
        log.error(`Unknown shell: "${detected ?? ''}". Supported: bash, zsh, fish, powershell`)
        log.plain(`  Usage: workscribe completions <bash|zsh|fish|powershell>`)
        process.exit(1)
      }

      process.stdout.write(scriptFor(detected, program) + '\n')
    })
}
