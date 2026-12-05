import { Command } from 'commander'
import chalk from 'chalk'
import { readConfig } from '../config'
import { log } from '../utils/logger'
import { todayDate } from '../utils/format'
import { currentDirectory } from '../utils/working-directory'
import type { SessionPayload } from '../ai/types'
import type { WorkscribeConfig } from '../config'
import { buildExcludedSet } from '../summary/exclusions'
import { formatSessionLabel } from '../summary/heading'
import { createSummaryWriter } from '../summary/writer'
import { printLegacyAiNotice } from './notices'
import { postSummary } from '../summary/webhook'
import type { ScopedDay } from '../summary/day-scope'
import { keepsStdoutClean, type SummaryFormat } from '../summary/output-format'
import { toPlainText } from '../summary/plain-text'
import { renderKeptDayAs } from '../summary/kept'
import { keptSummariesOf } from './kept-day'
import {
  describeEmptyScope,
  printExcludedFooter,
  printKeptDayNote,
  printRecapsOffHint,
  printAgentNotes,
  printScopeFooter,
  printUnknownDirectoryNote,
} from './day-notes'
import type { ChosenScope } from './day-scope'
import { addScopeOptions, chooseScopeFor, isUnknownDirectory, scopeJsonOf } from './scope-options'
import type { ScopeJson } from '../summary/directory-scope'
import {
  addAgentOption,
  addFreshOption,
  hasNoAgentSummary,
  noAgentSummaryOn,
  renderViews,
  sourceOf,
} from './scoped-day'
import { loadDayThreads, requireThreadData } from './thread-day'
import { addSummaryFormatOption, addWeekLayoutOption, parseSummaryFormat, runWeekCommand } from './week'
import { dateOf } from './date-option'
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
  /** With `--agent` only: whether the bullets are a saved agent summary or there is none for the session */
  source?: 'agent' | 'none'
  /** With `--agent` only, and only when the summary is older than the session's work: the events after it */
  newerEvents?: number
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

/** What `--agent` adds to a session of the document: whose words the bullets are, and the work after them. */
function agentFieldsOf(saved: ScopedDay['saved'][number]): Pick<SessionSummaryJson, 'source' | 'newerEvents'> {
  if (saved === null) return { source: 'none' }
  return saved.newerEvents > 0 ? { source: 'agent', newerEvents: saved.newerEvents } : { source: 'agent' }
}

function toJsonOutput(day: ScopedDay, date: string, scope: ScopeJson): string {
  const isAgent = day.source === 'agent'
  const sessions: SessionSummaryJson[] = day.sessionPayloads.map((sessionPayload, index) => ({
    project: sessionPayload.project,
    branch: sessionPayload.branch,
    durationMinutes: sessionPayload.durationMinutes,
    activeMinutes: sessionPayload.activeMinutes ?? null,
    alongside: sessionPayload.alongside ?? [],
    bullets: isAgent && day.saved[index] === null ? [] : parseBullets(stripHeading(day.summaries[index])),
    ...(isAgent ? agentFieldsOf(day.saved[index]) : {}),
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
  printAgentNotes(view, 'summary')
  printScopeFooter(view.hiddenProjects, date, todayDate())
  if (isUnknownDirectory(choice)) printUnknownDirectoryNote(currentDirectory())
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
  else if (isEmptyScope) log.plain(emptyScope)
  else if (hasNoAgentSummary(view)) log.plain(noAgentSummaryOn(date))
  else if (format === 'text') log.plain(toPlainText(view.fullSummary))
  else printMarkdownDay(view, context)
}

export function registerSummary(program: Command): void {
  const summaryCommand = program
    .command('summary')
    .description('Generate a work summary')
    .option('--date <YYYY-MM-DD>', 'date to summarize (default: today)')
    .option('--week', 'summarize the current week')
    .option('--verbose', 'show all captured events, including those left out of the summary')
    .option('--slack', 'post summary to Slack webhook from config')
    .option('--webhook <url>', 'post summary to a custom webhook URL')
  addFreshOption(summaryCommand)
  addAgentOption(summaryCommand)
  addScopeOptions(summaryCommand)
  addSummaryFormatOption(addWeekLayoutOption(summaryCommand)).action(async (options) => {
    if (options.by !== undefined && !options.week) fail('--by only applies to --week')
    const formatOption = parseSummaryFormat(options.format)
    // ── Weekly branch: the same handler as `workscribe week` ──────────────────
    if (options.week) {
      if (options.agent) fail('--agent is not available for the week yet')
      await runWeekCommand(options)
      return
    }

    const config = readConfig()
    printLegacyAiNotice(config)
    const provider = createSummaryWriter(config)

    requireThreadData()

    // ── Daily branch ─────────────────────────────────────────────────────────
    const date = dateOf(options.date)
    const choice = chooseScopeFor(options, config)

    const blocks = loadDayThreads(date)
    const format = formatOption ?? config.summary?.format

    if (blocks.length === 0) {
      // A day whose events were removed (WOR-179) still has the summaries saved for it
      const kept = keptSummariesOf(date)
      if (kept.length === 0) {
        log.plain(`No activity captured for ${date}`)
      } else {
        log.plain(renderKeptDayAs(format, date, kept))
        if (choice.scope.kind !== 'all' && !keepsStdoutClean(format)) printKeptDayNote()
      }
      return
    }

    const keepsStdoutToOutput = keepsStdoutClean(format)
    const { day, view } = await renderViews({ choice, date, blocks, config, provider, source: sourceOf(options) })
    if (view.needsGeneration && options.verbose) {
      if (keepsStdoutToOutput) log.notice(`--verbose is skipped with the ${format} format, to keep the output clean`)
      else printCapturedEvents(view.sessionPayloads, buildExcludedSet(config.summary?.includeCategories ?? []))
    }
    printDay(view, { choice, date, config, format })

    // A post sends the whole day, so a standup posted from inside one repo is never partial; `--project` names what to post
    const isProjectPost = options.project !== undefined
    if (isProjectPost && view.sessionPayloads.length === 0) return
    const posted = isProjectPost ? view : day
    // Nothing the agent saved is nothing to post: sections that only say so would reach the channel
    if (hasNoAgentSummary(posted)) return
    await postSummary({ options, config, summary: posted.fullSummary, statusToStderr: keepsStdoutToOutput })
  })
}
