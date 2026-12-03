import type { MigrationDatabase } from './migration-types'

// `agent_sessions` (migration 012): the agent conversations hook events came from. `node:sqlite`-free, so tests run
// it on an in-memory database.

/** Which conversation an agent event came from: the agent, and the id it gives the conversation. */
export interface AgentSessionRef {
  source: string
  sessionId: string
}

// Hooks run async and stamp their own time, so a tool event Claude Code fired just before SessionEnd can still be
// stamped after it. Only an event this long after the end means the conversation was resumed — which takes a person
// relaunching it and prompting again.
const RESUMED_AFTER_SECONDS = 10
const SECONDS_PER_DAY = 86_400
// Fixed SQL, shared by both columns; the gap is bound as `$resumed_after_days`
const IS_RESUMED = 'julianday(excluded.last_seen_at) - julianday(ended_at) > $resumed_after_days'

/**
 * The session's id, creating it on first sight with the event's folder and time. After that only `last_seen_at`
 * moves, and only forward. An event well after the session ended means it was resumed, so it's no longer ended.
 */
export function upsertAgentSession(
  db: MigrationDatabase,
  session: AgentSessionRef & { cwd: string; capturedAt: string }
): number {
  const row = db
    .prepare(
      `INSERT INTO agent_sessions (source, session_id, cwd, started_at, last_seen_at)
       VALUES ($source, $session_id, $cwd, $captured_at, $captured_at)
       ON CONFLICT (source, session_id) DO UPDATE SET
         last_seen_at = MAX(last_seen_at, excluded.last_seen_at),
         ended_at = CASE WHEN ${IS_RESUMED} THEN NULL ELSE ended_at END,
         end_reason = CASE WHEN ${IS_RESUMED} THEN NULL ELSE end_reason END
       RETURNING id`
    )
    .get({
      source: session.source,
      session_id: session.sessionId,
      cwd: session.cwd,
      captured_at: session.capturedAt,
      resumed_after_days: RESUMED_AFTER_SECONDS / SECONDS_PER_DAY,
    }) as { id: number }
  return row.id
}

/**
 * Records that a session ended, and why. Only a session already seen through an event: a conversation that captured
 * nothing gets no row, so `undo` and `clear` never leave one behind.
 */
export function recordAgentSessionEnd(
  db: MigrationDatabase,
  session: AgentSessionRef & { endedAt: string; reason: string | null }
): void {
  db.prepare(
    `UPDATE agent_sessions SET ended_at = $ended_at, end_reason = $end_reason
     WHERE source = $source AND session_id = $session_id`
  ).run({
    source: session.source,
    session_id: session.sessionId,
    ended_at: session.endedAt,
    end_reason: session.reason,
  })
}

/** Which of the agent's own messages a session keeps: its latest recap, or its latest compaction summary. */
export type AgentMessageKind = 'recap' | 'compactSummary'

const MESSAGE_UPDATES: Record<AgentMessageKind, string> = {
  recap: 'UPDATE agent_sessions SET recap = $text WHERE source = $source AND session_id = $session_id',
  compactSummary:
    'UPDATE agent_sessions SET compact_summary = $text WHERE source = $source AND session_id = $session_id',
}

/** The most recaps kept of one session: a long conversation's early turns are the first to go. */
export const MAX_RECAPS_PER_SESSION = 50

/**
 * Adds the recap to the session's list, unless it equals the newest one, and keeps the newest `MAX_RECAPS_PER_SESSION`.
 * Only a recap with an event of its session at or before it on its own local day is kept: it is told with that event's
 * stretch of work, so without one it could never be shown.
 */
