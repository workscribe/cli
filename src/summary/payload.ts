import os from 'os'
import path from 'path'
import { formatDate } from '../utils/format'
import { parseMetadata, withoutIntent } from './event-metadata'
import { storyCommitsOf } from './story-commits'
import { readsOfRows, type ReadPathResolver } from './event-reads'
import { editedPathsOfRows } from './event-edits'
import { isFailedCommand } from './commits'
import { isShellExpansion, withoutShellExpansions } from '../normalize/dependency-metadata'
import { reportedExitCode } from '../normalize/exit-evidence'
import { gitMovesOf, type GitMove } from '../normalize/git-move'
import { mentionsStdinInterpreter, stdinScriptCount } from '../normalize/stdin-scripts'
import { dialectOfMetadata, withoutDialect, type ShellDialect } from '../capture/shell-dialect'
import type { AgentSessionPayload, EventPayload, SessionPayload } from '../ai/types'
import type { AgentSessionInfo } from '../db/agent-sessions'
import { FILE_RENAME_CATEGORY } from '../db/dimensions'
import type { EventRow } from '../db/types'
import type { WorkscribeConfig } from '../config'
import type { GitCommit } from './git-commits'
import type { DayBlock, DayThread } from '../db/day-threads'
import { minutesBetween } from '../sessions/grouper'
import { toActiveMinutes } from '../sessions/blocks'
import { isFilesystemRoot, isInsideFolder, isSamePath, lookupByPath, pathModuleOf } from '../utils/path-key'
import { relativeInside } from '../utils/working-directory'
import { UNKNOWN_LOCATION } from './heading'
import { payloadLabelFields, projectLabelFields } from './project-label'

/** What sessionLocation needs to name a session that isn't in a git repo. */
export interface LocationContext {
  projects: Record<string, string>
  homeDir: string
  /** Whose paths are read: by default this machine's; a test names one to read the Windows form on any system */
  platform?: NodeJS.Platform
  /** Whether stored agent recaps go into the payload: only while `capture.agentMessages` is on */
  showAgentRecaps?: boolean
  /** The person's corrections of a project's kind of work and languages (`projectStack` in config.json), read through `projectStackOverride` */
  projectStack?: WorkscribeConfig['projectStack']
}

export function locationContextFrom(
  config: Pick<WorkscribeConfig, 'projects'> & Partial<Pick<WorkscribeConfig, 'capture' | 'projectStack'>>
): LocationContext {
  return {
    projects: config.projects ?? {},
    ...(config.projectStack === undefined ? {} : { projectStack: config.projectStack }),
    homeDir: os.homedir(),
    showAgentRecaps: config.capture?.agentMessages === true,
  }
}

const DEFAULT_LOCATION_CONTEXT: LocationContext = { projects: {}, homeDir: os.homedir() }

