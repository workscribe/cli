// Which branch each event of a session is told under. Pure: one rule, shared by what groups a session's events by branch
// and by what places a turn's recap, so the two can't disagree.
import type { EventPayload, SessionPayload } from '../../types'

/** The session's branches in the order first seen; `[null]` for a session that was on none. */
export function branchOrderOf(session: Pick<SessionPayload, 'branches'>): (string | null)[] {
  return session.branches.length > 0 ? session.branches : [null]
}

/**
 * The branch each event is told under, in the events' order: its own when it is one of the session's, else the branch
 * before it (an event outside a repo, or on a detached HEAD, stays with the branch it followed).
 */
export function branchKeysOf(order: (string | null)[], events: EventPayload[]): (string | null)[] {
  let current = order[0]
  return events.map((event) => {
    if (event.branch !== null && order.includes(event.branch)) current = event.branch
    return current
  })
}
