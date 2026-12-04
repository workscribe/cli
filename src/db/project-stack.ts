import type { MigrationDatabase } from './migration-types'
import type { ProjectStack } from '../stack/types'
import { MS_PER_DAY } from '../utils/format'

// A project's stored stack and when it was last read (migration 018, WOR-172). `node:sqlite`-free, so tests run it in
// memory.

/** How long a detected stack is trusted before capture reads the project's root again. */
export const STACK_RECHECK_DAYS = 7

export interface StoredProjectStack {
  projectId: number
  /** Null until a root has been read: not the same as an empty stack */
  stack: ProjectStack | null
  checkedAt: string | null
}

interface ProjectStackRow {
  id: number
  stack: string | null
  stack_checked_at: string | null
}

function isStringList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === 'string')
}

/** The stack a row holds, or null when it holds none or something that isn't a stack. */
export function parseStoredStack(text: string | null): ProjectStack | null {
  if (text === null) return null
  try {
    const parsed: unknown = JSON.parse(text)
    if (parsed === null || typeof parsed !== 'object') return null
    const { languages, frameworks, tools } = parsed as Record<string, unknown>
    if (!isStringList(languages) || !isStringList(frameworks) || !isStringList(tools)) return null
    return { languages, frameworks, tools }
  } catch {
    return null // damaged text reads as never detected, so the next refresh replaces it
  }
}

/** The stored stack of the project with this identity, or null when there is no such project. */
export function readProjectStack(db: MigrationDatabase, identity: string): StoredProjectStack | null {
  const row = db.prepare('SELECT id, stack, stack_checked_at FROM project WHERE identity = ?').get(identity) as
    | ProjectStackRow
    | undefined
  if (!row) return null
  return { projectId: row.id, stack: parseStoredStack(row.stack), checkedAt: row.stack_checked_at }
}

/**
 * Whether the stack should be read again: never read, read more than `STACK_RECHECK_DAYS` ago, or read at a time that
 * is in the future or can't be understood (a clock that moved, a damaged value), where waiting would never end.
 */
export function isStackStale(checkedAt: string | null, now: number): boolean {
  if (checkedAt === null) return true
  const checkedAtMs = Date.parse(checkedAt)
  if (Number.isNaN(checkedAtMs)) return true
  const ageMs = now - checkedAtMs
  return ageMs < 0 || ageMs >= STACK_RECHECK_DAYS * MS_PER_DAY
}

/** Records that the project's root was read at `checkedAt` and its stack left as it was. */
export function markProjectStackChecked(db: MigrationDatabase, projectId: number, checkedAt: string): void {
  db.prepare('UPDATE project SET stack_checked_at = ? WHERE id = ?').run(checkedAt, projectId)
}

/** The stored stack of each of these projects (null for one nobody has detected); a project that isn't stored is left out. */
export function getProjectStacks(db: MigrationDatabase, projectIds: number[]): Map<number, ProjectStack | null> {
  const rows = db
    .prepare('SELECT id, stack FROM project WHERE id IN (SELECT value FROM json_each(?))')
    .all(JSON.stringify(projectIds)) as { id: number; stack: string | null }[]
  return new Map(rows.map((row) => [row.id, parseStoredStack(row.stack)]))
}

export function saveProjectStack(
  db: MigrationDatabase,
  projectId: number,
  stack: ProjectStack,
  checkedAt: string
): void {
  db.prepare('UPDATE project SET stack = ?, stack_checked_at = ? WHERE id = ?').run(
    JSON.stringify(stack),
    checkedAt,
    projectId
  )
}