// Only git commands can move work between branches; anything else isn't worth parsing
const MENTIONS_GIT = /(^|[\s;&|(])git\s/

type BranchMove = Extract<GitMove, { kind: 'create-branch' | 'switch' }>

const isBranchMove = (move: GitMove): move is BranchMove => move.kind === 'create-branch' || move.kind === 'switch'

const isNamedByExpansion = (move: GitMove): boolean => isBranchMove(move) && isShellExpansion(move.branch)

/**
 * A branch the shell expanded (`git switch -c $B main`) is stored as written, so its name would be the variable's.
 * When the command succeeded and that was its last branch move, the branch the event ended on is the real name. Any
 * other such move is left out, and so is every one of a failed command's: it ended on the old branch, and a wrong name
 * is worse than none.
 */
function withResolvedBranchNames(moves: GitMove[], row: EventRow): GitMove[] {
  if (!moves.some(isNamedByExpansion)) return moves
  const lastBranchMove = moves.map(isBranchMove).lastIndexOf(true)
  const endedOn = isFailedCommand(row) ? null : row.branch
  return moves.flatMap((move, index) => {
    if (!isBranchMove(move) || !isNamedByExpansion(move)) return [move]
    return index === lastBranchMove && endedOn !== null ? [{ ...move, branch: endedOn }] : []
  })
}

/**
 * The command's branch moves, read from the stored (redacted) command. When the command failed, there's no telling
 * which step did — except that a new branch the session is now on was created (`git switch -c x && npm test` with
 * failing tests), so only that move is kept.
 */
function gitMovesField(row: EventRow, dialect: ShellDialect): Pick<EventPayload, 'gitMoves'> {
  if (!MENTIONS_GIT.test(row.command)) return {}
  const moves = withResolvedBranchNames(gitMovesOf(row.command, dialect), row)
  const gitMoves = isFailedCommand(row)
    ? moves.filter((move) => move.kind === 'create-branch' && move.branch === row.branch)
    : moves
  return gitMoves.length > 0 ? { gitMoves } : {}
}

/**
 * How many scripts the command ran from standard input (`python3 - <<EOF`): their bodies aren't stored, so the story can
 * only say they ran. Read from the command, whatever step set the event's category.
 */
function scriptsField(row: EventRow, dialect: ShellDialect): Pick<EventPayload, 'scripts'> {
  if (!mentionsStdinInterpreter(row.command)) return {}
  const scripts = stdinScriptCount(row.command, dialect)
  return scripts > 0 ? { scripts } : {}
}

/**
 * What an event stores beside its category, as a payload carries it. A rename's old path is a path, and no path of a
 * renamed or deleted file goes anywhere yet (WOR-175): it is dropped here, so no contract or prompt can have it.
 * The row's dialect is how the rows are read, not something to tell: it is dropped too, so no contract or prompt gains a key.
 * Package names stored before WOR-196 can hold shell expansions (`$(cat list.txt)` stored as two words).
 */
function metadataOf(row: EventRow): Record<string, unknown> {
  const metadata = withoutDialect(parseMetadata(row.metadata))
  if (row.category === FILE_RENAME_CATEGORY) {
    const { from: _from, ...rest } = metadata
    return rest
  }
  if (row.category !== 'dependencies' || !Array.isArray(metadata.packages)) return metadata
  const names = metadata.packages.filter((name): name is string => typeof name === 'string')
  return { ...metadata, packages: withoutShellExpansions(names) }
}

export function eventRowToPayload(row: EventRow): EventPayload {
  const metadata = metadataOf(row)
  const dialect = dialectOfMetadata(row.metadata)
  const payload: EventPayload = {
    category: row.category,
    metadata,
    exitCode: reportedExitCode({
      command: row.command,
      category: row.category,
      exitCode: row.exit_code,
      tool: typeof metadata.tool === 'string' ? metadata.tool : null,
      dialect,
    }),
    durationMs: row.duration_ms,
    branch: row.branch,
    capturedAt: row.captured_at,
    ...(row.source ? { source: row.source } : {}),
    ...(row.agent_session_id == null ? {} : { agentSessionId: row.agent_session_id }),
    ...(row.category === 'code_edit' && row.file_path ? { filePath: row.file_path } : {}),
    ...gitMovesField(row, dialect),
    ...scriptsField(row, dialect),
  }
  if (row.category !== 'other' || typeof metadata.hint !== 'string') return payload

  // Unclassified commands carry their raw hint separately so the prompt can show it on its own
  const { hint, tool: _tool, ...rest } = metadata
  return { ...payload, hint, metadata: rest }
}

function branchesOnly(events: Pick<EventRow, 'branch'>[]): string[] {
  return events.map((event) => event.branch).filter((branch): branch is string => branch !== null)
}

/** The branches a session's events happened on: distinct, in the order first seen, events outside a repo skipped. */
export function branchesOf(events: Pick<EventRow, 'branch'>[]): string[] {
  return [...new Set(branchesOnly(events))]
}

/** The session's branch: the latest it was on — where the work was heading by the end. Null outside a repo. */
export function sessionBranch(events: Pick<EventRow, 'branch'>[]): string | null {
  return branchesOnly(events).at(-1) ?? null
}

function mostFrequentCwdOf(events: EventRow[]): string | null {
  const counts = new Map<string, number>()
  for (const event of events) counts.set(event.cwd, (counts.get(event.cwd) ?? 0) + 1)
  let best: string | null = null
  for (const [cwd, count] of counts) {
    if (best === null || count > (counts.get(best) ?? 0)) best = cwd
  }
  return best
}

/** What naming a stretch of work by its folders reads: its project's name, null outside any project. */
interface WorkEvents {
  repoName: string | null
  events: EventRow[]
}

/** The directory most of a stretch of work's events ran in, or null when it has no events. */
export function mostFrequentCwd(work: Pick<WorkEvents, 'events'>): string | null {
  return mostFrequentCwdOf(work.events)
}

/** What `threadRepoCwd` reads of a thread: its events, and the folders of its project (none for work in no project). */
export interface ThreadFolders {
  events: EventRow[]
  projectPaths?: string[]
}

/**
 * A directory inside a thread's repo, for git lookups. For a project's thread, the most-used folder among its events that is
 * inside one of the project's folders, else the most-used among the events its own folder gave the project (a symlinked
 * spelling, or a repo moved since), else a folder of the project: an agent run from a folder above the repo keeps that
 * folder for events attributed to the repo (WOR-201), and git must be asked in the repo. Without a project's folders, the
 * most-used one among its events captured inside a repo, else its most-used one. It doesn't match `repo_name` against a
 * name — a project's name can differ from the text its events were stored under. (Agents often run `cd repo && …` from a
 * parent folder, so the most-used folder overall can miss the repo.)
 */
export function threadRepoCwd({ events, projectPaths = [] }: ThreadFolders): string | null {
  if (projectPaths.length > 0) {
    const inside = events.filter((event) => projectPaths.some((root) => isInsideFolder(event.cwd, root)))
    const ownFolders = events.filter((event) => event.project_id != null)
    return mostFrequentCwdOf(inside) ?? mostFrequentCwdOf(ownFolders) ?? projectPaths[0]
  }
  return mostFrequentCwdOf(events.filter((event) => event.repo_name !== null)) ?? mostFrequentCwdOf(events)
}

function homeRelative(directory: string, homeDir: string, platform: NodeJS.Platform): string {
  if (isSamePath(directory, homeDir, platform)) return '~'
  // A home that is a root (`HOME=/` in a container) holds nothing in particular: every path would read as `~…`
  if (isFilesystemRoot(homeDir, platform)) return directory
  const relative = relativeInside(homeDir, directory, platform)
  return relative ? `~${pathModuleOf(platform).sep}${relative}` : directory
}

/**
 * The name a session is shown under: its repo, or — for work outside any git repo — the directory
 * most of its commands ran in (a config.projects name if one is set, else the home-relative path),
 * so the user can always tell where the work happened.
 */
export function sessionLocation(work: WorkEvents, context: LocationContext = DEFAULT_LOCATION_CONTEXT): string | null {
  if (work.repoName) return work.repoName
  const cwd = mostFrequentCwd(work)
  if (!cwd) return null
  const platform = context.platform ?? process.platform
  return lookupByPath(context.projects, cwd, platform) ?? homeRelative(cwd, context.homeDir, platform)
}

export interface SessionPayloadOptions {
  /** How to name a session outside git */
  context?: LocationContext
  /** The session's commits from `git log`, or null when git wasn't asked — captured ones are always used */
  gitCommits?: GitCommit[] | null
  /** The agent conversations the events came from */
  agentSessions?: AgentSessionInfo[]
  /** What names the paths `exploring` commands read, for the story's Read line; without it no event has `reads` */
  readPaths?: ReadPathResolver
}

/** The payload without `metadata.intent`: the agent's own words appear only where its recaps do. */
function withoutIntentOf(payload: EventPayload): EventPayload {
  const metadata = withoutIntent(payload.metadata)
  return metadata === payload.metadata ? payload : { ...payload, metadata }
}

/** The events as the story may tell them: with the agent's descriptions only where its recaps are shown. */
function eventsShownIn(context: LocationContext, events: EventPayload[]): EventPayload[] {
  return context.showAgentRecaps === true ? events : events.map(withoutIntentOf)
}

/** The rows the story may tell, and the repository path of each edit it may name. */
interface ToldRows {
  rows: EventRow[]
  changedPaths: Map<EventRow, string>
}

/**
 * The rows without the edits of files git ignores, so such a file is never mentioned, counted or the reason a branch is
 * listed; and, for the others, the path each edit may be named by. Without a resolver every row is told and none is named.
 */
function toldRowsOf(rows: EventRow[], readPaths: ReadPathResolver | undefined): ToldRows {
  if (readPaths === undefined) return { rows, changedPaths: new Map() }
  const verdicts = editedPathsOfRows(rows, readPaths)
  const told = rows.filter((_row, index) => verdicts.get(index)?.kind !== 'ignored')
  const changedPaths = new Map(
    rows.flatMap((row, index) => {
      const verdict = verdicts.get(index)
      return verdict?.kind === 'named' ? [[row, verdict.path] as const] : []
    })
  )
  return { rows: told, changedPaths }
}

/** The rows as payloads: the `exploring` ones carrying what they read, the edits what they changed, where git was asked. */
function eventPayloadsOf({ rows, changedPaths }: ToldRows, readPaths: ReadPathResolver | undefined): EventPayload[] {
  const reads = readPaths === undefined ? new Map<number, string[]>() : readsOfRows(rows, readPaths)
  return rows.map((row, index) => {
    const payload = eventRowToPayload(row)
    const changedPath = changedPaths.get(row)
    return {
      ...payload,
      ...(reads.has(index) ? { reads: reads.get(index) } : {}),
      ...(changedPath === undefined ? {} : { changedPath }),
    }
  })
}

function toAgentSessionPayloads(sessions: AgentSessionInfo[], context: LocationContext): AgentSessionPayload[] {
  const showsRecaps = context.showAgentRecaps === true
  return sessions.map(({ id, source, sessionId, lastSeenAt, recap, recaps }) => ({
    id,
    source,
    sessionId,
    lastSeenAt,
    recap: showsRecaps ? recap : null,
    ...(showsRecaps ? { recaps } : {}),
  }))
}

const HOME_FOLDER_LABEL = '~/'

/** A folder as a story names it: its own name, or `~/` for the home folder. */
function folderLabel(folder: string, homeDir: string): string {
  if (isSamePath(folder, homeDir)) return HOME_FOLDER_LABEL
  if (isFilesystemRoot(folder)) return folder
  return `${path.basename(folder)}/`
}

/**
 * Where the agent sessions of a thread started, when that is outside the thread's project (WOR-201): an agent run from a
 * folder above the repo has its work attributed to the repo, and the story says where the session began. A session with
 * no folder says nothing, and neither does work in no project, which is already named by its folder.
 */
export function startedInOf(
  agentSessions: Pick<AgentSessionInfo, 'cwd'>[],
  projectPaths: string[],
  homeDir: string
): string[] {
  if (projectPaths.length === 0) return []
  const outside = agentSessions.flatMap(({ cwd }) =>
    cwd !== null && path.isAbsolute(cwd) && !projectPaths.some((root) => isInsideFolder(cwd, root)) ? [cwd] : []
  )
  return [...new Set(outside.map((folder) => folderLabel(folder, homeDir)))]
}

/** A stretch of work as the template tells it: the thread `context` answers with, or a thread of the day. */
export interface PayloadSpan extends WorkEvents {
  startedAt: string
  endedAt: string
  durationMinutes: number
}

export function spanToPayload(
  span: PayloadSpan,
  date: string,
  { context = DEFAULT_LOCATION_CONTEXT, gitCommits = null, agentSessions = [], readPaths }: SessionPayloadOptions = {}
): SessionPayload {
  const told = toldRowsOf(span.events, readPaths)
  return {
    date,
    project: sessionLocation(span, context),
    branch: sessionBranch(told.rows),
    branches: branchesOf(told.rows),
    startTime: formatDate(span.startedAt),
    endTime: formatDate(span.endedAt),
    durationMinutes: span.durationMinutes,
    events: eventsShownIn(context, eventPayloadsOf(told, readPaths)),
    ...(agentSessions.length > 0 ? { agentSessions: toAgentSessionPayloads(agentSessions, context) } : {}),
    commits: storyCommitsOf(told.rows, gitCommits),
  }
}

/** One thread of a block as the template tells it: its own span and active time, and the projects alongside it. */
export function threadToPayload(
  thread: DayThread,
  block: DayBlock,
  options: SessionPayloadOptions = {}
): SessionPayload {
  const durationMinutes = minutesBetween(thread.startedAt, thread.endedAt)
  const startedIn = startedInOf(
    thread.agentSessions,
    thread.projectPaths,
    (options.context ?? DEFAULT_LOCATION_CONTEXT).homeDir
  )
  return {
    ...spanToPayload({ ...thread, durationMinutes }, block.date, { ...options, agentSessions: thread.agentSessions }),
    activeMinutes: toActiveMinutes(thread.activeSlots),
    projectId: thread.projectId,
    stack: thread.stack,
    ...payloadLabelFields(
      projectLabelFields({
        stack: thread.stack,
        projectPaths: thread.projectPaths,
        projectStack: options.context?.projectStack,
      })
    ),
    ...(startedIn.length > 0 ? { startedIn } : {}),
    alongside: block.threads
      .filter((other) => other.id !== thread.id)
      .map((other) => sessionLocation(other, options.context) ?? UNKNOWN_LOCATION),
  }
}
