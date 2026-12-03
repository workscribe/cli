import path from 'path'
import { scopeOf, type DirectoryScope, type ProjectPaths } from '../summary/directory-scope'
import { getProjectNames } from './context-lookup'
import type { MigrationDatabase } from './migration-types'

// The stored data the directory scope is decided from (WOR-197): every project's paths, and the folders events ran in.
// `node:sqlite`-free, so tests run it on an in-memory database.

interface ProjectPathRow {
  projectId: number
  path: string
}

/** Every project that has a path, with all of them: a moved repo and each worktree are further paths of one project. */
export function loadProjectPaths(db: MigrationDatabase): ProjectPaths[] {
  const rows = db
    .prepare('SELECT project_id AS projectId, path FROM project_path ORDER BY project_id, path')
    .all() as unknown as ProjectPathRow[]
  const byProject = new Map<number, string[]>()
  for (const { projectId, path } of rows) byProject.set(projectId, [...(byProject.get(projectId) ?? []), path])
  return [...byProject].map(([id, paths]) => ({ id, paths }))
}

/** The folders of these projects, by project: a moved repo and each worktree are further folders of one project. */
export function getProjectPaths(db: MigrationDatabase, projectIds: number[]): Map<number, string[]> {
  const rows = db
    .prepare(
      `SELECT project_id AS projectId, path FROM project_path
       WHERE project_id IN (SELECT value FROM json_each(?)) ORDER BY project_id, path`
    )
    .all(JSON.stringify(projectIds)) as unknown as ProjectPathRow[]
  const byProject = new Map<number, string[]>()
  for (const { projectId, path } of rows) byProject.set(projectId, [...(byProject.get(projectId) ?? []), path])
  return byProject
}

/**
 * Every folder an event was stored in, once. A scan, since no index leads with `cwd`: asked only for a directory no
 * project settles, and the distinct folders are few.
 */
function loadEventFolders(db: MigrationDatabase): string[] {
  const rows = db.prepare('SELECT DISTINCT cwd FROM events').all() as { cwd: string }[]
  return rows.map((row) => row.cwd)
}

/** The scope of a directory from what is stored, with the projects' paths a matcher needs to apply it. */
export function findDirectoryScope(
  db: MigrationDatabase,
  directory: string,
  { home }: { home: string }
): { scope: DirectoryScope; projects: ProjectPaths[] } {
  const projects = loadProjectPaths(db)
  return { scope: scopeOf({ directory, home, projects, eventFolders: () => loadEventFolders(db) }), projects }
}

/** A project as the user names it: its id and its full name (`workscribe/cli`). */
export interface NamedProject {
  id: number
  name: string
}

/** The other names a project answers to: the part of its name after the last `/`, its aliases, the folder name of each path. */
function otherNamesOf(project: NamedProject, aliases: string[], paths: string[]): string[] {
  const afterSlash = project.name.slice(project.name.lastIndexOf('/') + 1)
  return [afterSlash, ...aliases, ...paths.map((folder) => path.basename(folder))].map((name) => name.toLowerCase())
}

/** Every project, by id, with the name it is shown by. */
export function listProjects(db: MigrationDatabase): NamedProject[] {
  const ids = (db.prepare('SELECT id FROM project ORDER BY id').all() as { id: number }[]).map((row) => row.id)
  const names = getProjectNames(db, ids)
  return ids.map((id) => ({ id, name: names.get(id) ?? `project ${id}` }))
}

/**
 * The projects that answer to a name, whatever its case: for `--project`. A project whose full name is the query is the
 * answer, whatever else answers to it in part (`api` is the project `api`, not also `acme/api`); else every project
 * with that name in part. More than one means the name is ambiguous; none means a part of a name, which matches nothing.
 */
export function findProjectsByName(db: MigrationDatabase, query: string): NamedProject[] {
  const wanted = query.trim().toLowerCase()
  if (wanted === '') return []
  const aliases = db.prepare('SELECT project_id AS projectId, name FROM project_alias').all() as unknown as {
    projectId: number
    name: string
  }[]
  const paths = new Map(loadProjectPaths(db).map((project) => [project.id, project.paths]))
  const projects = listProjects(db)
  const named = projects.filter((project) => project.name.toLowerCase() === wanted)
  if (named.length > 0) return named
  return projects.filter((project) =>
    otherNamesOf(
      project,
      aliases.filter((alias) => alias.projectId === project.id).map((alias) => alias.name),
      paths.get(project.id) ?? []
    ).includes(wanted)
  )
}
