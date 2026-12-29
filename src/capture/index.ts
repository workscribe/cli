import fs from 'fs'
import os from 'os'
import {
  insertEvent,
  getLastEvent,
  mergeRecentEdit,
  getLastEventForCwd,
  readStoredProjectStack,
  saveStoredProjectStack,
  touchStoredProjectStack,
} from '../db'
import { editMetadata, type EditCounts } from './edit-counts'
import { redact } from './redact'
import { commandHint } from './hint'
import { getRepoContext, type RepoContext } from './git'
import { getCommitsDuring, getCommitsSince, latestCommitSubject } from './git-snapshot'
import { exitCodeAfterCommitCheck } from './commit-check'
import { readLastAiderPrompt } from './aider'
import { normalizeCommand } from '../normalize/patterns'
import { readConfig } from '../config'
import { shouldFilter, isDuplicate } from './filter'
import { canMergeAcrossSources } from './merge-rules'
import { isExcluded } from './excluded-paths'
import { mergeRuleOf } from './event-merge-rule'
import type { HookOverlaps } from './hooks/types'
import { boundedCommand } from './command-steps'
import { IDE_DEDUP_WINDOW_MS, TASK_RUN_DEDUP_WINDOW_MS } from './ide'
import { PAUSE_FLAG_PATH } from '../utils/paths'
import { isUninstalled } from '../utils/uninstalled'
import { loadAIToolRegistry } from '../config/registry'
import { effectiveDirectory } from '../normalize/git-directory'
import { readCommitMessageFile } from './commit-message-file'
import { eventDimensions, fileEventDimensions, projectRecord } from './dimensions'
import { refreshProjectStack } from './project-stack'
import { packageScriptResolver } from './project-scripts'
import { readProjectFiles } from '../stack/project-files'
import { attributeCommand, type Attribution } from './attribution'
import { commandFileLinks } from './file-links'
import { DEFAULT_DIALECT, dialectMetadata, type ShellDialect } from './shell-dialect'
import type { AgentSessionRef } from '../db/agent-sessions'
import {
  FILE_CREATE_ACTION,
  FILE_DELETE_CATEGORY,
  FILE_RENAME_CATEGORY,
  fileActionOfEvent,
  type EventDimensions,
  type ProjectRecord,
} from '../db/dimensions'
import type { TicketKeys } from '../db/tickets'
import type { WorkscribeConfig } from '../config'
import { ticketKeysOf, ticketPatternOf } from './tickets'
import type { CommitSource } from '../summary/commits'

/**
 * The ticket keys an event names, with the branch it's linked to — none when it isn't linked to one. A config.json
 * edited to drop `tickets` means the default pattern, never a failed capture.
 */
function ticketsOf(event: CommitSource, dimensions: EventDimensions, config: WorkscribeConfig): TicketKeys {
  return ticketKeysOf({ linkedBranch: dimensions.branch, event }, ticketPatternOf(config.tickets?.pattern))
}

/**
 * `git commit -F <file>`: the message, read now while the file may still exist and redacted like the command — and
 * never the path, which isn't stored.
 */
function withMessageFromFile(
  metadata: Record<string, unknown>,
  workDirectory: string,
  extraRedactions: string[]
): Record<string, unknown> {
  const { messageFile, ...rest } = metadata
  if (typeof messageFile !== 'string') return metadata
  const message = readCommitMessageFile(messageFile, workDirectory)
  return { ...rest, message: message ? redact(message, extraRedactions) : null }
}

/** `HEAD`'s subject for a commit check, redacted like the stored message it's compared with. */
function redactedHeadSubject(category: string, workDirectory: string, extraRedactions: string[]): string | null {
  if (category !== 'shipping') return null
  const subject = latestCommitSubject(workDirectory)
  return subject === null ? null : redact(subject, extraRedactions)
}

interface IdeMetadataInput {
  type: string
  counts: EditCounts
  isCreate: boolean
  from: string | undefined
}

/** What an editor event stores beside its file: an edit's line counts (and that it created the file), a rename's old path. */
function ideEventMetadata({ type, counts, isCreate, from }: IdeMetadataInput): string | null {
  if (type === 'code_edit') return editMetadata(counts, isCreate ? FILE_CREATE_ACTION : undefined)
  return type === FILE_RENAME_CATEGORY && from ? JSON.stringify({ from }) : null
}

