// The one list of commands that only read: the rules and the `read-only-commands` job both use it. Pure, and reads no
// config, because a data job may not. A command the list can't be sure of isn't read-only, so it stays in summaries.
import { commandSteps, isGlueStep, simpleCommandOf, substitutionCommands } from '../capture/command-steps'
import {
  containsCommandSubstitution,
  containsPowerShellGrouping,
  maskLiteralText,
  maskQuotedText,
  shellWords,
  splitOutsideQuotes,
} from '../capture/shell-syntax'
import { parseGitInvocation } from './git-invocation'
import { DEFAULT_DIALECT, isPowerShell, type ShellDialect } from '../capture/shell-dialect'

export const READ_ONLY_CATEGORY = 'exploring'

type ArgumentCheck = (args: string[]) => boolean

const PIPE_SEPARATORS = ['|']
const ALWAYS_READS = () => true

const GIT_READS = new Set(['diff', 'log', 'show', 'status'])
// `--output` writes a file; `--ext-diff` and `--textconv` run configured helpers
const GIT_UNSAFE_OPTIONS = ['--output', '--ext-diff', '--textconv']
const FIND_UNSAFE_ACTION = /^-(?:delete|exec|execdir|ok|okdir|fls|fprint\w*)$/

const SED_ADDRESS = String.raw`(?:\d+|\$|/(?:[^/\\]|\\.)*/)`
// An optional address or range, then print: `1,5p`, `/x/p`, `$=`. Sed's `w` and `e` commands write files and run commands
const SED_PRINT_COMMAND = new RegExp(String.raw`^(?:${SED_ADDRESS}(?:,${SED_ADDRESS})?)?\s*!?\s*[p=]$`)
const SED_SHORT_OPTIONS = /^-[a-zA-Z]+$/
const SED_UNSAFE_SHORT_OPTION = /[iIf]/

