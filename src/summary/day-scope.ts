// A day's summary narrowed to a directory's scope (WOR-198), derived from the whole day's render: `renderDay` tells
// every thread in the words the command chose (the template's or the saved agent summaries'), and this step only
// chooses among its sections, so no saved summary changes, none is written, and a post of the whole day uses the whole
// render as it is. Only a thread with no project that is partly in scope is told again, from the events that are.
// Everything here is read-only.
import { DAY_GIT_BUDGET_MS, lookupDayCommits } from './day-commits'
import { formatSessionHeading } from './heading'
import { joinDay, noAgentSection, type RenderedDay, type SummarySource } from './day'
import type { ScopeMatcher } from './directory-scope'
import { locationContextFrom, threadRepoCwd, threadToPayload } from './payload'
import { createReadResolver } from './read-resolver'
import { findSlotsOf, MS_PER_MINUTE, toActiveMinutes, type SlotBounds } from '../sessions/blocks'
import { localDayBounds } from '../utils/format'
import type { AIProvider, SessionPayload } from '../ai/types'
import type { WorkscribeConfig } from '../config'
import type { DayBlock, DayThread } from '../db/day-threads'
import type { EventRow } from '../db/types'
import type { AgentSummary } from './agent-freshness'

/** A scope as a day is narrowed by it: what holds an event, and what the scope is called. */
export interface LabelledScope {
  matcher: ScopeMatcher
  /** What the scope is called in "Time worked in <label>:": a project's name, or a folder's */
  label: string
}

export interface ScopeDayOptions {
  date: string
  blocks: DayBlock[]
  config: WorkscribeConfig
  /** What tells the thread the template tells (the template) */
  provider: AIProvider
  scope: LabelledScope
}

/** The scope's share of a day: what `RenderedDay` has, for the threads in scope only. */
export interface ScopedDay extends Omit<RenderedDay, 'activeMinutes'> {
  /** The distinct slots of the events in scope, summed over the blocks: what `Time worked in …` says */
  activeMinutes: number
  /** How many other projects had activity that is not shown; the work with no project counts as one */
  hiddenProjects: number
}

/** A thread's section as the scope shows it: its payload, the saved summary it came from if any, and its text. */
interface Section {
  payload: SessionPayload
  saved: AgentSummary | null
  summary: string
}

type Decision = { kind: 'whole' } | { kind: 'hidden' } | { kind: 'partly'; events: EventRow[] }

/**
 * What a thread comes to under the scope, by its events: shown whole, hidden, or told by the events in scope. A project's
 * thread is whole or hidden (all its events are linked to it); a thread with no project, or a project's in a folder that
 * is no project's, can be partly in.
 */
function decide(thread: DayThread, matcher: ScopeMatcher): Decision {
  const events = matcher.eventsInScope(thread.events)
  if (events.length === 0) return { kind: 'hidden' }
  return events.length === thread.events.length ? { kind: 'whole' } : { kind: 'partly', events }
}

/**
 * The thread as the scope shows it, for a view told from payloads (the week): whole when all its events are in scope,
 * without the others when only some are, and nothing when none is. Its block, so who worked alongside, is not narrowed.
 */
export function narrowThread(thread: DayThread, matcher: ScopeMatcher): DayThread | null {
  const decision = decide(thread, matcher)
  if (decision.kind === 'hidden') return null
  return decision.kind === 'whole' ? thread : trimThreadTo(thread, decision.events)
}

function slotBoundsOf(date: string, config: WorkscribeConfig): SlotBounds {
  const { start, end } = localDayBounds(date)
  return { startMs: Date.parse(start), endMs: Date.parse(end), maxSpanMs: config.session.idleTimeout * MS_PER_MINUTE }
}

function distinctSlotsOf(events: EventRow[], bounds: SlotBounds): number {
  return new Set(events.flatMap((event) => findSlotsOf(event, bounds))).size
}

/**
 * The time of the events in scope: each block's own distinct slots, summed, as the day's time is, so a scope that holds
 * everything says what the day says (a long-running event's slots can reach into the next block).
 */
