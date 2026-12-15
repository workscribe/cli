// Breaks a captured shell command into the simple commands it runs, so each one can be classified or
// filtered on its own — agents run things like `cd app && pnpm nx test shell 2>&1 | tail -40; npx tsc`.
// Works on the raw command (heredocs and newlines are lost once whitespace is collapsed). Pure, never throws.
import {
  commentStart,
  containsCommandSubstitution,
  containsPowerShellGrouping,
  isOutsideQuotes,
  lastSeparatorAtOrBefore,
  maskQuotedText,
  splitOutsideQuotes,
  startsWithWord,
  stripComments,
} from './shell-syntax'
import { DEFAULT_DIALECT, isPowerShell, POWERSHELL_DIALECT, type ShellDialect } from './shell-dialect'

// PowerShell splits on the same list (`&&` and `||` are PowerShell 7 pipeline chains); only its lone `&` differs, and
// `separatorAt` in `shell-syntax.ts` decides that one by where it stands
export const STEP_SEPARATORS = ['&&', '||', ';', '\n', '&']
const PIPE_SEPARATORS = ['|']
/** The longest a command is stored before it is cut at a step boundary. */
export const MAX_STORED_COMMAND_LENGTH = 2000
/** Commands that only produce text. */
export const TEXT_SOURCES = ['echo', 'printf']
// Steps that do no work of their own when they run nothing inside them
const GLUE_COMMANDS = ['cd', 'true', ':', ...TEXT_SOURCES]
// PowerShell's: its folder change and its printing, lower-case because it ignores case
const POWERSHELL_GLUE_COMMANDS = [...GLUE_COMMANDS, 'set-location', 'sl', 'write-host', 'write-output']
// `<<TAG`, `<<-TAG`, `<<'TAG'`, `<<"TAG"` — but not a `<<<` here-string
const HEREDOC_OPENER = /(?<!<)<<(?!<)-?\s*(['"]?)([A-Za-z_][A-Za-z0-9_]*)\1/g
// Words that wrap the command after them: `do npm test`, `if npm test`, `! grep x`, `time make`
const KEYWORD_PREFIX = /^(?:do|then|else|elif|if|while|until|time|!)\s+/
// Loop and case headers — shell structure, unless they run a command (`for f in $(npm test)`)
const STRUCTURE_HEADER = /^(?:for|select|case)\s/
// Closing keywords and bare keywords left over once a step is split
const STRUCTURE_KEYWORD = /^(?:done|fi|esac|\}|\)|do|then|else)$/
// `NAME=value` before a command (or on its own); the value may be quoted or a `$(…)` substitution
const LEADING_ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=(?:"[^"]*"|'[^']*'|\$\([^)]*\)|\S*)(?:\s+|$)/
// `2>&1`, `> file`, `2>/dev/null`, `&> log`, `>> file`, `< input`
const REDIRECTION = /(?:^|\s)(?:\d*>>?|&>>?|<)\s*(?:&\d+|[^\s;|&]+)/g
// Package-runner forms that mean "run this tool", rewritten to `npx …` so the npx rules recognise them
const TOOL_RUNNER = /^(?:(?:pnpm|yarn|npm)\s+exec|pnpm\s+dlx|bunx)\s+/
// A bare command name typed with its Windows extension: `git.exe status`, `node.exe x.js`. A path to one is left alone
const WINDOWS_EXECUTABLE_NAME = /^([A-Za-z][\w-]*)\.exe(?=\s|$)/i
const FIRST_SUBSTITUTION = /\$\(([^()]*)\)/
// `$(…)` and backtick substitutions, for the commands inside them
const SUBSTITUTIONS = /\$\(([^()]*)\)|`([^`]*)`/g
// PowerShell has no backtick substitution: a backtick there escapes
const POWERSHELL_SUBSTITUTIONS = /\$\(([^()]*)\)/g

/** The commands a line's `$(…)`/backtick substitutions run — what the shell executes from heredoc text. */
export function substitutionCommands(line: string, dialect: ShellDialect = DEFAULT_DIALECT): string[] {
  const substitutions = isPowerShell(dialect) ? POWERSHELL_SUBSTITUTIONS : SUBSTITUTIONS
  return [...line.matchAll(substitutions)]
    .map((match) => (match[1] ?? match[2] ?? '').trim())
    .filter((command) => command !== '')
}

/**
 * Removes heredoc bodies, keeping the line that opens each one, so their text can't look like commands.
 * The shell still runs `$(…)` inside an unquoted heredoc (`<<EOF`, not `<<'EOF'`), so the commands inside
 * those substitutions stay — each on its own line, without the surrounding text (whose apostrophes and
 * other characters would otherwise be read as shell syntax). With `keepTerminators`, each heredoc's closing
 * line stays too, so the stored command still shows where it ended.
 */
function removeHeredocBodies(
  command: string,
  { keepTerminators }: { keepTerminators: boolean },
  dialect: ShellDialect
): string {
  if (isPowerShell(dialect)) return removeHereStringBodies(command, { keepTerminators })
  const kept: string[] = []
  const pending: { terminator: string; runsSubstitutions: boolean }[] = []
  for (const line of command.split('\n')) {
    if (pending.length > 0) {
      if (line.trim() === pending[0].terminator) {
        pending.shift()
        if (keepTerminators) kept.push(line)
      } else if (pending[0].runsSubstitutions && containsCommandSubstitution(line)) {
        kept.push(...substitutionCommands(line))
      }
      continue
    }
    kept.push(line)
    const comment = commentStart(line)
    for (const match of line.matchAll(HEREDOC_OPENER)) {
      // `"a<<b"` is text inside quotes, `\<<` an escaped `<` and `# see <<EOF` a comment — none opens a heredoc
      const isEscaped = line[match.index - 1] === '\\'
      const isInComment = comment !== -1 && match.index > comment
      if (isEscaped || isInComment || !isOutsideQuotes(line, match.index)) continue
      pending.push({ terminator: match[2], runsSubstitutions: match[1] === '' })
    }
  }
  return kept.join('\n')
}

