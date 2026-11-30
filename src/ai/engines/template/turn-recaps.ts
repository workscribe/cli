// The recaps an agent made turn by turn, as lines under the part of the agent session that made them: "Claude Code: Added
// the token check". A recap goes with the stretch of work its turn was: the branch of the session's latest event at or
// before it. Pure.
import { agentNameOf } from './agents'
import { branchKeysOf, branchOrderOf } from './event-branches'
import { describeRecap } from './recap'
import type { EventPayload, SessionPayload } from '../../types'

/** The most recaps told per agent session on one branch: the latest ones, since the last turns say where the work stands. */
const MAX_RECAPS_PER_PART = 3

/** One recap, told: the agent session it came from (its owner key), when it was made, and the line. */
export interface RecapLine {
  ownerKey: string
  capturedAt: string
  line: string
}

/** The index of the session's latest event at or before the time (events are in time order), or -1. */
function anchorOf(events: EventPayload[], agentSessionId: number, capturedAt: string): number {
  for (let index = events.length - 1; index >= 0; index--) {
    const event = events[index]
    if (event.agentSessionId === agentSessionId && event.capturedAt <= capturedAt) return index
  }
  return -1
}

function lastEventOf(events: EventPayload[], agentSessionId: number): number {
  for (let index = events.length - 1; index >= 0; index--) {
    if (events[index].agentSessionId === agentSessionId) return index
  }
  return -1
}

/**
 * The recaps of the session's agent sessions, told, under the branch each belongs to. Reads every event, not only the
 * ones the story tells: the event a recap follows may be a read the story leaves out. A recap with nothing left to tell
 * once its markdown is gone, or with no event of its session before it, is left out. A session with no per-turn recap
 * told (kept before each turn was) tells its one latest recap, on the branch of its last event.
 */
export function turnRecapsOf(session: SessionPayload): Map<string | null, RecapLine[]> {
  const branchOf = branchKeysOf(branchOrderOf(session), session.events)
  const byBranch = new Map<string | null, RecapLine[]>()
  const addRecapToBranch = (branch: string | null, recap: RecapLine): void => {
    const recaps = byBranch.get(branch) ?? []
    recaps.push(recap)
    byBranch.set(branch, recaps)
  }
  for (const agentSession of session.agentSessions ?? []) {
    const agent = agentNameOf(agentSession.source) ?? agentSession.source
    const ownerKey = `agent:${agentSession.id}`
    let hasTold = false
    for (const recap of agentSession.recaps ?? []) {
      const anchor = anchorOf(session.events, agentSession.id, recap.capturedAt)
      const told = describeRecap(recap.text)
      if (anchor === -1 || told === '') continue
      addRecapToBranch(branchOf[anchor], { ownerKey, capturedAt: recap.capturedAt, line: `${agent}: ${told}` })
      hasTold = true
    }
    const last = lastEventOf(session.events, agentSession.id)
    const latest = agentSession.recap === null ? '' : describeRecap(agentSession.recap)
    if (!hasTold && last !== -1 && latest !== '') {
      addRecapToBranch(branchOf[last], { ownerKey, capturedAt: agentSession.lastSeenAt, line: `${agent}: ${latest}` })
    }
  }
  return byBranch
}

/** The latest recaps of each agent session among these lines, as its lines by owner key, oldest first. */
export function latestRecapsByOwner(recaps: RecapLine[]): Map<string, string[]> {
  const byOwner = new Map<string, RecapLine[]>()
  for (const recap of recaps) {
    const known = byOwner.get(recap.ownerKey) ?? []
    known.push(recap)
    byOwner.set(recap.ownerKey, known)
  }
  return new Map(
    [...byOwner].map(([ownerKey, lines]) => {
      const oldestFirst = [...lines].sort((first, second) => first.capturedAt.localeCompare(second.capturedAt))
      return [ownerKey, oldestFirst.slice(-MAX_RECAPS_PER_PART).map(({ line }) => line)]
    })
  )
}
