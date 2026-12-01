// A day as the scope shows it, for `summary` and `export` (WOR-198, WOR-199): rendered whole once, then narrowed.
import { renderDay, type RenderedDay } from '../summary/day'
import { scopeDay, type ScopedDay } from '../summary/day-scope'
import { createScopeMatcher } from '../summary/directory-scope'
import type { AIProvider } from '../ai/types'
import type { WorkscribeConfig } from '../config'
import type { DayBlock } from '../db/day-threads'
import type { ChosenScope } from './day-scope'
import { fail } from './fail'

/** The day with no scope: every section shown, nothing hidden. */
function wholeDay(day: RenderedDay): ScopedDay {
  return { ...day, hiddenProjects: 0 }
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
  input: ScopedViewInput & { fresh?: boolean; failure?: string }
): Promise<{ day: RenderedDay; view: ScopedDay }> {
  const { date, blocks, config, provider, fresh, failure = 'Summary failed' } = input
  try {
    const day = await renderDay({ date, blocks, config, provider, fresh })
    return { day, view: await scopedView(day, input) }
  } catch (error) {
    return fail(`${failure}: ${(error as Error).message}`)
  }
}
