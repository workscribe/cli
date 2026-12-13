// Just enough shell syntax to find command boundaries in captured commands — quotes, escapes,
// separators and substitutions — without a full parser. Pure and total: never throws. Every scanner takes the shell's
// dialect (POSIX unless told otherwise): PowerShell escapes with a backtick, takes `\` literally, doubles a quote to
// write one, and has no process substitution.
import { DEFAULT_DIALECT, isPowerShell, POWERSHELL_DIALECT, type ShellDialect } from './shell-dialect'

// `#` marks text inside a PowerShell block comment (`<# … #>`), which hides what is in it like a quote does
const BLOCK_COMMENT = '#'
type QuoteState = '"' | "'" | typeof BLOCK_COMMENT | null
const BLOCK_COMMENT_OPENER = '<#'
const BLOCK_COMMENT_CLOSER = '#>'

interface QuotedCharacter {
  index: number
  quote: QuoteState
}

// `$(…)` and backticks run a command inside another, also inside double quotes. `<(…)` and `>(…)`
// run one as a file, but only unquoted — inside double quotes they are plain text.
const COMMAND_SUBSTITUTION_OPENER = '$('
const PROCESS_SUBSTITUTION_OPENERS = ['<(', '>(']

const POSIX_ESCAPE = '\\'
const POWERSHELL_ESCAPE = '`'
// PowerShell reads the typographic quotes a word processor or a chat window puts in a pasted command as quotes too
const POWERSHELL_SINGLE_QUOTES = new Set(["'", '\u2018', '\u2019', '\u201A', '\u201B'])
const POWERSHELL_DOUBLE_QUOTES = new Set(['"', '\u201C', '\u201D', '\u201E'])

/** Which kind of quote a character is — `'` or `"` for the family it belongs to — or null for any other character. */
function quoteFamilyOf(character: string | undefined, dialect: ShellDialect): QuoteState {
  if (character === undefined) return null
  if (isPowerShell(dialect)) {
    if (POWERSHELL_SINGLE_QUOTES.has(character)) return "'"
    return POWERSHELL_DOUBLE_QUOTES.has(character) ? '"' : null
  }
  return character === "'" || character === '"' ? character : null
}

function escapeOf(dialect: ShellDialect): string {
  return isPowerShell(dialect) ? POWERSHELL_ESCAPE : POSIX_ESCAPE
}

/**
 * Whether the quote character at `index`, inside a quote of its own kind, is one half of a doubled quote — `'it''s'`
 * or `"say ""hi"""` — PowerShell's way to write a quote inside a quoted string. POSIX has none.
 */
function isDoubledQuote(text: string, index: number, quote: QuoteState, dialect: ShellDialect): boolean {
  return isPowerShell(dialect) && quote !== null && quoteFamilyOf(text[index + 1], dialect) === quote
}

/**
 * Every character that is content rather than syntax, with the quote it sits in. Quote marks
 * themselves and escaped characters are skipped — they can't separate or substitute.
 */
function* quotedCharacters(text: string, dialect: ShellDialect): Generator<QuotedCharacter> {
  const escape = escapeOf(dialect)
  let quote: QuoteState = null
  for (let index = 0; index < text.length; index++) {
    const character = text[index]
    if (quote === BLOCK_COMMENT) {
      yield { index, quote }
      if (text.startsWith(BLOCK_COMMENT_CLOSER, index)) {
        yield { index: ++index, quote }
        quote = null
      }
      continue
    }
    if (quote === null && isPowerShell(dialect) && text.startsWith(BLOCK_COMMENT_OPENER, index)) {
      yield { index, quote: BLOCK_COMMENT }
      yield { index: ++index, quote: BLOCK_COMMENT }
      quote = BLOCK_COMMENT
      continue
    }
    const family = quoteFamilyOf(character, dialect)
    if (character === escape && quote !== "'") {
      index++
      continue
    }
    if (family !== null && family === quote) {
      if (isDoubledQuote(text, index, quote, dialect)) index++
      else quote = null
      continue
    }
    if (quote === null && family !== null) {
      quote = family
      continue
    }
    yield { index, quote }
  }
}

/**
 * Where quoted strings end: the position of each quote mark that closes one, so `"a" -p "b"` gives the second and the
 * fourth quote mark and a caller can tell "b" starts a value while `" -p "` does not. A quote inside the other kind
 * (`"it's"`) ends nothing. Text whose quotes don't pair up (`don't … --password "x"`) can't be told apart, so it has no
 * closing quotes: redaction then keeps working instead of skipping a real value. One pass, so a caller asking about
 * many positions doesn't rescan the text.
 */
export function closingQuotePositions(text: string, dialect: ShellDialect = DEFAULT_DIALECT): Set<number> {
  const closing = new Set<number>()
  const escape = escapeOf(dialect)
  let quote: QuoteState = null
  for (let index = 0; index < text.length; index++) {
    const character = text[index]
    const family = quoteFamilyOf(character, dialect)
    if (character === escape && quote !== "'") {
      index++
    } else if (family !== null && family === quote) {
      if (isDoubledQuote(text, index, quote, dialect)) {
        index++
      } else {
        closing.add(index)
        quote = null
      }
    } else if (quote === null && family !== null) {
      quote = family
    }
  }
  return quote === null ? closing : new Set()
}