// `>`, `>>`, `2>`, `&>`, `>|`, and what they write to. `2>&1` and `/dev/null` keep nothing
const OUTPUT_REDIRECTION = /(?:&>>?|\d*>>?\|?)\s*(&?[^\s;|&()]*)/g
const HARMLESS_TARGET = /^(?:&\d+|\/dev\/null)$/
// What PowerShell throws output away to: `$null` anywhere, and `NUL` (a device) only on Windows, where it is one
const POWERSHELL_NULL_TARGET = /^\$null$/i
const WINDOWS_NULL_DEVICE = /^nul$/i
const PROCESS_SUBSTITUTION = /[<>]\(/

function hasNoOption(args: string[], options: string[]): boolean {
  return !args.some((arg) => options.some((option) => arg === option || arg.startsWith(`${option}=`)))
}

/** `python3 -c …`, `python3 -`, `node -e …`: the first thing that isn't an interpreter option has to be the inline flag. */
function runsInlineCode(args: string[], inlineFlags: string[]): boolean {
  const firstMeaningful = args.find(
    (arg) => inlineFlags.includes(arg) || arg.startsWith('--eval=') || !arg.startsWith('-')
  )
  return (
    firstMeaningful !== undefined && (inlineFlags.includes(firstMeaningful) || firstMeaningful.startsWith('--eval='))
  )
}

export interface SedArguments {
  isQuiet: boolean
  isSafe: boolean
  scripts: string[]
}

function readSedShortOptions(option: string, nextArg: string | undefined, parsed: SedArguments): number {
  const letters = option.slice(1)
  const expressionAt = letters.indexOf('e')
  if (SED_UNSAFE_SHORT_OPTION.test(letters) || (expressionAt !== -1 && expressionAt !== letters.length - 1)) {
    parsed.isSafe = false
  }
  if (letters.includes('n')) parsed.isQuiet = true
  if (expressionAt === -1) return 0
  parsed.scripts.push(nextArg ?? '')
  return 1
}

/** What a sed command line holds: its script options, and every other word (the script itself when no `-e` gave one). */
export function readSedArguments(args: string[]): SedArguments & { positional: string[] } {
  const parsed: SedArguments = { isQuiet: false, isSafe: true, scripts: [] }
  const positional: string[] = []
  for (let index = 0; index < args.length; index++) {
    const arg = args[index]
    if (arg === '--quiet' || arg === '--silent') parsed.isQuiet = true
    else if (arg.startsWith('--in-place') || arg.startsWith('--file')) parsed.isSafe = false
    else if (arg === '--expression') parsed.scripts.push(args[++index] ?? '')
    else if (arg.startsWith('--expression=')) parsed.scripts.push(arg.slice('--expression='.length))
    else if (SED_SHORT_OPTIONS.test(arg)) index += readSedShortOptions(arg, args[index + 1], parsed)
    else if (!arg.startsWith('-')) positional.push(arg)
  }
  return { ...parsed, positional }
}

function sedOnlyPrints(args: string[]): boolean {
  const { isQuiet, isSafe, scripts, positional } = readSedArguments(args)
  const allScripts = scripts.length > 0 ? scripts : positional.slice(0, 1)
  if (!isQuiet || !isSafe || allScripts.length === 0) return false
  return allScripts.every((script) =>
    script
      .split(';')
      .filter((part) => part.trim() !== '')
      .every((part) => SED_PRINT_COMMAND.test(part.trim()))
  )
}

const READERS: Record<string, ArgumentCheck> = {
  grep: ALWAYS_READS,
  egrep: ALWAYS_READS,
  fgrep: ALWAYS_READS,
  ag: ALWAYS_READS,
  ack: ALWAYS_READS,
  cat: ALWAYS_READS,
  bat: ALWAYS_READS,
  less: ALWAYS_READS,
  more: ALWAYS_READS,
  head: ALWAYS_READS,
  tail: ALWAYS_READS,
  ls: ALWAYS_READS,
  wc: ALWAYS_READS,
  // `--pre` runs a command on every file
  rg: (args) => hasNoOption(args, ['--pre']),
  ripgrep: (args) => hasNoOption(args, ['--pre']),
  find: (args) => !args.some((arg) => FIND_UNSAFE_ACTION.test(arg)),
  sed: sedOnlyPrints,
  // `-c` is code on the command line, stored with the command. `-` is a script from standard input, whose body isn't
  // stored: it may write files, so it isn't a read (src/normalize/stdin-scripts.ts)
  python: (args) => runsInlineCode(args, ['-c']),
  python3: (args) => runsInlineCode(args, ['-c']),
  node: (args) => runsInlineCode(args, ['-e', '--eval']),
}

// Only filter the text piped into them, so they don't read anything of their own
const PIPE_FILTERS: Record<string, ArgumentCheck> = {
  sort: (args) => hasNoOption(args, ['-o', '--output']) && !args.some((arg) => /^-[a-zA-Z]*o/.test(arg)),
  // `uniq in out` writes to `out`
  uniq: (args) => args.filter((arg) => !arg.startsWith('-')).length <= 1,
  cut: ALWAYS_READS,
  tr: ALWAYS_READS,
  jq: ALWAYS_READS,
}

// PowerShell's readers: the cmdlets, their aliases, and `findstr`. Names are lower-case: PowerShell ignores case
const POWERSHELL_READER_CMDLETS = [
  'get-content',
  'get-childitem',
  'get-item',
  'select-string',
  'test-path',
  'resolve-path',
  'get-location',
  'get-date',
]
const POWERSHELL_READER_ALIASES = ['gc', 'type', 'gci', 'dir', 'gi', 'sls', 'gl', 'pwd']
const POWERSHELL_READER_NAMES = [...POWERSHELL_READER_CMDLETS, ...POWERSHELL_READER_ALIASES, 'findstr']
// Windows developers have `grep`, `head` and `cat` from Git for Windows next to the cmdlets, so PowerShell reads the
// POSIX lists too, with the same argument checks (`find -delete`, `sort -o`, `sed -i` are still writes)
const POWERSHELL_READERS: Record<string, ArgumentCheck> = {
  ...READERS,
  ...Object.fromEntries(POWERSHELL_READER_NAMES.map((name) => [name, ALWAYS_READS])),
}
// The POSIX filters, and the cmdlets that only reshape the text piped into them (`Select-String` is a reader, so it can
// start or follow a pipe already). `Where-Object` and `ForEach-Object` take a script block, so they are no filter
const POWERSHELL_PIPE_FILTERS: Record<string, ArgumentCheck> = {
  ...PIPE_FILTERS,
  'select-object': ALWAYS_READS,
  'sort-object': ALWAYS_READS,
  'measure-object': ALWAYS_READS,
}

function isGitRead(command: string, dialect: ShellDialect): boolean {
  const invocation = parseGitInvocation(command, dialect)
  if (!invocation?.subcommand) return false
  const args = invocation.args.map(({ word }) => word)
  if (invocation.subcommand === 'branch') return args.length === 0
  return GIT_READS.has(invocation.subcommand) && hasNoOption(args, GIT_UNSAFE_OPTIONS)
}

function isReadingStage(stage: string, checks: Record<string, ArgumentCheck>, dialect: ShellDialect): boolean {
  const command = simpleCommandOf(stage, dialect)
  const [typedName, ...args] = shellWords(command, dialect).map(({ word }) => word)
  const name = isPowerShell(dialect) ? typedName?.toLowerCase() : typedName
  if (name === 'git') return isGitRead(command, dialect)
  return Object.hasOwn(checks, name ?? '') && checks[name ?? ''](args)
}

/** How many substitutions the step opens: `$(`, and in a POSIX shell a pair of backticks too. */
function substitutionOpeners(literalMasked: string, dialect: ShellDialect): number {
  const parenthesized = literalMasked.split('$(').length - 1
  return isPowerShell(dialect) ? parenthesized : parenthesized + Math.ceil((literalMasked.split('`').length - 1) / 2)
}

/** Whether every substitution in the step reads. One the parser can't account for (nested, say) counts as not reading. */
function substitutionsOnlyRead(step: string, dialect: ShellDialect, platform: NodeJS.Platform): boolean {
  if (!containsCommandSubstitution(step, dialect)) return true
  if (PROCESS_SUBSTITUTION.test(maskQuotedText(step, dialect))) return false
  const literalMasked = maskLiteralText(step, dialect)
  const commands = substitutionCommands(literalMasked, dialect)
  return (
    commands.length === substitutionOpeners(literalMasked, dialect) &&
    commands.every((command) => isReadOnlyCommand(command, dialect, platform))
  )
}

function isReadOnlyStep(step: string, dialect: ShellDialect, platform: NodeJS.Platform): boolean {
  if (isPowerShell(dialect) && containsPowerShellGrouping(step)) return false
  if (!substitutionsOnlyRead(step, dialect, platform)) return false
  const readers = isPowerShell(dialect) ? POWERSHELL_READERS : READERS
  const filters = isPowerShell(dialect) ? POWERSHELL_PIPE_FILTERS : PIPE_FILTERS
  const [firstStage = '', ...laterStages] = splitOutsideQuotes(step, PIPE_SEPARATORS, dialect)
  return (
    isReadingStage(firstStage, readers, dialect) &&
    laterStages.every((stage) => isReadingStage(stage, { ...readers, ...filters }, dialect))
  )
}

function isHarmlessTarget(target: string, dialect: ShellDialect, platform: NodeJS.Platform): boolean {
  if (HARMLESS_TARGET.test(target)) return true
  if (!isPowerShell(dialect)) return false
  return POWERSHELL_NULL_TARGET.test(target) || (platform === 'win32' && WINDOWS_NULL_DEVICE.test(target))
}

function writesToFile(step: string, dialect: ShellDialect, platform: NodeJS.Platform): boolean {
  return [...maskQuotedText(step, dialect).matchAll(OUTPUT_REDIRECTION)].some(
    ([, target]) => !isHarmlessTarget(target, dialect, platform)
  )
}

/** Whether a whole captured command only reads: it runs something, and everything it runs is on the list. */
export function isReadOnlyCommand(
  command: string,
  dialect: ShellDialect = DEFAULT_DIALECT,
  platform: NodeJS.Platform = process.platform
): boolean {
  const steps = commandSteps(command, dialect)
  if (steps.some((step) => writesToFile(step, dialect, platform))) return false
  const workSteps = steps.filter((step) => !isGlueStep(step, dialect))
  return workSteps.length > 0 && workSteps.every((step) => isReadOnlyStep(step, dialect, platform))
}

/** What's stored for a read-only command, from the first step that does anything. */
export function readOnlyMetadata(command: string, dialect: ShellDialect = DEFAULT_DIALECT): Record<string, unknown> {
  const firstWorkStep = commandSteps(command, dialect).find((step) => !isGlueStep(step, dialect)) ?? ''
  const [firstStage = ''] = splitOutsideQuotes(firstWorkStep, PIPE_SEPARATORS, dialect)
  const simple = simpleCommandOf(firstStage, dialect)
  const invocation = parseGitInvocation(simple, dialect)
  if (invocation) return { subcommand: invocation.subcommand }
  const tool = shellWords(simple, dialect)[0]?.word ?? null
  return { tool: isPowerShell(dialect) ? (tool?.toLowerCase() ?? null) : tool }
}
