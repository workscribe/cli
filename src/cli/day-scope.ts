// Which part of the day `summary` shows (WOR-198): a project asked for by name, the whole day, or the work of the directory
// you are in. Reads the project list, so it isn't pure; the rules it applies are `src/summary/directory-scope.ts`.
import path from 'path'
import { findDirectoryScope, findProjectsByName, listProjects, loadProjectPaths } from '../db/directory-scope'
import { getProjectNames } from '../db/context-lookup'
import type { MigrationDatabase } from '../db/migration-types'
import type { SummaryScope } from '../config/summary-scope'
import type { DirectoryScope, ProjectPaths } from '../summary/directory-scope'

/** `summary.scope` as the config holds it: `all`, else `cwd` (also for a value no one should have stored). */
export function summaryScopeSetting(config: { summary?: { scope?: SummaryScope } }): SummaryScope {
  return config.summary?.scope === 'all' ? 'all' : 'cwd'
}

export interface ScopeRequest {
  /** `--all` */
  all?: boolean
  /** `--project <name>` */
  project?: string
  /** `summary.scope` */
  setting: SummaryScope
  /** The directory the command runs in, as the shell reaches it */
  directory: string
  home: string
}

/** A scope that was chosen: what it is, the projects' paths to apply it with, and what it is called. */
export interface ChosenScope {
  ok: true
  scope: DirectoryScope
  projects: ProjectPaths[]
  /** Empty for the whole day */
  label: string
}

export type ScopeChoice = ChosenScope | { ok: false; message: string }

/** "workscribe/cli, acme/api": the projects to name when `--project` can't say which. */
function namesOfAll(db: MigrationDatabase): string {
  return listProjects(db)
    .map((project) => project.name)
    .join(', ')
}

function chooseProject(db: MigrationDatabase, name: string): ScopeChoice {
  const found = findProjectsByName(db, name)
  if (found.length === 0) return { ok: false, message: `No project named "${name}". Known projects: ${namesOfAll(db)}` }
  if (found.length > 1) {
    const candidates = found.map((project) => project.name)
    if (new Set(candidates).size === 1) {
      return {
        ok: false,
        message: `Several projects are named "${candidates[0]}": a full name can't tell them apart (ids ${found.map((project) => project.id).join(', ')})`,
      }
    }
    return { ok: false, message: `"${name}" could be ${candidates.join(', ')}. Give the full name with --project.` }
  }
  const [project] = found
  return {
    ok: true,
    scope: { kind: 'project', projectId: project.id, directory: '' },
    projects: loadProjectPaths(db),
    label: project.name,
  }
}

/** What the scope is called in "Time worked in …" and the empty-scope message. */
function labelOf(db: MigrationDatabase, scope: DirectoryScope): string {
  if (scope.kind === 'all') return ''
  // The root has no folder name: the path says it
  if (scope.kind === 'directory') return path.basename(scope.directory) || scope.directory
  return getProjectNames(db, [scope.projectId]).get(scope.projectId) ?? path.basename(scope.directory)
}

/**
 * The scope of this run: `--project` first, then `--all`, then `summary.scope`; with `cwd`, the directory you are in
 * (`~`, and a folder nothing is stored for, are the whole day).
 */
export function chooseDayScope(db: MigrationDatabase, request: ScopeRequest): ScopeChoice {
  if (request.all && request.project !== undefined) {
    return { ok: false, message: "--all and --project can't be used together: --all shows the whole day" }
  }
  if (request.project !== undefined) return chooseProject(db, request.project)
  if (request.all || request.setting === 'all') {
    return { ok: true, scope: { kind: 'all', reason: 'requested' }, projects: [], label: '' }
  }
  const { scope, projects } = findDirectoryScope(db, request.directory, { home: request.home })
  return { ok: true, scope, projects, label: labelOf(db, scope) }
}
