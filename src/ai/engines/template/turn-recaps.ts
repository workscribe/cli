// The recaps an agent made turn by turn, as lines for the branch each belongs to: "Claude Code: Added the token check".
// A recap goes with the stretch of work its turn was: the branch of the session's latest event at or before it. Pure.
import { agentNameOf } from './agents'
import { branchKeysOf, branchOrderOf } from './event-branches'
import { describeRecap } from './recap'
import type { EventPayload, SessionPayload } from '../../types'

/** The most recaps told under one branch: the latest ones, since the last turns say where the work stands. */
const MAX_RECAPS_PER_BRANCH = 3

export interface TurnRecaps {
  /** Each branch's lines, oldest first */
  byBranch: Map<string | null, string[]>
  /** The agent sessions whose newest recap was told, so the closing line needn't repeat it */
  toldSessionIds: Set<number>
}

interface TimedLine {
  capturedAt: string
  line: string
  agentSessionId: number
  /** Whether it is the newest recap of its agent session, the one the closing line would tell */
  isNewest: boolean
}

/** The index of the session's latest event at or before the time (events are in time order), or -1. */
function anchorOf(events: EventPayload[], agentSessionId: number, capturedAt: string): number {
  for (let index = events.length - 1; index >= 0; index--) {
    const event = events[index]
    if (event.agentSessionId === agentSessionId && event.capturedAt <= capturedAt) return index
  }
  return -1
}

/**
 * The recaps of the session's agent sessions, told under their branches, up to three each. Reads every event, not only
 * the ones the story tells: the event a recap follows may be a read the story leaves out. A recap with nothing left to
 * tell once its markdown is gone, or with no event of its session before it, is left out; a session counts as told only
 * when its newest recap is among those kept, so the closing line still tells it otherwise.
 */
export function turnRecapsOf(session: SessionPayload): TurnRecaps {
  const branchOf = branchKeysOf(branchOrderOf(session), session.events)
  const timed = new Map<string | null, TimedLine[]>()
  for (const agentSession of session.agentSessions ?? []) {
    const agent = agentNameOf(agentSession.source) ?? agentSession.source
    const recaps = agentSession.recaps ?? []
    for (const [index, recap] of recaps.entries()) {
      const anchor = anchorOf(session.events, agentSession.id, recap.capturedAt)
      const told = describeRecap(recap.text)
      if (anchor === -1 || told === '') continue
      const branch = branchOf[anchor]
      const line = {
        capturedAt: recap.capturedAt,
        line: `${agent}: ${told}`,
        agentSessionId: agentSession.id,
        isNewest: index === recaps.length - 1,
      }
      timed.set(branch, [...(timed.get(branch) ?? []), line])
    }
  }
  const byBranch = new Map<string | null, string[]>()
  const toldSessionIds = new Set<number>()
  for (const [branch, lines] of timed) {
    const oldestFirst = [...lines].sort((first, second) => first.capturedAt.localeCompare(second.capturedAt))
    const kept = oldestFirst.slice(-MAX_RECAPS_PER_BRANCH)
    byBranch.set(
      branch,
      kept.map(({ line }) => line)
    )
    for (const { agentSessionId, isNewest } of kept) if (isNewest) toldSessionIds.add(agentSessionId)
  }
  return { byBranch, toldSessionIds }
}
