// What `summary` and `export` print under a day's summary: which sessions came from saved summaries, and which
// events the template left out. Both go to the console — never into an exported file.
import chalk from 'chalk'
import { log } from '../utils/logger'
import { countExcludedEvents } from '../summary/exclusions'
import {
  emptyScopeText,
  keptDayText,
  printScopeNote,
  scopeFooterText,
  unknownDirectoryText,
} from '../summary/scope-notes'
import type { WorkscribeConfig } from '../config'
import type { SessionPayload } from '../ai/types'
import type { SavedSummary } from '../summary/store'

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

/** Says which sessions came from saved summaries, so it's clear why --fresh would change the output. */
export function printSavedNote(saved: (SavedSummary | null)[]): void {
  const fromSkill = saved.filter((entry) => entry?.fromSkill).length
  const fromLegacyProvider = saved.filter((entry) => entry && !entry.fromSkill).length
  const parts = [
    fromSkill > 0 ? `${fromSkill} written by the Workscribe agent skill` : null,
    fromLegacyProvider > 0 ? `${fromLegacyProvider} written by an AI provider in Workscribe 1.x` : null,
  ].filter((part): part is string => part !== null)
  if (parts.length === 0) return
  log.plain(chalk.dim(`  (${parts.join(', ')} — use --fresh for the template summary)`))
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
