import type { StoryCommit } from '../summary/story-commits'
import type { GitMove } from '../normalize/git-move'
import type { ProjectStack } from '../stack/types'

export interface EventPayload {
  category: string
  metadata: Record<string, unknown>
  hint?: string
  /** Who captured the event (e.g. `claude-code` for a command a coding agent ran) — absent for plain shell commands. */
  source?: string
  /** The file a `code_edit` changed. Local only: the story counts files by it and never prints it. */
  filePath?: string
  /**
   * The file a `code_edit` changed, as its path in the repository — set only where git said it isn't ignored. The story names
   * it; an edit without one is only counted. Local only, like `filePath`.
   */
  changedPath?: string
  /**
   * The files and folders an `exploring` command looked at, relative to its repository. Local only, like `filePath`:
   * the story names areas from them and never prints one raw, and no contract carries them. Set only when the caller
   * of `spanToPayload` can tell which paths git ignores.
   */
  reads?: string[]
  /** The agent session the event belongs to (`agent_sessions.id`, so only meaningful within one database), if any */
  agentSessionId?: number
  exitCode: number | null
  durationMs: number | null
  /** The branch the event happened on (read just after the command ran), or null outside a repo */
  branch: string | null
  capturedAt: string
  /** How many scripts the command ran from standard input (`python3 - <<EOF`), whose bodies aren't stored — only when it ran any */
  scripts?: number
  /** Branch-moving git work the command did (a branch created, a stash, a rebase, a discard) — only when it succeeded */
  gitMoves?: GitMove[]
}

/** One turn's recap of an agent session, and when it was made. */
export interface AgentRecapPayload {
  capturedAt: string
  text: string
}

/** An agent conversation a session's events came from; `recap` is null unless one is stored and shown. */
export interface AgentSessionPayload {
  id: number
  source: string
  /** The agent's own session id, whose first characters label the session's part of a story */
  sessionId?: string
  lastSeenAt: string
  recap: string | null
  /** The turns' recaps of this stretch of work, oldest first; only where recaps are shown (`capture.agentMessages`) */
  recaps?: AgentRecapPayload[]
}

/** What a session's heading says of its project (WOR-173); each is set only when there is something to say. */
export type ProjectLabelPayloadFields = Pick<SessionPayload, 'kindOfWork' | 'languages' | 'languagesCorrected'>

export interface SessionPayload {
  date: string
  project: string | null
  branch: string | null
  /** Every branch the session touched, in the order first seen — a session can span several */
  branches: string[]
  startTime: string
  endTime: string
  durationMinutes: number
  /** A thread's own active time (its 5-minute slots) — shown in its heading instead of `durationMinutes` */
  activeMinutes?: number
  /** For a thread: the names of the other projects worked in its block, in block order */
  alongside?: string[]
  /** For a thread: where its agent sessions started when that is outside its project (`workscribe/`, `~/`), so the story says where the work began */
  startedIn?: string[]
  /** For a thread: its project's id, so the week groups projects by identity; null outside any project */
  projectId?: number | null
  /** For a thread: what its project is made of (WOR-172), null when never detected. Not told in any summary yet (WOR-173). */
  stack?: ProjectStack | null
  /** For a thread: the kind of work of its project (WOR-173), a correction or worked out from its stack; only when there is one */
  kindOfWork?: string
  /** For a thread: its project's languages, a correction's or the stack's; only when there are some */
  languages?: string[]
  /** Whether `languages` is a person's correction, which the files the session changed don't replace */
  languagesCorrected?: true
  events: EventPayload[]
  /** The agent conversations its events came from (ids match `EventPayload.agentSessionId`) */
  agentSessions?: AgentSessionPayload[]
  /** The session's commits, each under the branch it was made on — captured ones, plus git's when it was asked */
  commits: StoryCommit[]
}

export interface DaySummaryPayload {
  date: string
  sessions: SessionPayload[]
}

/** How the week is laid out: each project then each branch (the default), or day by day. */
export type WeekLayout = 'project' | 'day'

export interface WeekSummaryPayload {
  weekStart: string
  weekEnd: string
  by: WeekLayout
  days: {
    date: string
    sessions: SessionPayload[]
  }[]
}

export interface AIProvider {
  summarize(payload: DaySummaryPayload): Promise<string>
  summarizeWeek?(payload: WeekSummaryPayload): Promise<string>
  validate(): Promise<void>
}
