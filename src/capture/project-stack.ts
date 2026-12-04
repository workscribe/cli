import { isStackStale, type StoredProjectStack } from '../db/project-stack'
import type { ProjectRecord } from '../db/dimensions'
import { detectStack } from '../stack/detect'
import type { ProjectFiles, ProjectStack } from '../stack/types'
import { debugLog } from '../utils/logger'

// Keeps a project's stored stack current from capture (WOR-172): after an event is written, a project whose stack was
// never read, or was read a week ago, has its root read again. The reads, the store and the clock are injected, so the
// rules here are tested without a disk. Nothing in it may throw: capture never fails because of a stack.

export interface StackStore {
  read(identity: string): StoredProjectStack | null
  save(projectId: number, stack: ProjectStack, checkedAt: string): void
  /** Records the read and leaves the stack as it was */
  touch(projectId: number, checkedAt: string): void
}

export interface StackRefreshDependencies {
  store: StackStore
  /** The project's root as files, or null when it can't be listed */
  readFiles(root: string): ProjectFiles | null
  /** Whether `capture.excludePaths` excludes this folder, which is then never read */
  isExcludedRoot(root: string): boolean
  now(): number
}

/**
 * Reads the project's root for its stack when the stored one is missing or stale. A project with no root (a name-only
 * project), an excluded root, a root that can't be listed, or a project that isn't stored leaves everything as it was:
 * a root that is gone keeps the last stack, and `checkedAt` stays old so the next event tries again. A root with a
 * marker file that couldn't be read (a link, one too large) gives a partial stack, which is not saved: the stored stack
 * stays and the read is only recorded, so the next try is a week away, not every event.
 */
export function refreshProjectStack(
  project: ProjectRecord | null | undefined,
  dependencies: StackRefreshDependencies
): void {
  if (!project || project.root === null) return
  try {
    const stored = dependencies.store.read(project.identity)
    if (stored === null || !isStackStale(stored.checkedAt, dependencies.now())) return
    if (dependencies.isExcludedRoot(project.root)) return
    const files = dependencies.readFiles(project.root)
    if (files === null) return
    const stack = detectStack(files)
    const checkedAt = new Date(dependencies.now()).toISOString()
    if ((files.refusedNames?.() ?? []).length > 0) dependencies.store.touch(stored.projectId, checkedAt)
    else dependencies.store.save(stored.projectId, stack, checkedAt)
  } catch (error) {
    debugLog('project-stack', error)
  }
}