// PowerShell's here-string opens with `@'` or `@"` at the end of a line, and closes with `'@` or `"@` at the start of one
const HERE_STRING_OPENER = /@(['"])\s*$/

interface HereStringOpener {
  /** Where its `@` is in the line */
  index: number
  terminator: string
  /** An expandable one (`@"`) runs the `$(…)` commands inside it */
  runsSubstitutions: boolean
}

/** The here-string a line opens — `@'` or `@"` ending it, outside quotes and comments — or null. */
function hereStringOpenerOf(line: string): HereStringOpener | null {
  const match = HERE_STRING_OPENER.exec(line)
  if (!match) return null
  const comment = commentStart(line, POWERSHELL_DIALECT)
  const isInComment = comment !== -1 && match.index > comment
  if (isInComment || !isOutsideQuotes(line, match.index, POWERSHELL_DIALECT)) return null
  return { index: match.index, terminator: `${match[1]}@`, runsSubstitutions: match[1] === '"' }
}

/**
 * `removeHeredocBodies` for PowerShell: a here-string's body is text, and its lines would read as commands. An
 * expandable one (`@"`) keeps the `$(…)` commands inside it, as an unquoted heredoc does. With `keepTerminators` the
 * text is kept whole, so its quotes pair up (`@'` … `'@`). Without it the opener's line ends in `@''`, so its quote can't
 * leave the rest of the command looking quoted, and what follows the closer (`'@ | python -`, `'@; git push`) goes back
 * on that line, since it continues the statement the opener began.
 */
function removeHereStringBodies(command: string, { keepTerminators }: { keepTerminators: boolean }): string {
  const kept: string[] = []
  let pending: (HereStringOpener & { keptIndex: number }) | null = null
  for (const line of command.split('\n')) {
    if (pending) {
      if (line.startsWith(pending.terminator)) {
        if (keepTerminators) kept.push(line)
        else kept[pending.keptIndex] += line.slice(pending.terminator.length)
        pending = null
      } else if (pending.runsSubstitutions && containsCommandSubstitution(line, POWERSHELL_DIALECT)) {
        kept.push(...substitutionCommands(line, POWERSHELL_DIALECT))
      }
      continue
    }
    const opener = hereStringOpenerOf(line)
    kept.push(opener && !keepTerminators ? `${line.slice(0, opener.index + 1)}''` : line)
    if (opener) pending = { ...opener, keptIndex: kept.length - 1 }
  }
  return kept.join('\n')
}

/** The command with heredoc bodies and their terminators gone, for reading what it runs. */
export function stripHeredocBodies(command: string, dialect: ShellDialect = DEFAULT_DIALECT): string {
  return removeHeredocBodies(command, { keepTerminators: false }, dialect)
}

/**
 * What is stored of a captured command, already redacted: heredoc bodies removed (their opener and terminator
 * lines stay), then, if it is still longer than `MAX_STORED_COMMAND_LENGTH`, cut before the step that crosses
 * the limit — `gitMovesOf` reads whole steps. A first step longer than the limit is cut at the limit.
 * Read anything a command carries (a commit message) from the whole command first.
 */
export function boundedCommand(redactedCommand: string, dialect: ShellDialect = DEFAULT_DIALECT): string {
  const withoutBodies = removeHeredocBodies(redactedCommand, { keepTerminators: true }, dialect)
  if (withoutBodies.length <= MAX_STORED_COMMAND_LENGTH) return withoutBodies
  const boundary = lastSeparatorAtOrBefore(withoutBodies, MAX_STORED_COMMAND_LENGTH, STEP_SEPARATORS, dialect)
  return withoutBodies.slice(0, boundary > 0 ? boundary : MAX_STORED_COMMAND_LENGTH).trimEnd()
}

/** A heredoc in a command: its terminator, its body, and the line that opened it. */
export interface HeredocBody {
  terminator: string
  body: string
  openerLine: string
}

/**
 * Every heredoc in a command, in order — for text a command reads from its input (`git commit -F - <<EOF`'s
 * message). The same openers `stripHeredocBodies` recognises.
 */
export function heredocBodies(command: string): HeredocBody[] {
  const heredocs: HeredocBody[] = []
  const pending: { terminator: string; lines: string[]; openerLine: string }[] = []
  for (const line of command.split('\n')) {
    if (pending.length > 0) {
      const [current] = pending
      if (line.trim() === current.terminator) {
        heredocs.push({
          terminator: current.terminator,
          body: current.lines.join('\n'),
          openerLine: current.openerLine,
        })
        pending.shift()
      } else {
        current.lines.push(line)
      }
      continue
    }
    const comment = commentStart(line)
    for (const match of line.matchAll(HEREDOC_OPENER)) {
      const isEscaped = line[match.index - 1] === '\\'
      const isInComment = comment !== -1 && match.index > comment
      if (isEscaped || isInComment || !isOutsideQuotes(line, match.index)) continue
      pending.push({ terminator: match[2], lines: [], openerLine: line })
    }
  }
  return heredocs
}

/** The steps a shell runs: split on newlines, `&&`, `||`, `;` and a background `&`, outside quotes. */
export function splitSteps(command: string, dialect: ShellDialect = DEFAULT_DIALECT): string[] {
  return splitOutsideQuotes(command, STEP_SEPARATORS, dialect)
}

function countOf(text: string, character: string): number {
  return text.split(character).length - 1
}

/** `(cd app && npm test)` splits into `(cd app` and `npm test)` — drop the unbalanced group brackets. */
function withoutGroupBrackets(step: string): string {
  let unwrapped = step
  while (unwrapped.startsWith('(') && countOf(unwrapped, '(') > countOf(unwrapped, ')')) {
    unwrapped = unwrapped.slice(1).trim()
  }
  while (unwrapped.endsWith(')') && countOf(unwrapped, ')') > countOf(unwrapped, '(')) {
    unwrapped = unwrapped.slice(0, -1).trim()
  }
  if (unwrapped.startsWith('{ ')) unwrapped = unwrapped.slice(2).trim()
  return unwrapped
}

function withoutKeywordPrefixes(step: string): string {
  let unwrapped = step
  while (KEYWORD_PREFIX.test(unwrapped)) unwrapped = unwrapped.replace(KEYWORD_PREFIX, '')
  return unwrapped
}

function withoutLeadingAssignments(step: string): string {
  let unwrapped = step
  while (LEADING_ASSIGNMENT.test(unwrapped)) unwrapped = unwrapped.replace(LEADING_ASSIGNMENT, '')
  return unwrapped
}

/** `d=node_modules/x` does nothing on its own; `f=$(npm test)` still runs `npm test`, so it stays. */
function isPlainAssignment(step: string, dialect: ShellDialect): boolean {
  return withoutLeadingAssignments(step) === '' && !containsCommandSubstitution(step, dialect)
}

/** Loop headers and closing keywords do no work — but a header that runs a command (`for f in $(ls)`) does. */
function isShellStructure(step: string, dialect: ShellDialect): boolean {
  if (STRUCTURE_KEYWORD.test(step)) return true
  return STRUCTURE_HEADER.test(step) && !containsCommandSubstitution(step, dialect)
}

/** Removes redirections (`2>&1`, `> out.txt`) outside quotes — a `>` inside a commit message is kept. */
function withoutRedirections(command: string, dialect: ShellDialect): string {
  const masked = maskQuotedText(command, dialect)
  let result = ''
  let copiedUpTo = 0
  for (const match of masked.matchAll(REDIRECTION)) {
    result += command.slice(copiedUpTo, match.index)
    copiedUpTo = match.index + match[0].length
  }
  return result + command.slice(copiedUpTo)
}

/**
 * The commands a captured shell line runs, in order: comments and heredoc bodies removed, split into steps,
 * group brackets and wrapping keywords (`do`, `then`, `if`…) removed, and loop headers, closing keywords and
 * plain assignments dropped.
 */
export function commandSteps(rawCommand: string, dialect: ShellDialect = DEFAULT_DIALECT): string[] {
  return splitSteps(stripComments(stripHeredocBodies(rawCommand, dialect), dialect), dialect)
    .map((step) => withoutKeywordPrefixes(withoutGroupBrackets(step)))
    .filter((step) => step !== '' && !isShellStructure(step, dialect) && !isPlainAssignment(step, dialect))
}

/**
 * A PowerShell command with `.exe` removed from its first word when that is a bare command name, so the rules see `git`,
 * not `git.exe`. Only PowerShell: in a POSIX shell `rm.exe` is whatever file it is, and no POSIX command is reclassified.
 */
export function withoutExecutableSuffix(command: string, dialect: ShellDialect = DEFAULT_DIALECT): string {
  return isPowerShell(dialect) ? command.replace(WINDOWS_EXECUTABLE_NAME, '$1') : command
}

/** PowerShell's call operator at the start of a statement runs the command that follows by name: `& git status`. */
const POWERSHELL_CALL_OPERATOR = /^&\s+/

/** The step without a PowerShell call operator in front of it; any other dialect's step as it is. */
export function withoutCallOperator(step: string, dialect: ShellDialect = DEFAULT_DIALECT): string {
  return isPowerShell(dialect) ? step.trim().replace(POWERSHELL_CALL_OPERATOR, '') : step
}

/**
 * The command a step mainly runs, in a form the normalizer rules can match: leading assignments, everything
 * after the first `|`, and redirections removed; `pnpm exec tsc` read as `npx tsc`. For an assignment or a
 * loop header that runs a command (`f=$(find . -name x)`, `for f in $(npm test)`), the command inside.
 */
export function simpleCommandOf(step: string, dialect: ShellDialect = DEFAULT_DIALECT): string {
  const command = withoutLeadingAssignments(withoutCallOperator(step, dialect))
  if (command === '' || STRUCTURE_HEADER.test(command)) return step.match(FIRST_SUBSTITUTION)?.[1]?.trim() ?? ''
  const [firstStage = ''] = splitOutsideQuotes(command, PIPE_SEPARATORS, dialect)
  const typedCommand = withoutRedirections(firstStage, dialect).replace(/\s+/g, ' ').trim()
  return withoutExecutableSuffix(typedCommand, dialect).replace(TOOL_RUNNER, 'npx ')
}

/**
 * Shell glue that does no work of its own — `cd`, `true`, `:`, or printing text (in PowerShell also `Set-Location`,
 * `Write-Host` and `Write-Output`, in any case) — as long as it runs nothing inside it and pipes nothing. A PowerShell
 * group or block after the word (`Write-Host (rm y)`) runs something, so it is not glue. Agents wrap commands in these
 * (`… || true`, `; echo "exit=$?"`).
 */
export function isGlueStep(step: string, dialect: ShellDialect = DEFAULT_DIALECT): boolean {
  if (containsCommandSubstitution(step, dialect) || splitOutsideQuotes(step, PIPE_SEPARATORS, dialect).length > 1) {
    return false
  }
  if (isPowerShell(dialect)) {
    // A group after the word (`Write-Host (rm y)`) runs something: it is work, and the read-only check must see it
    if (containsPowerShellGrouping(step)) return false
    const lowerCased = step.toLowerCase()
    return POWERSHELL_GLUE_COMMANDS.some((command) => startsWithWord(lowerCased, command))
  }
  return GLUE_COMMANDS.some((command) => startsWithWord(step, command))
}
