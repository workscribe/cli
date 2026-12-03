import type { MigrationDatabase } from './migration-types'
import type { EventRow } from './types'

// What `history` reads. `node:sqlite`-free, so tests run it on an in-memory database.

/**
 * The events of the project with this identity since the bound, oldest first (`idx_events_project_time` and
 * `idx_events_attributed_project_time`): its own and those an agent's command or file was attributed to. A project spans
 * every checkout and worktree of the repo; events not linked to a project yet are not in it.
 */
export function getProjectEventsSince(db: MigrationDatabase, identity: string, sinceIso: string): EventRow[] {
  return db
    .prepare(
      `SELECT events.* FROM events
       WHERE events.id IN (
         SELECT id FROM events WHERE project_id = (SELECT id FROM project WHERE identity = $identity) AND captured_at >= $since
         UNION
         SELECT id FROM events WHERE attributed_project_id = (SELECT id FROM project WHERE identity = $identity) AND captured_at >= $since
       )
       ORDER BY events.captured_at, events.id`
    )
    .all({ identity, since: sinceIso }) as unknown as EventRow[]
}
