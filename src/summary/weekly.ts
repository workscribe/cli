import { log } from '../utils/logger'
import { todayDate, startOfWeek, eachDayOfRange } from '../utils/format'
import { locationContextFrom, threadRepoCwd, threadToPayload, type LocationContext } from './payload'
import { postSummary, type WebhookOptions } from './webhook'
import { DAY_GIT_BUDGET_MS, lookupDayCommits } from './day-commits'
import { createReadResolver } from './read-resolver'
import { keepsStdoutClean, type SummaryFormat } from './output-format'
import { toPlainText } from './plain-text'
import { weekLayoutOf, type WeekLayoutData } from '../ai/engines/template/week'
import { narrowThread } from './day-scope'
import { emptyScopeText, printScopeNote, scopeFooterText, unknownDirectoryText } from './scope-notes'
import type { ScopeJson, ScopeMatcher } from './directory-scope'
import type { AIProvider, SessionPayload, WeekLayout, WeekSummaryPayload } from '../ai/types'
import type { WorkscribeConfig } from '../config'
import type { DayBlock, DayThread } from '../db/day-threads'

/** All of the week's git lookups together get at most the day's budget: one `git log` per repo covers the week. */
export const WEEK_GIT_BUDGET_MS = DAY_GIT_BUDGET_MS

export interface WeeklySummaryOptions extends WebhookOptions {
  /** Accepted for compatibility with 1.x scripts — weekly digests are always rendered fresh now. */
  fresh?: boolean
  /** Each project then each branch (the default), or day by day */
  by?: WeekLayout
  /** `--format`; `summary.format` decides without it */
  format?: SummaryFormat
}

/** Which part of the week is told (WOR-199): what narrows it, what it is called, and what a post sends. */
export interface WeekScope {
  /** What holds an event; null tells the whole week */
  matcher: ScopeMatcher | null
  /** What the scope is called in "No activity in <label> this week" */
  label: string
  /** What the JSON says of the scope: its kind, and the name of what it is when it isn't the whole week */
  json: ScopeJson
  /** `--project` was passed, so a post sends this scope's week; without it a post sends the whole week */
  postsScoped: boolean
  /** The directory the command ran in when nothing is recorded for it, so the whole week is shown and the note says why */
  unknownDirectory?: string
}

interface RunWeeklySummaryInput {
  options: WeeklySummaryOptions
  config: WorkscribeConfig
  provider: AIProvider
  /** A day's blocks and threads — `loadDayThreads`, after the caller checked the data is upgraded */
  loadDay: (date: string) => DayBlock[]
  scope: WeekScope
}

/** A thread of the week with the payload it was told from. */
interface WeekThread {
  date: string
  thread: DayThread
  block: DayBlock
  payload: SessionPayload
}

type WeekDays = WeekSummaryPayload['days']

/** What building a payload from a thread needs besides the thread: where it ran, and which of its files git ignores. */
interface PayloadContext {
  context: LocationContext
  readPaths: ReturnType<typeof createReadResolver>
}

/** git's commits for every thread: one `git log` per repo over the week, within one budget. */
function commitsOfThreads(threads: DayThread[]): ReturnType<typeof lookupDayCommits> {
  const windows = threads.map((thread) => ({
    cwd: threadRepoCwd(thread),
    startedAt: thread.startedAt,
    endedAt: thread.endedAt,
  }))
  return lookupDayCommits(windows, { budgetMs: WEEK_GIT_BUDGET_MS })
}

interface CollectWeekInput extends PayloadContext {
  weekStart: string
  today: string
  loadDay: RunWeeklySummaryInput['loadDay']
}

/** Every thread of Mon–today with its payload, built once: git is asked for the whole week at one time. */
function collectWeekThreads({ weekStart, today, loadDay, context, readPaths }: CollectWeekInput): WeekThread[] {
  const threads = eachDayOfRange(weekStart, today).flatMap((date) =>
    loadDay(date).flatMap((block) => block.threads.map((thread) => ({ date, thread, block })))
  )
  const commits = commitsOfThreads(threads.map(({ thread }) => thread))
  return threads.map((entry, index) => ({
    ...entry,
    payload: threadToPayload(entry.thread, entry.block, { context, gitCommits: commits[index], readPaths }),
  }))
}

