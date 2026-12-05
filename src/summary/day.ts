// A day's summary, the way `summary` and `export` both tell it: a section per project thread, each followed by the
// projects worked alongside it, then the day's time worked. The command decides whose words (WOR-177): the template's
// story for every thread, or the saved agent summaries only, and never the two in one output.
import { withFreshness, type AgentSummary } from './agent-freshness'
import { formatSessionHeading } from './heading'
import { DAY_GIT_BUDGET_MS, lookupDayCommits } from './day-commits'
import { locationContextFrom, threadRepoCwd, threadToPayload } from './payload'
import { createReadResolver } from './read-resolver'
import { pickSavedSummary } from './store'
import { summariesOfThread, type BlockEvent } from './anchors'
import { toActiveMinutes } from '../sessions/blocks'
import { formatDuration } from '../utils/format'
import type { AIProvider, SessionPayload } from '../ai/types'
import type { WorkscribeConfig } from '../config'
import type { DayBlock, DayThread } from '../db/day-threads'
import type { GitCommit } from './git-commits'

const ALONGSIDE_LABEL = 'Alongside:'
const STARTED_IN_LABEL = 'Started in:'
const TIME_WORKED_LABEL = 'Time worked:'

export interface RenderDayOptions {
  date: string
  /** The day's blocks and threads, as `loadDayThreads` reads them */
  blocks: DayBlock[]
  config: WorkscribeConfig
  /** What writes the template's story */
  provider: AIProvider
  /** Whose words every thread is told in: the template's (the default) or the saved agent summaries' */
  source?: SummarySource
}

export type SummarySource = 'template' | 'agent'

/** What `--agent` says for a thread that has no saved summary: its heading, never the template's story. */
export const NO_AGENT_SUMMARY = 'No agent summary saved for this session.'

/** A thread's section when it has no agent summary to show. */
export function noAgentSection(heading: string): string {
  return `${heading}\n${NO_AGENT_SUMMARY}`
}

export interface RenderedDay {
  /** Per thread, in block order */
  sessionPayloads: SessionPayload[]
  /** Whose words the sections are told in */
  source: SummarySource
  /** Per thread: the agent summary saved for it, whichever source is shown, with the work after it; null where none */
  saved: (AgentSummary | null)[]
  /** Per thread: its finished text, heading included */
  summaries: string[]
  /** Every thread's text with the projects alongside it, separated by a blank line, then the day's time worked */
  fullSummary: string
  /** Whether the template told the threads — the left-out events footer only applies then */
  needsGeneration: boolean
  /** Time worked: the blocks' active minutes — never the sum of the threads' */
  activeMinutes: number
}

/** The block's events in grouping order, each with its thread — what `findSummaryThread` reads. */
function blockEventsOf(block: DayBlock): BlockEvent[] {
  return block.threads
    .flatMap((thread) => thread.events.map((event) => ({ event, threadId: thread.id })))
    .sort(
      (first, second) =>
        first.event.captured_at.localeCompare(second.event.captured_at) || first.event.id - second.event.id
    )
    .map(({ event, threadId }) => ({ id: event.id, threadId }))
}

/** Each thread's best saved summary in `summary`, with the work after it, in block order. */
function savedSummariesOf(blocks: DayBlock[]): (AgentSummary | null)[] {
  return blocks.flatMap((block) => {
    const attachable = { threads: block.threads, events: blockEventsOf(block) }
    return block.threads.map((thread) =>
      withFreshness(pickSavedSummary(summariesOfThread(thread.id, attachable, block.summaries)), thread.events)
    )
  })
}

/** git's commits for the threads, within one budget for the run, in the threads' order. */
function gitCommitsFor(threads: DayThread[]): (GitCommit[] | null)[] {
  const windows = threads.map((thread) => ({
    cwd: threadRepoCwd(thread),
    startedAt: thread.startedAt,
    endedAt: thread.endedAt,
  }))
  return lookupDayCommits(windows, { budgetMs: DAY_GIT_BUDGET_MS })
}

/** The section with what it adds under it, told or saved alike: where its sessions started, then who worked alongside. */
function withNotes(
  text: string,
  { startedIn = [], alongside = [] }: Pick<SessionPayload, 'startedIn' | 'alongside'>
): string {
  const lines = [
    ...(startedIn.length === 0 ? [] : [`${STARTED_IN_LABEL} ${startedIn.join(', ')}`]),
    ...(alongside.length === 0 ? [] : [`${ALONGSIDE_LABEL} ${alongside.join(', ')}`]),
  ]
  return [text, ...lines].join('\n')
}

/** The sections, each with the projects alongside it, then the time worked: `label` says whose, for a scoped view. */
export function joinDay(
  summaries: string[],
  sessionPayloads: SessionPayload[],
  activeMinutes: number,
  label = TIME_WORKED_LABEL
): string {
  const sections = summaries.map((text, index) => withNotes(text, sessionPayloads[index]))
  return [...sections, `${label} ${formatDuration(activeMinutes)}`].join('\n\n')
}

/** Each thread's summary for the day. Throws when the writer fails, so the command can say so and stop. */
export async function renderDay({
  date,
  blocks,
  config,
  provider,
  source = 'template',
}: RenderDayOptions): Promise<RenderedDay> {
  const threads = blocks.flatMap((block) => block.threads.map((thread) => ({ thread, block })))
  const saved = savedSummariesOf(blocks)
  const isTemplate = source === 'template'
  // The agent's words are shown as saved: git is asked nothing, and no read is looked up, for a story nobody tells
  const gitCommits = isTemplate ? gitCommitsFor(threads.map(({ thread }) => thread)) : threads.map(() => null)
  const context = locationContextFrom(config)
  // One budget covers the day's questions to git about what was read. The week and `context` leave reads out.
  const readPaths = createReadResolver()
  const sessionPayloads = threads.map(({ thread, block }, index) =>
    threadToPayload(thread, block, {
      context,
      gitCommits: gitCommits[index],
      ...(isTemplate ? { readPaths } : {}),
    })
  )

  const summaries: string[] = []
  for (const [index, sessionPayload] of sessionPayloads.entries()) {
    if (isTemplate) {
      // The writer returns the thread's finished story, heading included
      summaries.push((await provider.summarize({ date, sessions: [sessionPayload] })).trim())
      continue
    }
    const agentSummary = saved[index]
    summaries.push(agentSummary ? agentSummary.text : noAgentSection(formatSessionHeading(sessionPayload)))
  }
  const activeMinutes = blocks.reduce((total, block) => total + toActiveMinutes(block.activeSlots), 0)
  return {
    source,
    sessionPayloads,
    saved,
    summaries,
    fullSummary: joinDay(summaries, sessionPayloads, activeMinutes),
    needsGeneration: isTemplate,
    activeMinutes,
  }
}
