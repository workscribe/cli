import path from 'path'
import type { MigrationDatabase } from '../migration-types'
import type { BatchResult, DataJob, JobVerification } from './types'
import type { EventRow } from '../types'
import { loadProjectPaths } from '../directory-scope'
import { linkEventTickets } from '../tickets'
import { countOf, getMetaValue } from './store'
import { TICKET_PATTERN_KEY } from './ticket-refs'
import { directoriesOfCommand } from '../../normalize/command-directories'
import { dialectOfMetadata } from '../../capture/shell-dialect'
import { attributableProject, projectHolding, type ProjectPaths } from '../../summary/directory-scope'
import { ticketKeysOf, ticketPatternOf } from '../../capture/tickets'

// Attributes the work a coding agent ran from a folder above several repos to the repo it touched (WOR-201), for the events
// captured before capture did it itself. An agent's hook reports the folder the session started in for every command, so
// `cd <repo> && npm test` was stored with no project. The project comes from the file an edit changed, or from the command's
// own `cd` and `git -C`; the answer goes in `attributed_project_id`, and `project_id`, `repo_name`, `branch` and `cwd` stay
// as captured. Database only: paths are matched as stored, with no symlink resolution and no call to git.
//
// Capture attributes new events itself, and from git, which does better than this: the job only fills an event with no
// attribution yet, and its first version clears nothing. A later version that changes the rules has to clear its own
// attributions in `prepare` (and the ticket links it made), knowing it cannot tell them from capture's.

export const PARENT_DIRECTORY_PROJECTS_JOB_NAME = 'parent-directory-projects'

type EventToAttribute = Pick<
  EventRow,
  'id' | 'command' | 'file_path' | 'category' | 'metadata' | 'exit_code' | 'captured_at'
>

/** The agent's events that have no project of their own: what the job looks at, and what its verification counts. */
const AGENT_EVENTS_WITH_NO_PROJECT = 'agent_session_id IS NOT NULL AND project_id IS NULL'
/** Those still without an attribution: what a batch fills, leaving what capture attributed as it was. */
const EVENTS_TO_ATTRIBUTE = `${AGENT_EVENTS_WITH_NO_PROJECT} AND attributed_project_id IS NULL`

export interface ParentDirectoryProjectsOptions {
  /** What `~` stands for in a command */
  homeDir: string
}

/** The project an event belongs to by what it did: the file an edit changed, else the folders its command ran in. */
function projectOfWork(event: EventToAttribute, projects: ProjectPaths[], homeDir: string): number | null {
  const holder = (directory: string) => projectHolding(directory, projects, homeDir)
  if (event.file_path !== null) return path.isAbsolute(event.file_path) ? holder(event.file_path) : null
  const directories = directoriesOfCommand({
    command: event.command,
    home: homeDir,
    dialect: dialectOfMetadata(event.metadata),
  })
  return directories === null ? null : attributableProject(directories, holder)
}

/** Records an event's project, and the tickets its commit message names. */
function attribute(db: MigrationDatabase, event: EventToAttribute, projectId: number, pattern: RegExp): void {
  db.prepare('UPDATE events SET attributed_project_id = ? WHERE id = ?').run(projectId, event.id)
  linkEventTickets(db, {
    eventId: event.id,
    branchId: null,
    keys: ticketKeysOf({ linkedBranch: null, event: { ...event, branch: null } }, pattern),
  })
}

/** What one batch reads: where it starts, how many events it takes, and what `~` stands for. */
interface BatchRequest {
  afterId: number
  limit: number
  homeDir: string
}

function runBatch(db: MigrationDatabase, { afterId, limit, homeDir }: BatchRequest): BatchResult {
  const events = db
    .prepare(
      `SELECT id, command, file_path, category, metadata, exit_code, captured_at FROM events
       WHERE id > ? AND ${EVENTS_TO_ATTRIBUTE} ORDER BY id LIMIT ?`
    )
    .all(afterId, limit) as unknown as EventToAttribute[]
  if (events.length === 0) return { lastId: null, issues: [] }

  const projects = loadProjectPaths(db)
  const pattern = ticketPatternOf(getMetaValue(db, TICKET_PATTERN_KEY) ?? undefined)
  for (const event of events) {
    const projectId = projectOfWork(event, projects, homeDir)
    if (projectId !== null) attribute(db, event, projectId, pattern)
  }
  return { lastId: events[events.length - 1].id, issues: [] }
}

/** An event left with the parent is not a failure, so the check passes: the counts are for `status` and `upgrade`. */
function verify(db: MigrationDatabase): JobVerification {
  const checked = countOf(db, `SELECT COUNT(*) AS count FROM events WHERE ${AGENT_EVENTS_WITH_NO_PROJECT}`)
  const resolved = countOf(db, 'SELECT COUNT(*) AS count FROM events WHERE attributed_project_id IS NOT NULL')
  return {
    checked,
    resolved,
    unresolved: checked - resolved,
    hasPassed: true,
    notes: [`${resolved} of ${checked} agent events with no project attributed to the repo they worked in`],
  }
}

export function createParentDirectoryProjectsJob({ homeDir }: ParentDirectoryProjectsOptions): DataJob {
  return {
    name: PARENT_DIRECTORY_PROJECTS_JOB_NAME,
    version: 1,
    description: 'Attribute work an agent ran from a parent folder to the repo it touched',
    // Nothing to clear: the first version fills what is empty, and what capture attributed is better than this finds
    prepare: () => undefined,
    runBatch: (db, afterId, limit) => runBatch(db, { afterId, limit, homeDir }),
    verify,
  }
}