/** The payloads grouped by day, in the order the threads came. */
function daysOf(threads: { date: string; payload: SessionPayload }[]): WeekDays {
  const days = new Map<string, WeekDays[number]>()
  for (const { date, payload } of threads) {
    const day = days.get(date) ?? { date, sessions: [] }
    day.sessions.push(payload)
    days.set(date, day)
  }
  return [...days.values()]
}

interface NarrowedWeek {
  days: WeekDays
  /** Other projects with work in the week and none in scope, each once; the work with no project counts as one */
  hiddenProjects: number
}

/** A thread of the week as the scope shows it: whole, narrowed to its events in scope, or null when none is. */
interface Narrowed {
  entry: WeekThread
  thread: DayThread | null
  /** Where the commits of a narrowed thread are in the lookup made for them; -1 when it is whole or hidden */
  commitIndex: number
}

function narrowAll(threads: WeekThread[], matcher: ScopeMatcher): Narrowed[] {
  let retold = 0
  return threads.map((entry) => {
    const thread = narrowThread(entry.thread, matcher)
    const isNarrowed = thread !== null && thread !== entry.thread
    return { entry, thread, commitIndex: isNarrowed ? retold++ : -1 }
  })
}

/**
 * The projects with work in the week and none shown, as the day counts them: a hidden thread's project, each once, unless
 * that project is shown in some other thread; the work with no project is one project, counted for any thread hidden.
 */
function hiddenProjectsOf(narrowed: Narrowed[]): number {
  const shown = new Set(narrowed.flatMap(({ entry, thread }) => (thread === null ? [] : [entry.thread.projectId])))
  const hidden = narrowed.flatMap(({ entry, thread }) => {
    const { projectId } = entry.thread
    const isShownElsewhere = projectId !== null && shown.has(projectId)
    return thread === null && !isShownElsewhere ? [projectId] : []
  })
  return new Set(hidden).size
}

/**
 * The week as the scope shows it. A thread whose events are all in scope keeps the payload it was built with, so git is not
 * asked again; one that is only partly in scope is told again from its events in scope, with the commits of its own window.
 */
function narrowWeek(
  threads: WeekThread[],
  matcher: ScopeMatcher,
  { context, readPaths }: PayloadContext
): NarrowedWeek {
  const narrowed = narrowAll(threads, matcher)
  const retold = narrowed.flatMap(({ thread, commitIndex }) => (commitIndex >= 0 && thread ? [thread] : []))
  const commits = retold.length > 0 ? commitsOfThreads(retold) : []
  const shown = narrowed.flatMap(({ entry, thread, commitIndex }) => {
    if (thread === null) return []
    const gitCommits = commitIndex >= 0 ? commits[commitIndex] : null
    const payload =
      commitIndex < 0 ? entry.payload : threadToPayload(thread, entry.block, { context, gitCommits, readPaths })
    return [{ date: entry.date, payload }]
  })
  return { days: daysOf(shown), hiddenProjects: hiddenProjectsOf(narrowed) }
}

interface WeekJsonInput {
  payload: WeekSummaryPayload
  includeCategories: string[]
  scope: WeekScope
  hiddenProjects: number
}

/** The layout without the label of each project, which is for the text: `week --json` keeps the shape it has always had. */
function withoutLabels(layout: WeekLayoutData): WeekLayoutData {
  if (layout.by !== 'project') return layout
  return { by: 'project', projects: layout.projects.map(({ label: _label, ...project }) => project) }
}

/** The week as one JSON document (`summary.format=json`): projects → branches, or days → bullets, and the scope. */
function weekJson({ payload, includeCategories, scope, hiddenProjects }: WeekJsonInput): string {
  const { weekStart, weekEnd } = payload
  const layout = withoutLabels(weekLayoutOf(payload, includeCategories))
  return JSON.stringify(
    { weekStart, weekEnd, ...layout, scope: scope.json, hidden: { projects: hiddenProjects } },
    null,
    2
  )
}