function keepRecap(db: MigrationDatabase, sessionId: number, text: string, capturedAt: string): void {
  db.prepare(
    `INSERT INTO agent_recaps (agent_session_id, captured_at, text)
     SELECT $id, $capturedAt, $text
     WHERE EXISTS (
         SELECT 1 FROM events event
         WHERE event.agent_session_id = $id AND event.captured_at <= $capturedAt
           AND date(event.captured_at, 'localtime') = date($capturedAt, 'localtime'))
       AND COALESCE(
         (SELECT recap.text FROM agent_recaps recap WHERE recap.agent_session_id = $id
          ORDER BY recap.captured_at DESC, recap.id DESC LIMIT 1),
         '') <> $text`
  ).run({ id: sessionId, capturedAt, text })
  db.prepare(
    `DELETE FROM agent_recaps
     WHERE agent_session_id = $id AND id NOT IN (
       SELECT id FROM agent_recaps WHERE agent_session_id = $id ORDER BY captured_at DESC, id DESC LIMIT $keep)`
  ).run({ id: sessionId, keep: MAX_RECAPS_PER_SESSION })
}

/**
 * Stores the session's latest message of this kind, replacing the earlier one; a recap is also added to the session's
 * list of recaps (`capturedAt`, the time of the call by default). Only a session already seen.
 */
export function recordAgentMessage(
  db: MigrationDatabase,
  message: AgentSessionRef & { kind: AgentMessageKind; text: string; capturedAt?: string }
): void {
  db.prepare(MESSAGE_UPDATES[message.kind]).run({
    source: message.source,
    session_id: message.sessionId,
    text: message.text,
  })
  if (message.kind !== 'recap') return
  const session = db
    .prepare('SELECT id FROM agent_sessions WHERE source = ? AND session_id = ?')
    .get(message.source, message.sessionId) as { id: number } | undefined
  if (session) keepRecap(db, session.id, message.text, message.capturedAt ?? new Date().toISOString())
}

/**
 * Deletes every recap no event of its session anchors any more: with none of the session's events before it on its own
 * local day, it could never be told (the rule `getAgentSessionsOfEvents` and `recordAgentMessage` use). Run after events
 * are deleted — by `undo`, `clear` and the removal of old data — for the sessions whose events were deleted (at most 50
 * recaps each, the events found by the session's index).
 */
export function pruneOrphanRecaps(db: MigrationDatabase, agentSessionIds: number[]): void {
  if (agentSessionIds.length === 0) return
  db.prepare(
    `DELETE FROM agent_recaps
     WHERE agent_session_id IN (SELECT value FROM json_each($ids))
       AND NOT EXISTS (
         SELECT 1 FROM events event
         WHERE event.agent_session_id = agent_recaps.agent_session_id AND event.captured_at <= agent_recaps.captured_at
           AND date(event.captured_at, 'localtime') = date(agent_recaps.captured_at, 'localtime'))`
  ).run({ ids: JSON.stringify(agentSessionIds) })
}

/**
 * Forgets every stored recap (the latest of each session, and each turn's) and compaction summary, and the
 * description kept of each command (`intent`, in its event's metadata) — when the agent's words are no longer kept. Metadata that isn't JSON is left as it is.
 */
export function clearAgentMessages(db: MigrationDatabase): void {
  db.prepare('UPDATE agent_sessions SET recap = NULL, compact_summary = NULL').run()
  db.prepare('DELETE FROM agent_recaps').run()
  db.prepare(
    `UPDATE events SET metadata = json_remove(metadata, '$.intent')
     WHERE json_valid(metadata) AND json_extract(metadata, '$.intent') IS NOT NULL`
  ).run()
}

/** One turn's recap of an agent session, and when it was made. */
export interface AgentRecap {
  capturedAt: string
  text: string
}

/** An agent session as read for a thread. `sessions --json` is built from it field by field, and never says where it started. */
export interface AgentSessionInfo {
  id: number
  source: string
  sessionId: string
  startedAt: string
  lastSeenAt: string
  endedAt: string | null
  /** The folder of the session's first captured event: where an agent's hook said it was (null for a session stored without one). Never in a contract. */
  cwd: string | null
  /** The agent's latest recap; stored only with `capture.agentMessages`. Never in a contract unless asked for. */
  recap: string | null
  /** The recaps of the turns whose work these events were, oldest first — see `recapsOfEvents` */
  recaps: AgentRecap[]
}

type SessionRow = Omit<AgentSessionInfo, 'recaps'>

