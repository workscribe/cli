// What `summary` and `export` print under a day's summary: the agent summaries saved for it, and which events the
// template left out. Both go to the console — never into an exported file.
import chalk from 'chalk'
import { log } from '../utils/logger'
import { countExcludedEvents } from '../summary/exclusions'
import { timeAgo } from '../utils/format'
import type { AgentSummary } from '../summary/agent-freshness'
import type { ScopedDay } from '../summary/day-scope'
import {
  emptyScopeText,
  keptDayText,
  printScopeNote,
  scopeFooterText,
  unknownDirectoryText,
} from '../summary/scope-notes'
import type { WorkscribeConfig } from '../config'
import type { SessionPayload } from '../ai/types'

/** "today", or "on 2026-11-20". */
function whenOf(date: string, today: string): string {
  return date === today ? 'today' : `on ${date}`
}

/** One line under a scoped day, when other projects had activity it doesn't show. To the console, never into the text. */
export function printScopeFooter(hiddenProjects: number, date: string, today: string): void {
  if (hiddenProjects === 0) return
  printScopeNote(scopeFooterText(hiddenProjects, whenOf(date, today)))
}

/** What a scope with nothing in it says, in place of an empty day: what it was, and what was hidden. */
export function describeEmptyScope(label: string, date: string, hiddenProjects: number): string {
  return emptyScopeText(label, `on ${date}`, hiddenProjects)
}

/** One line when the directory you are in has no recorded work, so the whole day is shown. */
export function printUnknownDirectoryNote(directory: string): void {
  printScopeNote(unknownDirectoryText(directory, 'day'))
}

/** One line when a scope was asked for on a day whose events were removed: the summaries kept for it are the whole day's. */
export function printKeptDayNote(): void {
  printScopeNote(keptDayText())
}

export function printExcludedFooter(sessionPayloads: SessionPayload[], excluded: Set<string>): void {
  const excludedCounts = countExcludedEvents(sessionPayloads, excluded)
  if (excludedCounts.size === 0) return
  const total = [...excludedCounts.values()].reduce((sum, count) => sum + count, 0)
  const breakdown = [...excludedCounts.entries()].map(([category, count]) => `${category} ×${count}`).join(', ')
  log.plain(chalk.dim(`  ℹ ${total} event${total === 1 ? '' : 's'} not included in summary (${breakdown})`))
  log.plain(chalk.dim('    Use --verbose to inspect · workscribe config set summary.includeCategories to opt in'))
  log.plain('')
}

/** The session a note about its saved summary is for, with that summary. */
interface AgentNoteSession {
  project: string | null
  saved: AgentSummary | null
}

/** The commands that take `--agent` and print these notes. */
export type DayCommandName = 'summary' | 'export'

/** The saved summaries `--agent` would show, so the plain command says they exist and how to see them. */
export function agentSummaryHintOf(saved: (AgentSummary | null)[], command: DayCommandName): string | null {
  const count = saved.filter((entry) => entry !== null).length
  if (count === 0) return null
  const noun = count === 1 ? 'session has an agent summary' : 'sessions have agent summaries'
  return `${count} ${noun} saved — workscribe ${command} --agent shows ${count === 1 ? 'it' : 'them'}`
}

/** One line per session whose saved summary is older than its work, so it is clear what the summary leaves out. */
export function staleAgentNotesOf(sessions: AgentNoteSession[], now = Date.now()): string[] {
  return sessions.flatMap(({ project, saved }) => {
    if (saved === null || saved.newerEvents === 0 || saved.lastNewerAt === null) return []
    const noun = saved.newerEvents === 1 ? 'event' : 'events'
    const when = timeAgo(saved.lastNewerAt, now)
    return [
      `${project ?? 'unknown'}: ${saved.newerEvents} ${noun} since the summary was written (latest: ${when}) — run the workscribe skill again to update it`,
    ]
  })
}

/**
 * Under the agent's words, what each summary leaves out; under the template, that agent summaries exist. To the
 * console, never into the text, a post or an exported file.
 */
export function printAgentNotes(
  view: Pick<ScopedDay, 'source' | 'saved' | 'sessionPayloads'>,
  command: DayCommandName
): void {
  if (view.source === 'agent') {
    const sessions = view.sessionPayloads.map((payload, index) => ({
      project: payload.project,
      saved: view.saved[index],
    }))
    for (const note of staleAgentNotesOf(sessions)) log.plain(chalk.dim(`  ℹ ${note}`))
    return
  }
  const hint = agentSummaryHintOf(view.saved, command)
  if (hint !== null) log.plain(chalk.dim(`  (${hint})`))
}

// The coding agent whose `Stop` hook sends the reply a recap is made of: Antigravity's sends none
const RECAP_SOURCE = 'claude-code'

/**
 * One line, when a day had Claude Code sessions and `capture.agentMessages` is off, saying what turning it on adds: the
 * recap of each turn, told under its branch. To the console, like the footer above it — never into the summary text.
 */
export function printRecapsOffHint(
  sessionPayloads: SessionPayload[],
  config: Partial<Pick<WorkscribeConfig, 'capture'>>
): void {
  if (config.capture?.agentMessages === true) return
  const ranClaudeCode = sessionPayloads.some((payload) =>
    payload.agentSessions?.some((agentSession) => agentSession.source === RECAP_SOURCE)
  )
  if (!ranClaudeCode) return
  log.plain(
    chalk.dim(
      "  ℹ Claude Code's recaps are off: workscribe config set capture.agentMessages true tells what each of its turns did"
    )
  )
  log.plain('')
}
