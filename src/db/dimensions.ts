import { parseMetadata } from '../summary/event-metadata'
import type { MigrationDatabase } from './migration-types'
import type { ProjectKind } from '../capture/project-identity'

// The project, branch and file rows events link to (migration 008). Insert-or-ignore throughout, so capture and the
// backfill job can both write them, in any order, any number of times. `node:sqlite`-free, so tests run it in memory.

/**
 * What an event did to a file (`event_file.action`, free text). A save is an edit of a file that is there; `create`, `delete`
 * and `rename` (WOR-175) say what happened to the file itself, and an action nobody can tell stays a save.
 */
export type FileAction = 'save' | 'create' | 'delete' | 'rename'

export const FILE_SAVE_ACTION = 'save' as const satisfies FileAction
export const FILE_CREATE_ACTION = 'create' as const satisfies FileAction
export const FILE_DELETE_ACTION = 'delete' as const satisfies FileAction
export const FILE_RENAME_ACTION = 'rename' as const satisfies FileAction

/** The category of an edit, which is also what an agent's new file is. */
const CODE_EDIT_CATEGORY = 'code_edit'

/** The categories of the events that delete or rename a file: events of their own, so no summary tells them as an edit. */
export const FILE_DELETE_CATEGORY = 'file_delete'
export const FILE_RENAME_CATEGORY = 'file_rename'

/**
 * The action of the file an event links to, from the event alone: a delete or rename by its category, a create by the
 * `action` its metadata names, anything else a save. What a rebuild of the links uses, so it never turns one into a save.
 */
export function fileActionOfEvent({ category, metadata }: { category: string; metadata: string | null }): FileAction {
  if (category === FILE_DELETE_CATEGORY) return FILE_DELETE_ACTION
  if (category === FILE_RENAME_CATEGORY) return FILE_RENAME_ACTION
  const isCreate = category === CODE_EDIT_CATEGORY && parseMetadata(metadata).action === FILE_CREATE_ACTION
  return isCreate ? FILE_CREATE_ACTION : FILE_SAVE_ACTION
}

export interface ProjectRecord {
  identity: string
  kind: ProjectKind
  /** The name the event was stored under: kept as an alias, and as the project's latest name */
  name: string | null
  /** The checkout or worktree root the event came from, when git said */
  root: string | null
}

/** What an event links to. Resolved before the event is written; every part may be missing. */
export interface EventDimensions {
  project: ProjectRecord | null
  /** The event's branch, when it's a branch of `project` */
  branch: string | null
  /** The files the event was about, relative to the project's root: one for an edit, several for a command */
  files: FileLink[]
}

/** A file an event links to, and what the event did to it. */
export interface FileLink {
  relativePath: string
  action: FileAction
}

/** The project's id, creating it if needed, and records the name and root it was seen under. */
export function upsertProject(db: MigrationDatabase, project: ProjectRecord): number {
  const row = db
    .prepare(
      `INSERT INTO project (identity, kind, name) VALUES ($identity, $kind, $name)
       ON CONFLICT (identity) DO UPDATE SET name = COALESCE(excluded.name, project.name)
       RETURNING id`
    )
    .get({ identity: project.identity, kind: project.kind, name: project.name }) as { id: number }
  if (project.name !== null) {
    db.prepare('INSERT OR IGNORE INTO project_alias (project_id, name) VALUES (?, ?)').run(row.id, project.name)
  }
  if (project.root !== null) {
    db.prepare('INSERT OR IGNORE INTO project_path (project_id, path) VALUES (?, ?)').run(row.id, project.root)
  }
  return row.id
}

export function upsertBranch(db: MigrationDatabase, projectId: number, name: string): number {
  db.prepare('INSERT OR IGNORE INTO branch (project_id, name) VALUES (?, ?)').run(projectId, name)
  const row = db.prepare('SELECT id FROM branch WHERE project_id = ? AND name = ?').get(projectId, name) as {
    id: number
  }
  return row.id
}

export function upsertFile(db: MigrationDatabase, projectId: number, relativePath: string): number {
  db.prepare('INSERT OR IGNORE INTO file (project_id, relative_path) VALUES (?, ?)').run(projectId, relativePath)
  const row = db
    .prepare('SELECT id FROM file WHERE project_id = ? AND relative_path = ?')
    .get(projectId, relativePath) as { id: number }
  return row.id
}

export function linkEventFile(
  db: MigrationDatabase,
  link: { eventId: number; fileId: number; action: FileAction }
): void {
  db.prepare('INSERT OR IGNORE INTO event_file (event_id, file_id, action) VALUES (?, ?, ?)').run(
    link.eventId,
    link.fileId,
    link.action
  )
}

/** The ids an event was linked to. */
export interface EventLinks {
  projectId: number
  branchId: number | null
}

/** Links a stored event to its project, branch and file. Without a project, nothing is linked (null). */
export function writeEventDimensions(
  db: MigrationDatabase,
  eventId: number,
  dimensions: EventDimensions
): EventLinks | null {
  if (dimensions.project === null) return null
  const projectId = upsertProject(db, dimensions.project)
  const branchId = dimensions.branch === null ? null : upsertBranch(db, projectId, dimensions.branch)
  db.prepare('UPDATE events SET project_id = ?, branch_id = ? WHERE id = ?').run(projectId, branchId, eventId)
  for (const file of dimensions.files) {
    const fileId = upsertFile(db, projectId, file.relativePath)
    linkEventFile(db, { eventId, fileId, action: file.action })
  }
  return { projectId, branchId }
}
