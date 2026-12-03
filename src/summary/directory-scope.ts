// Which projects and events belong to the directory you are in (WOR-197): the rules `summary`, `week` and `export` scope
// themselves by. Pure given its `canonical` function, which the callers give the file system's spelling of a path
// (`canonicalPath`) and the tests give whatever they need; nothing here reads the database or the disk.
import path from 'path'
import { isInsideFolder } from '../capture/merge-rules'
import { canonicalPath } from '../capture/excluded-paths'
import { memoize } from '../utils/memoize'
import { projectOfEvent, type ProjectLinked } from '../db/event-project'

/** A project and every folder it was captured in: one path per checkout or worktree, as git gave them. */
export interface ProjectPaths {
  id: number
  paths: string[]
}

/** What a document says of the scope: its kind, and the name of what it is when it isn't the whole day. */
export interface ScopeJson {
  kind: DirectoryScope['kind']
  name?: string
}

/** What a directory stands for. `all` is today's behaviour: the whole day. */
export type DirectoryScope =
  /**
   * `home`: the directory is `~`. `unknown`: no project and no event is stored in or under it (a new repo, a folder never worked
   * in). `requested`: the whole day was asked for (`--all`, or `summary.scope` set to `all`).
   */
  | { kind: 'all'; reason: 'home' | 'unknown' | 'requested' }
  /** Inside a project's path: that project, and the events with no project that ran inside its paths */
  | { kind: 'project'; projectId: number; directory: string }
  /** Above projects, or a folder with no project that has events: those projects, and the events with no project under it */
  | { kind: 'directory'; directory: string; projectIds: number[] }

type Canonical = (target: string) => string

export interface ScopeInput {
  /** The folder you are in, as the shell reports it */
  directory: string
  /** `~`: a summary from there is the whole day */
  home: string
  projects: ProjectPaths[]
  /** Every folder an event was stored in, asked only when no project settles the directory */
  eventFolders: () => string[]
}

const ROOT = '/'

/**
 * Whether a stored folder can be looked at: an empty or relative one (an agent or editor row with no workspace) would be
 * read against wherever the CLI happens to run, which says nothing of where the event was.
 */
const isFolder = (target: string): boolean => path.isAbsolute(target)

function canonicalPathsOf(project: ProjectPaths, canonical: Canonical): string[] {
  return project.paths.filter(isFolder).map(canonical)
}

/**
 * The deepest project path that holds the directory, with its project (the lower id on a tie, so the answer never
 * depends on the order of the list). A project at `~` or `/` holds nothing in particular: it would hold every folder with
 * no deeper project, and a summary from there is the whole day, not that project.
 */
function innermostHolding(directory: string, input: ScopeInput, canonical: Canonical) {
  const home = canonical(input.home)
  const holding = input.projects.flatMap((project) =>
    canonicalPathsOf(project, canonical)
      .filter((root) => root !== home && root !== ROOT && isInsideFolder(directory, root))
      .map((root) => ({ projectId: project.id, root }))
  )
  return holding.reduce<(typeof holding)[number] | null>((deepest, candidate) => {
    if (deepest === null) return candidate
    const isDeeper = candidate.root.length > deepest.root.length
    const isEarlier = candidate.root.length === deepest.root.length && candidate.projectId < deepest.projectId
    return isDeeper || isEarlier ? candidate : deepest
  }, null)
}

/** The ids of the projects with a path under the directory, once each, lowest first. */
function projectsUnder(directory: string, projects: ProjectPaths[], canonical: Canonical): number[] {
  const ids = projects
    .filter((project) => canonicalPathsOf(project, canonical).some((root) => isInsideFolder(root, directory)))
    .map((project) => project.id)
  return [...ids].sort((first, second) => first - second)
}

/**
 * Whether some event ran in the directory or under it. A folder spelled as the directory is spelled settles it without
 * a file system lookup; the others are canonicalised once each, so a symlinked spelling is still found.
 */
function hasEventsUnder(directory: string, folders: string[], canonical: Canonical): boolean {
  const stored = folders.filter(isFolder)
  return (
    stored.some((folder) => isInsideFolder(folder, directory)) ||
    stored.some((folder) => isInsideFolder(canonical(folder), directory))
  )
}

/**
 * The scope of a directory. A directory inside a project's path is that project (the deepest, when several hold it); one
 * above project paths is those projects; `~`, and a folder nothing is stored for, are the whole day. A folder with no
 * project but with events stored under it is a scope of its own, so a known folder with nothing today is not the whole day.
 */