/**
 * Reads the stack of each project the event just written belongs to, when its stored one is missing or a week old
 * (WOR-172). `refreshProjectStack` never throws: a stack is never worth a failed capture.
 */
function refreshStacksOf(projects: (ProjectRecord | null)[], config: WorkscribeConfig): void {
  const dependencies = {
    store: { read: readStoredProjectStack, save: saveStoredProjectStack, touch: touchStoredProjectStack },
    readFiles: readProjectFiles,
    isExcludedRoot: (root: string) => isExcluded({ cwd: root }, config.capture.excludePaths),
    now: Date.now,
  }
  for (const project of projects) refreshProjectStack(project, dependencies)
}

interface SessionRun {
  /** HEAD before the session, sent by hooks before version 3 */
  gitBefore: string | undefined
  durationMs: number | null
  capturedAt: Date
  workDirectory: string
}

/**
 * The subjects of the commits an AI session run in the terminal made: since the SHA an older hook sent, else from the
 * reflog over the session's run, which needs its duration (WOR-224).
 */
function sessionCommits({ gitBefore, durationMs, capturedAt, workDirectory }: SessionRun): string[] {
  if (gitBefore) return getCommitsSince(gitBefore, workDirectory)
  if (durationMs === null || !Number.isFinite(durationMs) || durationMs < 0) return []
  const start = new Date(capturedAt.getTime() - durationMs)
  return getCommitsDuring({ start, end: capturedAt }, workDirectory)
}

interface AttributionContext {
  agentSession: AgentSessionRef | undefined
  context: RepoContext
  command: string
  config: WorkscribeConfig
  dialect: ShellDialect
}

/**
 * An agent's hook reports the folder its session started in for every command, so `cd <repo> && npm test` from a folder
 * above the repo has no project (WOR-201). Only such an event is read by the folders its command went into; a person's
 * shell already reports where the shell ended up.
 */
function attributionOf({ agentSession, context, command, config, dialect }: AttributionContext): Attribution {
  if (!agentSession || context.project) return { kind: 'none' }
  // Git is asked once for a folder the command goes into more than once
  const projects = new Map<string, ReturnType<typeof projectRecord>>()
  const projectAt = (directory: string) => {
    if (!projects.has(directory)) projects.set(directory, projectRecord(getRepoContext(directory, config)))
    return projects.get(directory) ?? null
  }
  return attributeCommand({
    command,
    home: os.homedir(),
    projectAt,
    isExcludedFolder: (directory) => isExcluded({ cwd: directory }, config.capture.excludePaths),
    dialect,
  })
}

/** What `captureCommand` did with an event: stored it, or why it didn't (a spool import counts these). */
export type CaptureOutcome = 'stored' | 'filtered' | 'duplicate' | 'paused' | 'excluded'

