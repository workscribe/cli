// Who did a stretch of work, and how a summary names them: a coding agent's session by its name and the start of its own
// session id ("Claude Code (7e40d9)"), the developer as "You". Pure.
import { createHash } from 'node:crypto'
import { agentNameOf, isAgentEvent } from './agents'
import type { StoryCommit } from '../../../summary/story-commits'
import type { AgentSessionPayload, EventPayload } from '../../types'

/** The key of the developer's own work: terminal commands and saves in the editor. */
export const YOU_KEY = 'you'
export const YOU_LABEL = 'You'

/** How many characters of an agent's session id a label shows, more when two sessions share them. */
const SESSION_ID_CHARS = 6
const TIME_HASH_CHARS = 6

type Doer = Pick<EventPayload, 'source' | 'agentSessionId'>

/** Anyone who did something in a story, even when no event of theirs is told: an agent that only made a commit. */
export interface LabelledDoer extends Doer {
  /** When it did it; `capturedAt` of an event, `committedAt` of a commit */
  at: string
}

/**
 * Who did it: the agent session behind an agent's event, the agent itself when it sends no session id, or the developer.
 * A commit's doer is worked out the same way, from its own capture.
 */
export function ownerKeyOf({ source, agentSessionId }: { source?: string; agentSessionId?: number | null }): string {
  const doer: Doer = { source, agentSessionId: agentSessionId ?? undefined }
  if (!isAgentEvent(doer)) return YOU_KEY
  return doer.agentSessionId === undefined ? `agent:${source}` : `agent:${doer.agentSessionId}`
}

interface AgentPart {
  key: string
  agent: string
  agentSessionId: number | undefined
  firstEventAt: string
}

function agentPartsOf(doers: LabelledDoer[]): AgentPart[] {
  const parts = new Map<string, AgentPart>()
  for (const doer of doers) {
    const key = ownerKeyOf(doer)
    if (key === YOU_KEY) continue
    const known = parts.get(key)
    parts.set(key, {
      key,
      agent: agentNameOf(doer.source) ?? String(doer.source),
      agentSessionId: doer.agentSessionId,
      firstEventAt: known === undefined || doer.at < known.firstEventAt ? doer.at : known.firstEventAt,
    })
  }
  return [...parts.values()]
}

/** The shortest start of each id, at least `SESSION_ID_CHARS` long, that no other id in the list starts with too. */
function distinctPrefixes(ids: string[]): Map<string, string> {
  return new Map(
    ids.map((id) => {
      let length = Math.min(SESSION_ID_CHARS, id.length)
      while (length < id.length && ids.some((other) => other !== id && other.startsWith(id.slice(0, length)))) length++
      return [id, id.slice(0, length)]
    })
  )
}

function timeHashOf(firstEventAt: string): string {
  return createHash('sha1').update(firstEventAt).digest('hex').slice(0, TIME_HASH_CHARS)
}

/**
 * The label of each part of a story, by owner key: "Claude Code (7e40d9)", "You". An agent with no session id (or one
 * the payload doesn't know) is named with a short hash of its first event's time, so its label stays the same.
 */
export function partLabelsOf(
  events: EventPayload[],
  agentSessions: AgentSessionPayload[],
  commits: Pick<StoryCommit, 'source' | 'agentSessionId' | 'committedAt'>[] = []
): Map<string, string> {
  const labels = new Map<string, string>([[YOU_KEY, YOU_LABEL]])
  const doers: LabelledDoer[] = [
    ...events.map((event) => ({ ...event, at: event.capturedAt })),
    ...commits.map((commit) => ({ ...commit, at: commit.committedAt ?? '' })),
    ...agentSessions.map((agentSession) => ({
      source: agentSession.source,
      agentSessionId: agentSession.id,
      at: agentSession.lastSeenAt,
    })),
  ]
  const parts = agentPartsOf(doers)
  const sessionIds = new Map(agentSessions.map((agentSession) => [agentSession.id, agentSession.sessionId]))
  const idOf = (part: AgentPart): string | undefined =>
    part.agentSessionId === undefined ? undefined : sessionIds.get(part.agentSessionId)
  const prefixes = distinctPrefixes([...new Set(parts.flatMap((part) => idOf(part) ?? []))])
  for (const part of parts) {
    const id = idOf(part)
    labels.set(part.key, `${part.agent} (${id === undefined ? timeHashOf(part.firstEventAt) : prefixes.get(id)})`)
  }
  return labels
}
