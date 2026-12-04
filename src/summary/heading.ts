import { formatDuration } from '../utils/format'
import type { ProjectLabelPayloadFields, SessionPayload } from '../ai/types'
import { describeProject } from './project-label'

/** Shown when a session has neither a repo nor any events to name it by. */
export const UNKNOWN_LOCATION = 'unknown'

type HeadingFields = Pick<SessionPayload, 'project' | 'branch' | 'durationMinutes'> &
  Partial<Pick<SessionPayload, 'branches' | 'activeMinutes' | 'events'>> &
  ProjectLabelPayloadFields

/** Every branch the session touched, in the order first seen — or its one branch when that's all that's known. */
function headingBranches(session: HeadingFields): string[] {
  if (session.branches && session.branches.length > 0) return session.branches
  return session.branch ? [session.branch] : []
}

/** `project (feat/auth, main)`: what the work was on, with the branches it touched. */
function formatSessionName(session: HeadingFields): string {
  const branches = headingBranches(session)
  const branchList = branches.length > 0 ? ` (${branches.join(', ')})` : ''
  return `${session.project ?? UNKNOWN_LOCATION}${branchList}`
}

/**
 * `project (feat/auth, main) — duration`, as used in the --verbose event listing. A thread shows its active time: its
 * span can include other projects' work.
 */
export function formatSessionLabel(session: HeadingFields): string {
  const minutes = session.activeMinutes ?? session.durationMinutes
  return `${formatSessionName(session)} — ${formatDuration(minutes)}`
}

/**
 * The `## project (TypeScript, CLI)` line every session summary starts with: the project, then its languages and kind of
 * work when they are known (WOR-173). The branches follow as `### ` lines and the day's `Time worked:` line tells the
 * time, so the heading names neither.
 */
export function formatSessionHeading(session: HeadingFields): string {
  return formatProjectHeading(session.project ?? UNKNOWN_LOCATION, describeProject(session))
}

/** `## project (TypeScript, CLI)`, or `## project` with no label: the one place a project's heading line is made, for the day and the week. */
export function formatProjectHeading(project: string, label: string | null | undefined): string {
  return label ? `## ${project} (${label})` : `## ${project}`
}
