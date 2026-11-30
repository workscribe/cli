import os from 'os'
import { Command } from 'commander'
import chalk from 'chalk'
import { readConfig } from '../config'
import { getDb } from '../db'
import { log } from '../utils/logger'
import { todayDate, parseDate } from '../utils/format'
import { currentDirectory } from '../utils/working-directory'
import type { AIProvider, SessionPayload } from '../ai/types'
import type { WorkscribeConfig } from '../config'
import type { DayBlock } from '../db/day-threads'
import { buildExcludedSet } from '../summary/exclusions'
import { formatSessionLabel } from '../summary/heading'
import { createSummaryWriter } from '../summary/writer'
import { printLegacyAiNotice } from './notices'
import { postSummary } from '../summary/webhook'
import { renderDay, type RenderedDay } from '../summary/day'
import { scopeDay, type ScopedDay } from '../summary/day-scope'
import { createScopeMatcher, type DirectoryScope } from '../summary/directory-scope'
import { keepsStdoutClean, type SummaryFormat } from '../summary/output-format'
import { toPlainText } from '../summary/plain-text'
import { renderKeptDayAs } from '../summary/kept'
import { keptSummariesOf } from './kept-day'
import {
  describeEmptyScope,
  printExcludedFooter,
  printRecapsOffHint,
  printSavedNote,
  printScopeFooter,
  printUnknownDirectoryNote,
} from './day-notes'
import { chooseDayScope, summaryScopeSetting, type ChosenScope } from './day-scope'
import { loadDayThreads, requireThreadData } from './thread-day'
import { addSummaryFormatOption, addWeekLayoutOption, parseSummaryFormat, runWeekCommand } from './week'
import { fail } from './fail'

interface SessionSummaryJson {
  project: string | null
  branch: string | null
  /** The thread's span, first event to last */
  durationMinutes: number
  /** The thread's own active time */
  activeMinutes: number | null
  /** The other projects worked in its block */
  alongside: string[]
  bullets: string[]
}

/** Parse bullet output into a clean string array. Handles both - and • prefixes. */
export function parseBullets(text: string): string[] {
  return text
    .split('\n')
    .map((line) => line.replace(/^[•\-]\s*/, '').trim())
    .filter(Boolean)
}