async function writeWeeklySummary(provider: AIProvider, payload: WeekSummaryPayload): Promise<string> {
  if (provider.summarizeWeek) return provider.summarizeWeek(payload)
  return provider.summarize({ date: payload.weekEnd, sessions: payload.days.flatMap((day) => day.sessions) })
}

interface PrintWeekInput {
  format: SummaryFormat | undefined
  /** The week as told, empty when nothing in the scope had activity */
  summary: string
  payload: WeekSummaryPayload
  shown: NarrowedWeek
  scope: WeekScope
  includeCategories: string[]
}

/** The week in the format asked for, with the notes under it: what was left out, and why everything is shown. */
function printWeek({ format, summary, payload, shown, scope, includeCategories }: PrintWeekInput): void {
  const hasWeek = shown.days.length > 0
  const emptyText = emptyScopeText(scope.label, 'this week', shown.hiddenProjects)
  // Only the JSON or the plain text on stdout, so it can be piped
  if (format === 'json') {
    log.plain(weekJson({ payload, includeCategories, scope, hiddenProjects: shown.hiddenProjects }))
  } else if (format === 'text') {
    log.plain(hasWeek ? toPlainText(summary) : emptyText)
  } else if (hasWeek) {
    log.plain('')
    log.plain(summary)
    log.plain('')
    if (shown.hiddenProjects > 0) printScopeNote(scopeFooterText(shown.hiddenProjects, 'this week'))
    if (scope.unknownDirectory !== undefined) printScopeNote(unknownDirectoryText(scope.unknownDirectory, 'week'))
  } else {
    log.plain(emptyText)
  }
}

interface PostWeekInput {
  options: WeeklySummaryOptions
  config: WorkscribeConfig
  provider: AIProvider
  scope: WeekScope
  /** The week as shown, empty when nothing in the scope had activity */
  summary: string
  hasWeek: boolean
  /** The week's payload with nothing narrowed: what a post sends unless `--project` was passed */
  wholePayload: WeekSummaryPayload
}

/** Posts the week: the whole week, unless `--project` named a scope, then that scope's (and nothing when it had no activity). */
async function postWeek({
  options,
  config,
  provider,
  scope,
  summary,
  hasWeek,
  wholePayload,
}: PostWeekInput): Promise<void> {
  if (!options.slack && !options.webhook) return
  const postsScopedWeek = scope.matcher === null || scope.postsScoped
  if (postsScopedWeek && !hasWeek) return
  const posted = postsScopedWeek ? summary : await writeWeeklySummary(provider, wholePayload)
  const format = options.format ?? config.summary?.format
  // Posting sends the markdown, its status on stderr when the output is only JSON or plain text
  await postSummary({ options, config, summary: posted, statusToStderr: keepsStdoutClean(format) })
}

/**
 * Shared flow for `summary --week` and `week`: collect Mon–today's threads once, narrow them to the scope, render the week,
 * post it. A post sends the whole week unless `--project` was passed, so a standup is never partial by accident.
 */
export async function runWeeklySummary(input: RunWeeklySummaryInput): Promise<void> {
  const { options, config, provider, loadDay, scope } = input
  const today = todayDate()
  const weekStart = startOfWeek(today)
  const payloadContext = { context: locationContextFrom(config), readPaths: createReadResolver() }
  const threads = collectWeekThreads({ weekStart, today, loadDay, ...payloadContext })
  if (threads.length === 0) {
    log.plain('No activity captured this week.')
    return
  }

  const wholeDays = daysOf(threads)
  const shown = scope.matcher
    ? narrowWeek(threads, scope.matcher, payloadContext)
    : { days: wholeDays, hiddenProjects: 0 }
  const payloadOf = (days: WeekDays): WeekSummaryPayload => ({
    weekStart,
    weekEnd: today,
    by: options.by ?? 'project',
    days,
  })
  const hasWeek = shown.days.length > 0
  const summary = hasWeek ? await writeWeeklySummary(provider, payloadOf(shown.days)) : ''
  const format = options.format ?? config.summary?.format
  const includeCategories = config.summary?.includeCategories ?? []
  printWeek({ format, summary, payload: payloadOf(shown.days), shown, scope, includeCategories })
  await postWeek({ options, config, provider, scope, summary, hasWeek, wholePayload: payloadOf(wholeDays) })
}