export function isOutsideQuotes(text: string, position: number, dialect: ShellDialect = DEFAULT_DIALECT): boolean {
  for (const { index, quote } of quotedCharacters(text, dialect)) {
    if (index >= position) return quote === null
  }
  return true
}

/** A lone `&` runs the step before it in the background; `2>&1`, `&>` and `>&` are redirections, not separators. */
function isRedirection(text: string, index: number): boolean {
  return text[index] === '&' && (text[index - 1] === '>' || text[index - 1] === '<' || text[index + 1] === '>')
}

/** A piece of text between separators, and the separator that ended it (null for the last piece). */
export interface SeparatedPart {
  text: string
  separatorAfter: string | null
}

// What may come before a PowerShell `&` that is the call operator and not the end of a statement: nothing, or a block
// or group opening, an assignment, or a pipe (`if ($x) { & "C:\x.exe" }`, `$out = & git status`, `a | & b`)
const BEFORE_CALL_OPERATOR = /(?:^|[{(=|])$/

interface SeparatorSearch {
  separators: string[]
  /** Where the statement the position is in starts */
  statementStart: number
  dialect: ShellDialect
}

/**
 * The separator that starts at `index`, or undefined. A `&` that starts a statement is not one in PowerShell: it is the
 * call operator (`& "C:\Tools\x.exe" arg`); anywhere else it ends the statement.
 */
function separatorAt(text: string, index: number, { separators, statementStart, dialect }: SeparatorSearch) {
  if (isRedirection(text, index)) return undefined
  const separator = separators.find((candidate) => text.startsWith(candidate, index))
  // Read only for a PowerShell `&`: slicing the statement for every character would make a long command quadratic
  const isCallOperator =
    isPowerShell(dialect) && separator === '&' && BEFORE_CALL_OPERATOR.test(text.slice(statementStart, index).trimEnd())
  return isCallOperator ? undefined : separator
}

/** Splits on any separator outside quotes, keeping each piece's text as written and the separator that follows it. */
export function splitKeepingSeparators(
  text: string,
  separators: string[],
  dialect: ShellDialect = DEFAULT_DIALECT
): SeparatedPart[] {
  const parts: SeparatedPart[] = []
  let partStart = 0
  let skipUntil = 0
  for (const { index, quote } of quotedCharacters(text, dialect)) {
    if (quote !== null || index < skipUntil) continue
    const separator = separatorAt(text, index, { separators, statementStart: partStart, dialect })
    if (!separator) continue
    parts.push({ text: text.slice(partStart, index), separatorAfter: separator })
    partStart = index + separator.length
    skipUntil = partStart
  }
  parts.push({ text: text.slice(partStart), separatorAfter: null })
  return parts
}

/** Splits on any separator that sits outside single or double quotes. */
export function splitOutsideQuotes(
  text: string,
  separators: string[],
  dialect: ShellDialect = DEFAULT_DIALECT
): string[] {
  return splitKeepingSeparators(text, separators, dialect)
    .map((part) => part.text.trim())
    .filter((part) => part !== '')
}

/**
 * Where the last separator outside quotes starts at or before `limit`, or -1. `&&` counts once, at its first
 * character, so cutting there never leaves half a separator behind.
 */
export function lastSeparatorAtOrBefore(
  text: string,
  limit: number,
  separators: string[],
  dialect: ShellDialect = DEFAULT_DIALECT
): number {
  let last = -1
  let skipUntil = 0
  let statementStart = 0
  for (const { index, quote } of quotedCharacters(text, dialect)) {
    if (index > limit) break
    if (quote !== null || index < skipUntil) continue
    const separator = separatorAt(text, index, { separators, statementStart, dialect })
    if (!separator) continue
    last = index
    skipUntil = index + separator.length
    statementStart = skipUntil
  }
  return last
}

/** Command or process substitution outside single quotes: the shell runs another command inside this one. */
export function containsCommandSubstitution(text: string, dialect: ShellDialect = DEFAULT_DIALECT): boolean {
  for (const { index, quote } of quotedCharacters(text, dialect)) {
    if (quote === "'" || quote === BLOCK_COMMENT) continue
    if (text.startsWith(COMMAND_SUBSTITUTION_OPENER, index)) return true
    // A backtick runs a command in POSIX shells; in PowerShell it escapes, and process substitution doesn't exist
    if (isPowerShell(dialect)) continue
    if (text[index] === '`') return true
    if (quote === null && PROCESS_SUBSTITUTION_OPENERS.some((opener) => text.startsWith(opener, index))) return true
  }
  return false
}

// A `#` starts a comment only at the start of a word: `$#`, `${#x}` and `a#b` are not comments.
// (bash and agents' shells treat it this way; interactive zsh only does with `interactivecomments` set.)
const WORD_BOUNDARY = /[\s;&|()]/

/** Where the first `# …` comment starts (outside quotes, at the start of a word), or -1. */
export function commentStart(text: string, dialect: ShellDialect = DEFAULT_DIALECT): number {
  for (const { index, quote } of quotedCharacters(text, dialect)) {
    if (quote !== null || text[index] !== '#') continue
    if (index === 0 || WORD_BOUNDARY.test(text[index - 1])) return index
  }
  return -1
}

/** A PowerShell text without its `<# … #>` block comments, each run of them replaced by one space. */
function withoutBlockComments(text: string): string {
  const inComment = new Set<number>()
  for (const { index, quote } of quotedCharacters(text, POWERSHELL_DIALECT)) {
    if (quote === BLOCK_COMMENT) inComment.add(index)
  }
  if (inComment.size === 0) return text
  let result = ''
  for (let index = 0; index < text.length; index++) {
    if (!inComment.has(index)) result += text[index]
    else if (!inComment.has(index - 1)) result += ' '
  }
  return result
}

/**
 * Removes `# …` comments up to the end of each line. Quote tracking restarts after each comment, so an
 * apostrophe inside one (`# let's check`) can't leave a quote "open" for the rest of the command.
 */
export function stripComments(text: string, dialect: ShellDialect = DEFAULT_DIALECT): string {
  let result = ''
  let rest = isPowerShell(dialect) ? withoutBlockComments(text) : text
  for (let start = commentStart(rest, dialect); start !== -1; start = commentStart(rest, dialect)) {
    result += rest.slice(0, start)
    const lineEnd = rest.indexOf('\n', start)
    if (lineEnd === -1) return result
    rest = rest.slice(lineEnd)
  }
  return result + rest
}

/**
 * The text with everything inside quotes (and the quote marks and escapes themselves) replaced by `_`, keeping
 * every position — so a pattern can be matched against the unquoted parts only and applied to the original.
 */
export function maskQuotedText(text: string, dialect: ShellDialect = DEFAULT_DIALECT): string {
  const masked = Array.from({ length: text.length }, () => '_')
  for (const { index, quote } of quotedCharacters(text, dialect)) {
    if (quote === null) masked[index] = text[index]
  }
  return masked.join('')
}

/** The text with what the shell takes literally (single-quoted text, escapes, quote marks) replaced by `_`. */
export function maskLiteralText(text: string, dialect: ShellDialect = DEFAULT_DIALECT): string {
  const masked = Array.from({ length: text.length }, () => '_')
  for (const { index, quote } of quotedCharacters(text, dialect)) {
    if (quote !== "'" && quote !== BLOCK_COMMENT) masked[index] = text[index]
  }
  return masked.join('')
}

// A group `( … )`, a block `{ … }` or an array `@( … )` outside quotes runs commands of its own, whatever the first word is:
// `Get-Content (Remove-Item x -PassThru)`, `Write-Host (rm y)`. Only `$( … )` is let through here: it is checked by itself
const POWERSHELL_GROUPING = /(?<!\$)\(|\{/

/** Whether PowerShell text has a group, block or array outside quotes that may run something. */
export function containsPowerShellGrouping(text: string): boolean {
  return POWERSHELL_GROUPING.test(maskQuotedText(text, POWERSHELL_DIALECT))
}

export function startsWithWord(step: string, word: string): boolean {
  return step === word || step.startsWith(`${word} `) || step.startsWith(`${word}\t`)
}

/** A shell word with its quotes and escapes removed, and where it starts in the text. */
export interface ShellWord {
  word: string
  start: number
}

/**
 * The text's words as the shell would pass them to a command: split on whitespace outside quotes, with quote marks
 * and escapes removed (POSIX: `"a b"` → `a b`, `\"` → `"`; PowerShell: `` `" `` → `"`, `'it''s'` → `it's`, and `\`
 * stays). `$(…)` and other expansions are kept as written.
 */
export function shellWords(text: string, dialect: ShellDialect = DEFAULT_DIALECT): ShellWord[] {
  const words: ShellWord[] = []
  const escape = escapeOf(dialect)
  let quote: QuoteState = null
  let current: ShellWord | null = null
  const append = (character: string, index: number) => {
    current ??= { word: '', start: index }
    current.word += character
  }
  for (let index = 0; index < text.length; index++) {
    const character = text[index]
    const family = quoteFamilyOf(character, dialect)
    if (character === escape && quote !== "'") {
      current ??= { word: '', start: index }
      index++
      if (index < text.length) current.word += text[index]
      continue
    }
    if (quote !== null) {
      if (family !== quote) {
        append(character, index)
      } else if (isDoubledQuote(text, index, quote, dialect)) {
        append(character, index)
        index++
      } else {
        quote = null
      }
      continue
    }
    if (family !== null) {
      current ??= { word: '', start: index }
      quote = family
      continue
    }
    if (/\s/.test(character)) {
      if (current) words.push(current)
      current = null
      continue
    }
    append(character, index)
  }
  if (current) words.push(current)
  return words
}
