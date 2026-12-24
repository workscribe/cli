import path from 'path'
import { Command } from 'commander'
import chalk from 'chalk'
import { getRepoContext } from '../capture/git'
import { currentDirectory } from '../utils/working-directory'
import { readConfig } from '../config'
import { formatDuration, timeAgo } from '../utils/format'
import { log } from '../utils/logger'
import { isUninstalled } from '../utils/uninstalled'
import { getFileDetails, type FileSpan } from './context-file'
import { lookUpFileThread, lookUpProjectThread } from './context-threads'
import { threadViewOf, type ContextView, type WorkSpan } from './context-view'
import { staleAgentNotesOf } from './day-notes'
import { NO_AGENT_SUMMARY } from '../summary/day'
import type { FileDetails } from '../summary/file-details'
import type { ThreadContext } from '../summary/thread-context'

/**
 * The version of the `context --json` document. 2: `summary` is always the template's story (WOR-177), where it was the
 * saved summary when one existed, and the saved one moved to `agentSummary`.
 */
export const CONTEXT_SCHEMA_VERSION = 2

export interface SessionContextJson extends WorkSpan {
  timeAgo: string
  /** The template's story of the thread; the saved agent summary is `agentSummary` */
  summary: string | null
  /** The agent summary saved for the thread (whatever `--agent` says), or null */
  agentSummary: string | null
  schemaVersion: number
  // Added after the first fields; an answer always has them now (before WOR-151 an old session's answer had null)
  thread: ThreadContext['thread']
  block: ThreadContext['block']
  alongside: ThreadContext['alongside']
}

function toContextJson(view: ContextView): SessionContextJson {
  return {
    repoName: view.repoName,
    date: view.date,
    startedAt: view.startedAt,
    endedAt: view.endedAt,
    timeAgo: timeAgo(view.startedAt),
    durationMinutes: view.durationMinutes,
    branch: view.branch,
    eventCount: view.eventCount,
    summary: view.summary,
    agentSummary: view.agentSummary?.text ?? null,
    schemaVersion: CONTEXT_SCHEMA_VERSION,
    thread: view.threaded.thread,
    block: view.threaded.block,
    alongside: view.threaded.alongside,
  }
}

/** `context --file --json`: the answer, plus what it says about this file (`file` is null without saves of it). */
function toFileContextJson(view: ContextView, filePath: string): SessionContextJson & { file: FileDetails | null } {
  const span: FileSpan = {
    events: view.events,
    agentSessions: view.agentSessions,
    branch: view.branch,
    startedAt: view.startedAt,
    endedAt: view.endedAt,
  }
  const showRecaps = readConfig().capture.agentMessages === true
  return { ...toContextJson(view), file: getFileDetails(filePath, span, { showRecaps }) }
}

/** The text under the facts: the template's story, or with `--agent` the saved summary alone and what it leaves out. */
function summaryLinesOf(view: ContextView, isAgent: boolean): string[] {
  if (!isAgent) return view.summary.split('\n')
  const stale = staleAgentNotesOf([{ project: view.repoName, saved: view.agentSummary }]).map((note) => `(${note})`)
  return [...(view.agentSummary?.text ?? NO_AGENT_SUMMARY).split('\n'), ...(stale.length > 0 ? ['', ...stale] : [])]
}

function printContext(view: ContextView, heading: string, isAgent: boolean): void {
  log.plain('')
  log.plain(`  ${chalk.bold(heading)}: ${chalk.cyan(timeAgo(view.startedAt))}`)
  log.plain('')
  log.plain(`  Date     ${view.date}`)
  log.plain(`  Duration ${formatDuration(view.durationMinutes)}`)
  if (view.branch) log.plain(`  Branch   ${chalk.dim(view.branch)}`)
  log.plain(`  Events   ${view.eventCount}`)
  const alongside = view.threaded.alongside.map((other) => other.repoName ?? 'elsewhere')
  if (alongside.length > 0) log.plain(`  Alongside ${chalk.dim(alongside.join(', '))}`)

  log.plain('')
  for (const line of summaryLinesOf(view, isAgent)) {
    log.plain(`  ${line}`)
  }

  log.plain('')
}

function printNothing(isJson: boolean, message: string): void {
  if (isJson) log.plain(JSON.stringify(null))
  else log.plain(`  ${message}`)
}

interface ContextRunOptions {
  isJson: boolean
  isAgent: boolean
}

function runFileContext(file: string, { isJson, isAgent }: ContextRunOptions): void {
  const filePath = path.normalize(file)
  const answer = lookUpFileThread(filePath)
  if (!answer) {
    printNothing(isJson, `No recent work found touching ${filePath}`)
    return
  }
  const view = threadViewOf(answer)
  if (isJson) log.plain(JSON.stringify(toFileContextJson(view, filePath)))
  else printContext(view, `Last worked on ${path.basename(filePath)}`, isAgent)
}

function runRepoContext({ isJson, isAgent }: ContextRunOptions): void {
  const repo = getRepoContext(currentDirectory(), readConfig())
  if (!repo.repoName) {
    printNothing(isJson, 'Not in a git repository. Run workscribe context from a project directory.')
    return
  }
  const answer = repo.project ? lookUpProjectThread(repo.project.identity) : null
  if (!answer) {
    printNothing(isJson, `No recent work found for ${repo.repoName}`)
    return
  }
  const view = threadViewOf(answer)
  if (isJson) log.plain(JSON.stringify(toContextJson(view)))
  else printContext(view, `Last worked on ${repo.repoName}`, isAgent)
}

export function registerContext(program: Command): void {
  program
    .command('context')
    .description('Show the last work on the current repo')
    .option('--file <path>', 'narrow to the last work that touched this file')
    .option('--agent', 'show the agent summary saved for the thread instead of the template')
    .option('--json', 'output as JSON instead of formatted text — null when nothing is found')
    .action((opts) => {
      const run = { isJson: Boolean(opts.json), isAgent: Boolean(opts.agent) }
      // The editor calls this on its own, so it must not create the database again
      if (isUninstalled()) {
        if (run.isJson) console.log('null')
        else log.info('Workscribe is uninstalled. Run workscribe init to set it up again')
        return
      }
      if (opts.file) runFileContext(opts.file, run)
      else runRepoContext(run)
    })
}