export function captureCommand(opts: {
  command?: string
  cwd: string
  exitCode: number | null
  durationMs: number | null
  gitBefore?: string
  source?: string
  type?: string
  file?: string
  /** What a `code_edit` did to its file: `create`. Anything else, or nothing, is an edit */
  action?: string
  /** Where a renamed file was before, for `file_rename` */
  from?: string
  /** A `code_edit`'s line counts; missing means unknown */
  linesAdded?: number | null
  linesRemoved?: number | null
  /** The agent conversation a hook event came from — a command or an edit; editor and shell events have none */
  agentSession?: AgentSessionRef
  /** The source's hooks report no failure for commands: a commit with no exit code is checked against `HEAD` */
  verifyCommit?: boolean
  /** Given by every agent hook event (empty when it overlaps with nothing): what else records the same action */
  overlaps?: HookOverlaps
  /** What the agent said the command is for, already redacted and cut (`storableIntent`); stored as `metadata.intent` */
  intent?: string
  /** The shell that wrote the command; a PowerShell row says so in its metadata so every reader reads it as PowerShell */
  dialect?: ShellDialect
  /** When the command ended, for a record imported later; the moment of capture when absent */
  capturedAt?: Date
  /** The branch the command ran on, as the record says (null: detached); absent asks git, as it does for a live command */
  branch?: string | null
  /** How a folder's repo is looked up; a spool import passes a cache so each folder is asked once */
  repoContext?: (directory: string) => RepoContext
}): CaptureOutcome {
  // Check pause flag before any I/O
  if (isUninstalled() || fs.existsSync(PAUSE_FLAG_PATH)) return 'paused'

  const config = readConfig()
  const { cwd, exitCode, durationMs } = opts

  // An excluded folder is never recorded: dropped like a pause, before anything is looked up or stored
  if (isExcluded({ cwd, file: opts.file, command: opts.command }, config.capture.excludePaths)) return 'excluded'
  if (opts.from && isExcluded({ cwd, file: opts.from }, config.capture.excludePaths)) return 'excluded'

  // ─── IDE event path ──────────────────────────────────────────────────────────
  // When --type is provided, the caller has already classified the event.
  // Skip normalization and noise filtering — these are first-party signals.
  if (opts.type) {
    const isEdit = opts.type === 'code_edit'
    // A delete or a rename is about a file: with none named there is nothing to record
    if ((opts.type === FILE_DELETE_CATEGORY || opts.type === FILE_RENAME_CATEGORY) && !opts.file) return 'filtered'
    const isCreate = isEdit && opts.action === FILE_CREATE_ACTION
    const counts: EditCounts = { linesAdded: opts.linesAdded ?? null, linesRemoved: opts.linesRemoved ?? null }
    const capturedAt = new Date().toISOString()

    // Repeated edits of a file from the same source and agent session within 30 s add their line counts to the first
    // one, so a burst of auto-saves or agent edits is one event that still adds up to the real change
    // (a create is a file of its own: it never adds to an earlier edit of the same path)
    const repeatableEdit =
      isEdit && opts.file && !isCreate
        ? {
            filePath: opts.file,
            cwd,
            source: opts.source ?? null,
            agentSession: opts.agentSession,
            counts,
            editedAt: capturedAt,
            windowMs: IDE_DEDUP_WINDOW_MS,
          }
        : null
    if (repeatableEdit && mergeRecentEdit(repeatableEdit)) return 'duplicate'

    // A shell task running in a hooked terminal already got captured with a
    // real category by the shell hook — skip the generic duplicate.
    if (opts.type === 'task_run') {
      const lastForCwd = getLastEventForCwd(cwd)
      if (lastForCwd && !lastForCwd.source) {
        const lastTime = new Date(lastForCwd.captured_at).getTime()
        if (Date.now() - lastTime < TASK_RUN_DEDUP_WINDOW_MS) return 'duplicate'
      }
    }

    const command =
      opts.command === undefined ? (opts.file ?? opts.type) : boundedCommand(redact(opts.command, config.redact.extra))
    const context = getRepoContext(cwd, config)
    const { repoName, branch } = context
    const metadata = ideEventMetadata({ type: opts.type, counts, isCreate, from: opts.from })
    const ideEvent = {
      captured_at: capturedAt,
      command,
      cwd,
      exit_code: exitCode,
      duration_ms: durationMs,
      repo_name: repoName,
      branch,
      category: opts.type,
      metadata,
      source: opts.source ?? null,
      file_path: opts.file ?? null,
    }
    const dimensions = opts.file
      ? fileEventDimensions({
          context,
          filePath: opts.file,
          config,
          action: fileActionOfEvent({ category: opts.type, metadata }),
        })
      : eventDimensions(context)
    // Only a hook passes an agent session, so an agent's edit belongs to its conversation and an editor save to none
    insertEvent({
      ...ideEvent,
      dimensions,
      tickets: ticketsOf(ideEvent, dimensions, config),
      agentSession: opts.agentSession,
      merge: mergeRuleOf(opts),
    })
    refreshStacksOf([dimensions.project], config)
    return 'stored'
  }

  // ─── Shell event path ─────────────────────────────────────────────────────────
  const command = opts.command as string
  const dialect = opts.dialect ?? DEFAULT_DIALECT

  // 1. Filter noise commands
  if (shouldFilter(command, config.capture.ignore, dialect)) return 'filtered'

  // 2. Redact sensitive patterns — before the duplicate check, which compares what is stored
  const safeCommand = redact(command, config.redact.extra)
  const storedCommand = boundedCommand(safeCommand, dialect)
  // One time for the event, the duplicate test and the end of an AI session's commit range, so they always agree: the
  // record's own for a command imported later
  const capturedAt = opts.capturedAt ?? new Date()

  // 3. Deduplicate: same command + same cwd within 5 seconds
  // A row from a source this one merges with isn't a duplicate to drop: the merge below gives it this event's source
  const merge = mergeRuleOf(opts)
  const last = getLastEvent()
  const isMergeable = merge !== undefined && canMergeAcrossSources(merge, opts.source ?? null, last?.source ?? null)
  if (!isMergeable && isDuplicate(storedCommand, cwd, last ?? undefined, undefined, capturedAt.getTime())) {
    return 'duplicate'
  }

  // 4. Normalize to typed event — first, because the repo depends on which step did the work
  // A script the project defines (`npm run lint`) is what its `package.json` says it runs (WOR-202); nothing is read for
  // any other command
  const {
    category,
    metadata: normalizedMetadata,
    matchedStep,
  } = normalizeCommand(safeCommand, {
    resolver: packageScriptResolver({ cwd, home: os.homedir() }),
    dialect,
  })

  if (category === 'ai_session' && config.capture.aiTools === false) return 'filtered'

  // 5. Extract git context from where the work happened — `git -C ../web commit` belongs to web, not here — named
  // exactly as the IDE path, notes and `context` name it
  const workDirectory = effectiveDirectory({ matchedStep: matchedStep ?? safeCommand, cwd, dialect })
  // `git -C <excluded> …` run from elsewhere worked in the excluded folder
  if (workDirectory !== cwd && isExcluded({ cwd: workDirectory }, config.capture.excludePaths)) {
    return 'excluded'
  }
  const repoContextOf = opts.repoContext ?? ((directory: string) => getRepoContext(directory, config))
  const liveContext = repoContextOf(workDirectory)
  // The record's branch wins, for the event's dimensions and ticket keys as well as its column
  const context = opts.branch === undefined ? liveContext : { ...liveContext, branch: opts.branch }
  const attribution = attributionOf({ agentSession: opts.agentSession, context, command: safeCommand, config, dialect })
  if (attribution.kind === 'excluded') return 'excluded'
  const { repoName, branch } = context
  const metadata: Record<string, unknown> = {
    ...withMessageFromFile(normalizedMetadata, workDirectory, config.redact.extra),
    ...(opts.intent ? { intent: opts.intent } : {}),
    ...dialectMetadata(dialect),
  }

  // Hint passthrough: preserve context for unrecognised commands so the AI can describe them
  if (category === 'other') {
    const firstToken = safeCommand.trim().split(/\s+/)[0]
    if (firstToken) metadata.tool = firstToken
    metadata.hint = commandHint(storedCommand)
  }

  // 6. For ai_session events, enrich metadata
  if (category === 'ai_session') {
    // 6a. Commits made during the session
    const commits = sessionCommits({ gitBefore: opts.gitBefore, durationMs, capturedAt, workDirectory })
    if (commits.length > 0) metadata.commits = commits.map((subject) => redact(subject, config.redact.extra))

    // 6b. Last user prompt from history file (e.g. Aider)
    if (config.capture.includeAiderPrompt !== false) {
      const toolEntry = loadAIToolRegistry().find((entry) => entry.tool === metadata.tool)
      if (toolEntry?.contextSource === 'history-file') {
        const prompt = readLastAiderPrompt(cwd, config.redact.extra)
        if (prompt) metadata.prompt = prompt
      }
    }
  }

  // 7. Persist — a commit a source can't report on is checked against HEAD, after the command has run
  const storedExitCode = opts.verifyCommit
    ? exitCodeAfterCommitCheck({
        exitCode,
        category,
        metadata,
        headSubject: redactedHeadSubject(category, workDirectory, config.redact.extra),
      })
    : exitCode
  const shellEvent = {
    captured_at: capturedAt.toISOString(),
    command: storedCommand,
    cwd,
    exit_code: storedExitCode,
    duration_ms: durationMs,
    repo_name: repoName,
    branch,
    category,
    metadata: Object.keys(metadata).length > 0 ? JSON.stringify(metadata) : null,
    source: opts.source ?? null,
    file_path: null,
  }
  const files = commandFileLinks({ command: safeCommand, cwd, exitCode: storedExitCode, context, config, dialect })
  const dimensions = { ...eventDimensions(context), files }
  insertEvent({
    ...shellEvent,
    dimensions,
    ...(attribution.kind === 'project' ? { attributedProject: attribution.project } : {}),
    tickets: ticketsOf(shellEvent, dimensions, config),
    agentSession: opts.agentSession,
    merge,
  })
  refreshStacksOf([dimensions.project, attribution.kind === 'project' ? attribution.project : null], config)
  return 'stored'
}
