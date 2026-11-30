import { scopeOf, type DirectoryScope, type ProjectPaths } from '../summary/directory-scope'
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