export function scopeOf(input: ScopeInput, canonical: Canonical = memoize(canonicalPath)): DirectoryScope {
  if (!isFolder(input.directory)) return { kind: 'all', reason: 'unknown' }
  const directory = canonical(input.directory)
  if (directory === canonical(input.home)) return { kind: 'all', reason: 'home' }

  const holder = innermostHolding(directory, input, canonical)
  if (holder !== null) return { kind: 'project', projectId: holder.projectId, directory }

  const projectIds = projectsUnder(directory, input.projects, canonical)
  if (projectIds.length > 0) return { kind: 'directory', directory, projectIds }

  return hasEventsUnder(directory, input.eventFolders(), canonical)
    ? { kind: 'directory', directory, projectIds: [] }
    : { kind: 'all', reason: 'unknown' }
}

/**
 * What the matcher needs of an event: where it ran, and its project if capture or an upgrade linked one. `project_id` keeps
 * the name of the `events` column, so an `EventRow` can be given as it is.
 */
export interface ScopedEvent extends ProjectLinked {
  cwd: string
}

export interface ScopedThread<Event extends ScopedEvent = ScopedEvent> {
  projectId: number | null
  events: Event[]
}

export interface ScopeMatcher {
  /**
   * An event belongs to its project when it has one, else to the folder it ran in. A folder with no project is the one
   * exception: every event that ran there is its own, whatever project it was linked to, or the scope would hide the
   * events that made it one.
   */
  isInScope(event: ScopedEvent): boolean
  /** The events a scope holds: a thread of work with no project holds events from many folders, and only these are the scope's */
  eventsInScope<Event extends ScopedEvent>(events: Event[]): Event[]
  /** Whether a thread has anything in scope: its project does, or one of its events does */
  threadIsInScope(thread: ScopedThread): boolean
}

/** Whether the scope holds a project's events (those linked to it). */
function holdsProjectOf(scope: DirectoryScope): (projectId: number) => boolean {
  if (scope.kind === 'all') return () => true
  if (scope.kind === 'project') return (projectId) => projectId === scope.projectId
  return (projectId) => scope.projectIds.includes(projectId)
}

/** Whether the scope holds an event by the folder it ran in. */
function holdsFolderOf(scope: DirectoryScope, projectRoots: string[], canonical: Canonical): (cwd: string) => boolean {
  if (scope.kind === 'all') return () => true
  return (cwd) => {
    if (!isFolder(cwd)) return false
    const folder = canonical(cwd)
    return scope.kind === 'project'
      ? projectRoots.some((root) => isInsideFolder(folder, root))
      : isInsideFolder(folder, scope.directory)
  }
}

/** Answers what a scope holds. `projects` supplies the paths of the one project a `project` scope is. */
export function createScopeMatcher(
  scope: DirectoryScope,
  projects: ProjectPaths[],
  canonical: Canonical = memoize(canonicalPath)
): ScopeMatcher {
  const projectRoots =
    scope.kind === 'project'
      ? projects
          .filter((project) => project.id === scope.projectId)
          .flatMap((project) => canonicalPathsOf(project, canonical))
      : []
  const holdsProject = holdsProjectOf(scope)
  const holdsFolder = holdsFolderOf(scope, projectRoots, canonical)
  // A folder with no project holds its events whatever project they were linked to
  const holdsByFolderOnly = scope.kind === 'directory' && scope.projectIds.length === 0

  const isInScope = (event: ScopedEvent): boolean => {
    const projectId = projectOfEvent(event)
    return projectId === null || holdsByFolderOnly ? holdsFolder(event.cwd) : holdsProject(projectId)
  }

  return {
    isInScope,
    eventsInScope: (events) => events.filter(isInScope),
    threadIsInScope: (thread) =>
      (thread.projectId !== null && holdsProject(thread.projectId)) || thread.events.some(isInScope),
  }
}

/**
 * The project whose folder holds `directory`, by the paths as stored (no symlink resolution, so a job that never reads the
 * disk can use it): the deepest folder, the lower id on a tie, and a project at `~` or `/` holds nothing in particular.
 */
export function projectHolding(directory: string, projects: ProjectPaths[], home: string): number | null {
  const sameSpelling: Canonical = (target) => path.normalize(target)
  const input: ScopeInput = { directory, home, projects, eventFolders: () => [] }
  return innermostHolding(sameSpelling(directory), input, sameSpelling)?.projectId ?? null
}

/** The one project folders lead to: folders in no project are ignored; none for no project, or for more than one. */
export function attributableProject(
  directories: string[],
  projectOf: (directory: string) => number | null
): number | null {
  const projectIds = new Set(directories.flatMap((directory) => projectOf(directory) ?? []))
  return projectIds.size === 1 ? ([...projectIds][0] ?? null) : null
}
