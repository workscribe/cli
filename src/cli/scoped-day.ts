// A day as the scope shows it, for `summary` and `export` (WOR-198, WOR-199): rendered whole once, then narrowed.
import { renderDay, type RenderedDay, type SummarySource } from '../summary/day'
import { scopeDay, type ScopedDay } from '../summary/day-scope'
import { createScopeMatcher } from '../summary/directory-scope'
import type { Command } from 'commander'
import type { AIProvider } from '../ai/types'
import type { WorkscribeConfig } from '../config'
import type { DayBlock } from '../db/day-threads'
import type { ChosenScope } from './day-scope'
import { fail } from './fail'

/** The day with no scope: every section shown, nothing hidden. */
function wholeDay(day: RenderedDay): ScopedDay {
  return { ...day, hiddenProjects: 0 }
}

/** `--agent`, which `summary` and `export` take: show the saved agent summaries instead of the template. */
export function addAgentOption(command: Command): Command {
  return command.option('--agent', 'show the agent summaries saved for each session, and only those')
}

/** `--fresh` asked the template to ignore saved summaries; it never shows them now, so the flag only keeps old scripts working. */
export function addFreshOption(command: Command): Command {
  return command.option('--fresh', 'accepted for older scripts: the plain command always tells the template')
}

/** Whose words the command tells: the agent's with `--agent`, else the template's. */
export function sourceOf(options: { agent?: boolean }): SummarySource {
  return options.agent === true ? 'agent' : 'template'
}

/** Whether a day told in the agent's words has none of them to show: no saved summary in any section. */
export function hasNoAgentSummary(view: Pick<ScopedDay, 'source' | 'saved'>): boolean {
  return view.source === 'agent' && view.saved.every((entry) => entry === null)
}

/** What `--agent` says for a day that has no saved summary in any section. */
export function noAgentSummaryOn(date: string): string {
  return `No agent summary saved for ${date}.`
}

export interface ScopedViewInput {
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

/** The whole day, rendered once (posting sends it), and the scope's view of it. */
export async function renderViews(
  input: ScopedViewInput & { source?: SummarySource; failure?: string }
): Promise<{ day: RenderedDay; view: ScopedDay }> {
  const { date, blocks, config, provider, source, failure = 'Summary failed' } = input
  try {
    const day = await renderDay({ date, blocks, config, provider, source })
    return { day, view: await scopedView(day, input) }
  } catch (error) {
    return fail(`${failure}: ${(error as Error).message}`)
  }
}
