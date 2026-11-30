// Commits Workscribe captured, and how they merge with git's. A leaf module: it imports only types and the metadata
// reader, so the payload builder and the JSON contract can both use it without an import cycle.
import { parseMetadata } from './event-metadata'
import type { EventRow } from '../db/types'
import type { GitCommit } from './git-commits'
import type { CommitJson } from './contract/types'

/** A command that ran and failed. An unknown exit code (`null`, commands agents ran) is not a failure. */
export function isFailedExit(exitCode: number | null): boolean {
  return exitCode !== null && exitCode !== 0
}

/** A `git commit` that failed (rejected by a hook, nothing staged) made no commit. */
export function isFailedCommand(row: Pick<EventRow, 'exit_code'>): boolean {
  return isFailedExit(row.exit_code)
}

/** A commit Workscribe captured itself, and when — null when only the subject is known. */
export interface CapturedCommit {
  subject: string
  committedAt: string | null
  /** The branch the capture happened on — the commit's branch, for the story */
  branch: string | null
  /** Who made it, from the capture that recorded it: an agent's source and session, or a person's shell */
  source?: string
  agentSessionId?: number
}

/** What finding an event's commits reads — a stored row, or an event about to be stored. */
export type CommitSource = Pick<EventRow, 'category' | 'metadata' | 'exit_code' | 'captured_at' | 'branch'> &
  Partial<Pick<EventRow, 'source' | 'agent_session_id'>>

/** Who a capture was by: its source and agent session, when the row says; nothing when there is no capture. */
export function ownerOf(
  row: Partial<Pick<EventRow, 'source' | 'agent_session_id'>> | undefined
): Pick<CapturedCommit, 'source' | 'agentSessionId'> {
  if (row === undefined) return {}
  return {
    ...(row.source ? { source: row.source } : {}),
    ...(row.agent_session_id == null ? {} : { agentSessionId: row.agent_session_id }),
  }
}

/**
 * Commits Workscribe captured itself: `git commit -m` messages, at the time the commit finished, and AI-session
 * commits (subjects only — the session records which commits reached HEAD, not when). A `git commit` that failed
 * (rejected by a hook, nothing staged) made no commit, so it is skipped. A repeated subject keeps its first place,
 * and the first time any capture of it recorded.
 */
export function collectCapturedCommits(rows: CommitSource[]): CapturedCommit[] {
  const commits = rows.flatMap((row): CapturedCommit[] => {
    const metadata = parseMetadata(row.metadata)
    if (row.category === 'shipping' && typeof metadata.message === 'string' && !isFailedCommand(row)) {
      return [{ subject: metadata.message, committedAt: row.captured_at, branch: row.branch, ...ownerOf(row) }]
    }
    if (row.category === 'ai_session' && Array.isArray(metadata.commits)) {
      return metadata.commits
        .filter((subject): subject is string => typeof subject === 'string')
        .map((subject) => ({ subject, committedAt: null, branch: row.branch, ...ownerOf(row) }))
    }
    return []
  })
  const bySubject = new Map<string, CapturedCommit>()
  for (const commit of commits) {
    if (commit.subject === '') continue
    const earlier = bySubject.get(commit.subject)
    // An AI session recorded before its `git commit -m` mustn't hide the time (and branch) that capture has
    const isBetterTimed = earlier !== undefined && earlier.committedAt === null && commit.committedAt !== null
    bySubject.set(commit.subject, isBetterTimed ? commit : (earlier ?? commit))
  }
  return [...bySubject.values()]
}

/**
 * Whether a captured subject is this git commit. Besides an exact match, it tolerates the two ways
 * events captured before the `-m` parsing fix were cut wrong — and only those, so a short `fix`
 * never matches `fix: something else`:
 * - stopped at an inner quote: `fix: don` for `fix: don't redirect`
 * - ran on into flags: `wip --no-verify` for `wip`
 */
export function isSameCommit(captured: string, gitSubject: string): boolean {
  if (captured === gitSubject) return true
  if (gitSubject.startsWith(captured)) return /^['"]/.test(gitSubject.slice(captured.length))
  if (captured.startsWith(gitSubject)) return /^\s+-/.test(captured.slice(gitSubject.length))
  return false
}

/**
 * Git commits first, oldest first and each listed even if subjects repeat (they are distinct commits),
 * then captured subjects git didn't return — amended, rebased or on another branch — with no hash.
 * Captured subjects git attributes only to other people are dropped: an AI session records every
 * commit that reached HEAD, including ones pulled or rebased in.
 */
export function mergeCommits(
  captured: CapturedCommit[],
  fromGit: GitCommit[],
  othersSubjects: string[] = []
): CommitJson[] {
  const others = new Set(othersSubjects)
  const gitCommits: CommitJson[] = fromGit.map(({ hash, subject, committedAt }) => ({
    hash,
    subject,
    committedAt,
    source: 'git',
  }))
  const capturedOnly: CommitJson[] = captured
    .filter(({ subject }) => !others.has(subject))
    .filter(({ subject }) => !fromGit.some((commit) => isSameCommit(subject, commit.subject)))
    .map(({ subject, committedAt }) => ({ hash: null, subject, committedAt, source: 'captured' }))
  return [...gitCommits, ...capturedOnly]
}
