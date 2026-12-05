// How far a saved agent summary is behind the work it describes (WOR-177). `summary --agent` and `context --agent` show
// the saved text as it is, and this says what happened after it was written. Pure.
import { parseMetadata } from './event-metadata'
import type { SavedSummary } from './store'

/** The part of a stored event the comparison reads. */
export interface TimedEvent {
  captured_at: string
  metadata: string | null
}

/** The work of a thread after its saved summary was written. */
export interface Freshness {
  /** Events whose last change is after the summary was saved; 0 when it is up to date */
  newerEvents: number
  /** When the latest of them happened, null when none */
  lastNewerAt: string | null
}

/** A saved agent summary with how far behind it is. */
export interface AgentSummary extends SavedSummary, Freshness {}

/**
 * When an event last changed. A repeated edit merges into its first event and moves `lastEditAt`, while the event keeps
 * its own time, so the later of the two is when the work happened. Ids say nothing here: a merge adds no id.
 */
function lastChangeOf(event: TimedEvent): string {
  const { lastEditAt } = parseMetadata(event.metadata)
  return typeof lastEditAt === 'string' && lastEditAt > event.captured_at ? lastEditAt : event.captured_at
}

/** The events of the thread that happened after the summary was saved. */
export function freshnessOf(events: readonly TimedEvent[], savedAt: string): Freshness {
  const times = events.map(lastChangeOf).filter((time) => time > savedAt)
  return {
    newerEvents: times.length,
    lastNewerAt: times.length === 0 ? null : times.reduce((latest, time) => (time > latest ? time : latest)),
  }
}

/** The saved summary with the work after it, or null when the thread has none. */
export function withFreshness(saved: SavedSummary | null, events: readonly TimedEvent[]): AgentSummary | null {
  return saved === null ? null : { ...saved, ...freshnessOf(events, saved.createdAt) }
}