/**
 * The recaps that belong to these events, by session. A recap belongs to the stretch of work holding the session's
 * latest event at or before it, on the recap's own local day: so several stretches of one session (two projects in one
 * block, or two days) each get their own turns' recaps and no recap is told twice, and one with no such event is
 * never told.
 */
function recapsOfEvents(db: MigrationDatabase, eventIds: number[]): Map<number, AgentRecap[]> {
  const rows = db
    .prepare(
      `SELECT recap.agent_session_id AS agentSessionId, recap.captured_at AS capturedAt, recap.text AS text
       FROM agent_recaps recap
       WHERE recap.agent_session_id IN (
           SELECT agent_session_id FROM events WHERE id IN (SELECT value FROM json_each($ids)))
         AND (SELECT event.id FROM events event
              WHERE event.agent_session_id = recap.agent_session_id AND event.captured_at <= recap.captured_at
                AND date(event.captured_at, 'localtime') = date(recap.captured_at, 'localtime')
              ORDER BY event.captured_at DESC, event.id DESC LIMIT 1) IN (SELECT value FROM json_each($ids))
       ORDER BY recap.captured_at, recap.id`
    )
    .all({ ids: JSON.stringify(eventIds) }) as unknown as (AgentRecap & { agentSessionId: number })[]
  const bySession = new Map<number, AgentRecap[]>()
  for (const { agentSessionId, capturedAt, text } of rows) {
    bySession.set(agentSessionId, [...(bySession.get(agentSessionId) ?? []), { capturedAt, text }])
  }
  return bySession
}

/** The distinct agent sessions these events came from, oldest first, each with the recaps of these events' work. */
export function getAgentSessionsOfEvents(db: MigrationDatabase, eventIds: number[]): AgentSessionInfo[] {
  const sessions = db
    .prepare(
      `SELECT id, source, session_id AS sessionId, started_at AS startedAt, last_seen_at AS lastSeenAt,
              ended_at AS endedAt, cwd, recap FROM agent_sessions
       WHERE id IN (SELECT agent_session_id FROM events WHERE id IN (SELECT value FROM json_each(?)))
       ORDER BY started_at, id`
    )
    .all(JSON.stringify(eventIds)) as unknown as SessionRow[]
  if (sessions.length === 0) return []
  const recaps = recapsOfEvents(db, eventIds)
  return sessions.map((session) => ({ ...session, recaps: recaps.get(session.id) ?? [] }))
}

/** The agent sessions these events belong to — read before deleting them. */
export function agentSessionIdsOfEvents(db: MigrationDatabase, eventIds: number[]): number[] {
  const rows = db
    .prepare(
      `SELECT DISTINCT agent_session_id AS id FROM events
       WHERE id IN (SELECT value FROM json_each(?)) AND agent_session_id IS NOT NULL`
    )
    .all(JSON.stringify(eventIds)) as { id: number }[]
  return rows.map((row) => row.id)
}

/** The agent sessions of a local day's events — read before `clear` deletes them. */
export function agentSessionIdsOfDate(db: MigrationDatabase, date: string): number[] {
  const rows = db
    .prepare(
      `SELECT DISTINCT agent_session_id AS id FROM events
       WHERE date(captured_at, 'localtime') = ? AND agent_session_id IS NOT NULL`
    )
    .all(date) as { id: number }[]
  return rows.map((row) => row.id)
}

/**
 * Deletes those of these sessions no event belongs to any more — after their events were deleted, so `undo` and
 * `clear` leave no conversation id behind. Only these: a session recorded with no event yet is never touched.
 */
export function deleteEmptyAgentSessions(db: MigrationDatabase, sessionIds: number[]): void {
  if (sessionIds.length === 0) return
  db.prepare(
    `DELETE FROM agent_sessions
     WHERE id IN (SELECT value FROM json_each(?))
       AND NOT EXISTS (SELECT 1 FROM events WHERE events.agent_session_id = agent_sessions.id)`
  ).run(JSON.stringify(sessionIds))
}