function scopedActiveMinutes(blocks: DayBlock[], matcher: ScopeMatcher, bounds: SlotBounds): number {
  const slots = blocks.map((block) =>
    distinctSlotsOf(matcher.eventsInScope(block.threads.flatMap((thread) => thread.events)), bounds)
  )
  return toActiveMinutes(slots.reduce((total, count) => total + count, 0))
}

/** The thread as the events in scope made it: only the agent sessions that ran in scope, or a recap of the others would be told under an event that is not theirs. */
function trimThreadTo(thread: DayThread, events: EventRow[]): DayThread {
  return {
    ...thread,
    events,
    agentSessions: thread.agentSessions.filter((agentSession) =>
      events.some((event) => event.agent_session_id === agentSession.id)
    ),
    startedAt: events[0].captured_at,
    endedAt: events[events.length - 1].captured_at,
  }
}

interface TellPartlyOptions {
  date: string
  block: DayBlock
  config: WorkscribeConfig
  provider: AIProvider
  bounds: SlotBounds
  source: SummarySource
}

/**
 * A thread told again from the events in scope: by the template, never by a summary of all its folders. With the
 * agent's words that is no story at all: its saved summary covers other folders, so there is none for this scope.
 */
async function tellPartly(thread: DayThread, events: EventRow[], options: TellPartlyOptions): Promise<Section> {
  const { date, block, config, provider, bounds, source } = options
  const trimmed = trimThreadTo(thread, events)
  if (source === 'agent') {
    const payload = {
      ...threadToPayload(trimmed, block, { context: locationContextFrom(config), gitCommits: null }),
      activeMinutes: toActiveMinutes(distinctSlotsOf(events, bounds)),
    }
    return { payload, saved: null, summary: noAgentSection(formatSessionHeading(payload)) }
  }
  const [gitCommits] = lookupDayCommits(
    [{ cwd: threadRepoCwd(trimmed), startedAt: trimmed.startedAt, endedAt: trimmed.endedAt }],
    { budgetMs: DAY_GIT_BUDGET_MS }
  )
  const payload = {
    ...threadToPayload(trimmed, block, {
      context: locationContextFrom(config),
      gitCommits,
      readPaths: createReadResolver(),
    }),
    activeMinutes: toActiveMinutes(distinctSlotsOf(events, bounds)),
  }
  return { payload, saved: null, summary: (await provider.summarize({ date, sessions: [payload] })).trim() }
}

/**
 * The day's sections that are in scope, in the day's order, with the time of what is in scope and a count of what was
 * left out. `day` is `renderDay` of the same `blocks`.
 */
export async function scopeDay(day: RenderedDay, options: ScopeDayOptions): Promise<ScopedDay> {
  const { date, blocks, config, provider, scope } = options
  const bounds = slotBoundsOf(date, config)
  const threads = blocks.flatMap((block) => block.threads.map((thread) => ({ thread, block })))
  const sections = await Promise.all(
    threads.map(async ({ thread, block }, index): Promise<Section | null> => {
      const decision = decide(thread, scope.matcher)
      if (decision.kind === 'hidden') return null
      if (decision.kind === 'partly') {
        return tellPartly(thread, decision.events, { date, block, config, provider, bounds, source: day.source })
      }
      return { payload: day.sessionPayloads[index], saved: day.saved[index], summary: day.summaries[index] }
    })
  )
  const shown = sections.filter((section): section is Section => section !== null)
  const hidden = new Set(threads.flatMap(({ thread }, index) => (sections[index] === null ? [thread.projectId] : [])))
  const sessionPayloads = shown.map((section) => section.payload)
  const summaries = shown.map((section) => section.summary)
  const activeMinutes = scopedActiveMinutes(blocks, scope.matcher, bounds)
  return {
    source: day.source,
    sessionPayloads,
    saved: shown.map((section) => section.saved),
    summaries,
    fullSummary: joinDay(summaries, sessionPayloads, activeMinutes, `Time worked in ${scope.label}:`),
    needsGeneration: day.source === 'template' && shown.length > 0,
    activeMinutes,
    hiddenProjects: hidden.size,
  }
}