function stripHeading(summary: string): string {
  return summary.replace(/^## .+\n/, '')
}

/** What the document says of the scope: its kind, and the name of what it is when it isn't the whole day. */
interface ScopeJson {
  kind: DirectoryScope['kind']
  name?: string
}

function scopeJsonOf({ scope, label }: ChosenScope): ScopeJson {
  return scope.kind === 'all' ? { kind: 'all' } : { kind: scope.kind, name: label }
}

function toJsonOutput(day: ScopedDay, date: string, scope: ScopeJson): string {
  const sessions: SessionSummaryJson[] = day.sessionPayloads.map((sessionPayload, index) => ({
    project: sessionPayload.project,
    branch: sessionPayload.branch,
    durationMinutes: sessionPayload.durationMinutes,
    activeMinutes: sessionPayload.activeMinutes ?? null,
    alongside: sessionPayload.alongside ?? [],
    bullets: parseBullets(stripHeading(day.summaries[index])),
  }))
  const hidden = { projects: day.hiddenProjects }
  return JSON.stringify({ date, activeMinutes: day.activeMinutes, scope, hidden, sessions }, null, 2)
}

function printCapturedEvents(sessionPayloads: SessionPayload[], excluded: Set<string>): void {
  log.plain('')
  log.plain(chalk.bold('  Captured events (--verbose):'))
  for (const sessionPayload of sessionPayloads) {
    log.plain(chalk.dim(`\n  ${formatSessionLabel(sessionPayload)}`))
    for (const event of sessionPayload.events) {
      const tag = excluded.has(event.category) ? chalk.dim(`  [excluded] ${event.category}`) : `  ${event.category}`
      const hint = event.hint ? chalk.dim(` [${event.hint}]`) : ''
      const meta = Object.keys(event.metadata).length > 0 ? chalk.dim(` ${JSON.stringify(event.metadata)}`) : ''
      log.plain(`    ${tag}${hint}${meta}`)
    }
  }
  log.plain('')
}

/** The day with no scope: every section shown, nothing hidden. */
function wholeDay(day: RenderedDay): ScopedDay {
  return { ...day, hiddenProjects: 0 }
}

interface ScopedViewInput {
  choice: ChosenScope
  date: string
  blocks: DayBlock[]
  config: WorkscribeConfig
  provider: AIProvider
}

/** The day as the scope shows it: the whole day when the scope is the whole day. */
async function scopedView(day: RenderedDay, { choice, ...options }: ScopedViewInput): Promise<ScopedDay> {
  if (choice.scope.kind === 'all') return wholeDay(day)
  const matcher = createScopeMatcher(choice.scope, choice.projects)
  return scopeDay(day, { ...options, scope: { matcher, label: choice.label } })
}

/** The date asked for, or today; says why and stops when it can't be read. */
function dateOf(option: string | undefined): string {
  if (!option) return todayDate()
  try {
    return parseDate(option)
  } catch (error) {
    return fail((error as Error).message)
  }
}

/** The whole day, rendered once (posting sends it), and the scope's view of it. */
async function renderViews(
  input: ScopedViewInput & { fresh?: boolean }
): Promise<{ day: RenderedDay; view: ScopedDay }> {
  const { date, blocks, config, provider, fresh } = input
  try {
    const day = await renderDay({ date, blocks, config, provider, fresh })
    return { day, view: await scopedView(day, input) }
  } catch (error) {
    return fail(`Summary failed: ${(error as Error).message}`)
  }
}

interface PrintContext {
  choice: ChosenScope
  date: string
  config: WorkscribeConfig
  format: SummaryFormat | undefined
}

/** The markdown day, then the notes under it: what was saved, hidden or left out. */
function printMarkdownDay(view: ScopedDay, { choice, date, config }: PrintContext): void {
  log.plain('')
  log.plain(view.fullSummary)
  log.plain('')
  printSavedNote(view.saved)
  printScopeFooter(view.hiddenProjects, date, todayDate())
  if (choice.scope.kind === 'all' && choice.scope.reason === 'unknown') printUnknownDirectoryNote(currentDirectory())
  if (view.needsGeneration) {
    printExcludedFooter(view.sessionPayloads, buildExcludedSet(config.summary?.includeCategories ?? []))
    printRecapsOffHint(view.sessionPayloads, config)
  }
}

/** The day in the format asked for. An empty scope says so, and in JSON is still a document. */
function printDay(view: ScopedDay, context: PrintContext): void {
  const { choice, date, format } = context
  const emptyScope = describeEmptyScope(choice.label, date, view.hiddenProjects)
  const isEmptyScope = view.sessionPayloads.length === 0
  // JSON and text are only the document or the text on stdout, so they can be piped or pasted
  if (format === 'json') log.plain(toJsonOutput(view, date, scopeJsonOf(choice)))
  else if (format === 'text') log.plain(isEmptyScope ? emptyScope : toPlainText(view.fullSummary))
  else if (isEmptyScope) log.plain(emptyScope)
  else printMarkdownDay(view, context)
}

export function registerSummary(program: Command): void {
  const summaryCommand = program
    .command('summary')
    .description('Generate a work summary')
    .option('--date <YYYY-MM-DD>', 'date to summarize (default: today)')
    .option('--week', 'summarize the current week')
    .option('--fresh', 'ignore saved summaries and render the template')
    .option('--verbose', 'show all captured events, including those left out of the summary')
    .option('--slack', 'post summary to Slack webhook from config')
    .option('--webhook <url>', 'post summary to a custom webhook URL')
    .option('--all', "show the whole day, not only the current directory's work")
    .option('--project <name>', "show one project's work")
  addSummaryFormatOption(addWeekLayoutOption(summaryCommand)).action(async (options) => {
    if (options.by !== undefined && !options.week) fail('--by only applies to --week')
    if (options.week && (options.all || options.project !== undefined)) {
      fail('--all and --project apply to a day: `week` follows the scope in a later release')
    }
    const formatOption = parseSummaryFormat(options.format)
    // ── Weekly branch: the same handler as `workscribe week` ──────────────────
    if (options.week) {
      await runWeekCommand(options)
      return
    }

    const config = readConfig()
    printLegacyAiNotice(config)
    const provider = createSummaryWriter(config)

    requireThreadData()

    // ── Daily branch ─────────────────────────────────────────────────────────
    const date = dateOf(options.date)
    const choice = chooseDayScope(getDb(), {
      all: options.all,
      project: options.project,
      setting: summaryScopeSetting(config),
      directory: currentDirectory(),
      home: os.homedir(),
    })
    if (!choice.ok) fail(choice.message)

    const blocks = loadDayThreads(date)
    const format = formatOption ?? config.summary?.format

    if (blocks.length === 0) {
      // A day whose events were removed (WOR-179) still has the summaries saved for it
      const kept = keptSummariesOf(date)
      if (kept.length === 0) log.plain(`No activity captured for ${date}`)
      else log.plain(renderKeptDayAs(format, date, kept))
      return
    }

    const keepsStdoutToOutput = keepsStdoutClean(format)
    const { day, view } = await renderViews({ choice, date, blocks, config, provider, fresh: options.fresh })
    if (view.needsGeneration && options.verbose) {
      if (keepsStdoutToOutput) log.notice(`--verbose is skipped with the ${format} format, to keep the output clean`)
      else printCapturedEvents(view.sessionPayloads, buildExcludedSet(config.summary?.includeCategories ?? []))
    }
    printDay(view, { choice, date, config, format })

    // Posting sends the whole day, whatever the scope
    await postSummary({ options, config, summary: day.fullSummary, statusToStderr: keepsStdoutToOutput })
  })
}
