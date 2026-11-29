// The agent's recap as one short phrase for the closing line (`shortRecap`), or as up to two sentences for a branch's
// bullets (`describeRecap`). Pure.
import type { AgentSessionPayload } from '../../types'

const RECAP_MAX_CHARS = 100
const ELLIPSIS = '…'
// A sentence ends at a full stop and a capital: "e.g. the parser" doesn't end one
const SENTENCE_END = /(?<=[.!?])\s+(?=[A-Z0-9])/
// Markdown the agent starts a line with: headings, bullets, quotes, numbering
const LINE_MARKER = /^\s*(?:#{1,6}|[-*>]|\d+[.)])\s*/

/** The recap's first line with any words, without its markdown marker. */
function firstLineOf(recap: string): string {
  const lines = recap.split('\n').map((line) => line.replace(LINE_MARKER, '').trim())
  return lines.find((line) => line !== '') ?? ''
}

/** The recap's first sentence on one line, without its final full stop, cut to a short length. */
export function shortRecap(recap: string): string {
  const [firstSentence = ''] = firstLineOf(recap).split(SENTENCE_END)
  const phrase = firstSentence.trim().replace(/[.!?]+$/, '')
  if (phrase.length <= RECAP_MAX_CHARS) return phrase
  return `${phrase.slice(0, RECAP_MAX_CHARS - 1).trimEnd()}${ELLIPSIS}`
}

const DESCRIBED_MAX_SENTENCES = 2
const DESCRIBED_MAX_CHARS = 240
const FENCE = /^\s*(?:```|~~~)/
const TABLE_ROW = /^\s*\|/
const HORIZONTAL_RULE = /^\s*(?:[-*_]\s*){3,}$/
const CODE_SPAN = /`([^`]+)`/g
// A code span is one token while the recap is split and cut, so neither can fall inside it
const SPAN_OPEN = '\uE000'
const SPAN_CLOSE = '\uE001'
const SPAN_TOKEN = /\uE000(\d+)\uE001/g
// A list, heading or quote marker needs a space after it: `**bold**` at the start of a line is not a bullet
const PROSE_LINE_MARKER = /^\s*(?:#{1,6}|[-*+>]|\d+[.)])\s+/
// No letter or digit left: a line of only markup
const NO_WORDS = /^[\W_]+$/
const LINK = /!?\[([^\]]*)\]\([^)]*\)/g
const EMPHASIS = [/\*\*(.+?)\*\*/g, /__(.+?)__/g, /\*(.+?)\*/g, /(?<!\w)_(.+?)_(?!\w)/g]
const TRAILING_PUNCTUATION = /[\s.!?:;,]+$/
const SENTENCE_STOP = /[.!?]$/

/** The prose lines of a recap: what is left when fenced code, table rows and rules are gone. */
function proseLinesOf(recap: string): string[] {
  let isInFence = false
  const lines: string[] = []
  for (const line of recap.split('\n')) {
    if (FENCE.test(line)) isInFence = !isInFence
    else if (!isInFence && !TABLE_ROW.test(line) && !HORIZONTAL_RULE.test(line)) lines.push(line)
  }
  return lines
}

/** A line without its markdown: the list or heading marker, links, emphasis. Its code spans are set aside as tokens. */
function plainLine(line: string, spans: string[]): string {
  const withSpansSetAside = line.replace(CODE_SPAN, (_match, code: string) => {
    spans.push(code)
    return `${SPAN_OPEN}${spans.length - 1}${SPAN_CLOSE}`
  })
  const withoutLinks = withSpansSetAside.replace(LINK, '$1').replace(PROSE_LINE_MARKER, '')
  const plain = EMPHASIS.reduce((current, pattern) => current.replace(pattern, '$1'), withoutLinks)
    .replace(/\s+/g, ' ')
    .trim()
  return NO_WORDS.test(plain) ? '' : plain
}

function restored(text: string, spans: string[]): string {
  return text.replace(SPAN_TOKEN, (_token, index: string) => spans[Number(index)] ?? '')
}

/** Every line of the recap is a unit, and so is every sentence of a line: a heading is one. */
function unitsOf(recap: string, spans: string[]): string[] {
  return proseLinesOf(recap)
    .map((line) => plainLine(line, spans))
    .flatMap((line) => line.split(SENTENCE_END))
    .map((unit) => unit.trim())
    .filter((unit) => unit !== '')
}

/** Units joined as sentences: a full stop between them where one is missing. */
function joinedUnits(units: string[]): string {
  return units
    .map((unit, index) => (index < units.length - 1 && !SENTENCE_STOP.test(unit) ? `${unit}.` : unit))
    .join(' ')
}

/** The words that fit in `limit` characters (counting code spans as they read), with an ellipsis; a span is one word. */
function cutAtWord(unit: string, spans: string[], limit: number): string {
  const kept: string[] = []
  for (const word of unit.split(' ')) {
    if (restored([...kept, word].join(' '), spans).length > limit - ELLIPSIS.length) break
    kept.push(word)
  }
  return kept.length === 0 ? '' : `${kept.join(' ').replace(TRAILING_PUNCTUATION, '')}${ELLIPSIS}`
}

/**
 * A recap told in up to two sentences within 240 characters, on one line and without markdown: tables, fenced code and
 * rules left out, bullets, headings and numbers read as sentences, links, emphasis and backticks reduced to their
 * words. Sentences are kept whole — a second one that doesn't fit is dropped — and one that alone is too long is cut
 * at a word, with an ellipsis. Empty when nothing is left to tell.
 */
export function describeRecap(recap: string): string {
  const spans: string[] = []
  const units = unitsOf(recap, spans)
  const told: string[] = []
  for (const unit of units.slice(0, DESCRIBED_MAX_SENTENCES)) {
    if (restored(joinedUnits([...told, unit]), spans).length > DESCRIBED_MAX_CHARS) break
    told.push(unit)
  }
  if (told.length === 0 && units.length > 0) return restored(cutAtWord(units[0], spans, DESCRIBED_MAX_CHARS), spans)
  return restored(joinedUnits(told), spans).replace(TRAILING_PUNCTUATION, '')
}

/**
 * The latest recap among these agent sessions (by when each was last seen) — null when none has one. A newer session
 * with no recap is skipped: its work is still told, and the last thing an agent said is the best account there is.
 */
export function latestRecapOf(sessions: AgentSessionPayload[]): string | null {
  const withRecap = sessions.filter((session) => session.recap !== null && session.recap.trim() !== '')
  const latest = withRecap.sort((first, second) => second.lastSeenAt.localeCompare(first.lastSeenAt))[0]
  return latest?.recap ?? null
}
