// A day's session as a story, by branch and then by who did the work: a `### branch` block per branch, and in it a part
// for each coding-agent session and for you, with what that doer read, committed, changed and ran. Notes come first.
// Nothing is cut or folded: every commit, file and move is told, so the story is a full record you can retrace. Pure.
import { formatSessionHeading } from '../../../summary/heading'
import { FILE_DELETE_CATEGORY, FILE_RENAME_CATEGORY } from '../../../db/dimensions'
import { partLabelsOf } from './agent-label'
import { describeEventMoves } from './branch-moves'
import { branchKeysOf, branchOrderOf } from './event-branches'
import { describeNotes, includedEvents } from './describe'
import { describeIntents } from './intents'
import { partsOf, type BranchMove, type StoryPart } from './session-parts'
import { topicOf } from './topic'
import { latestRecapsByOwner, turnRecapsOf } from './turn-recaps'
import { eventsOf, toBulletList } from './utils'
import type { AgentSessionPayload, EventPayload, SessionPayload } from '../../types'
import type { StoryCommit } from '../../../summary/story-commits'

/** One branch's share of a session: its events, the commits made on it and the branch moves that happened on it. */
export interface BranchGroup {
  branch: string | null
  events: EventPayload[]
  commits: StoryCommit[]
  /** Branch moves (a branch created, a stash moved, a rebase, a discard) that happened on this branch */
  moves: BranchMove[]
  /** The agent conversations this branch's events came from, with their recaps */
  agentSessions: AgentSessionPayload[]
}

/** The session's agent conversations that these events came from. */
function agentSessionsOf(session: SessionPayload, events: EventPayload[]): AgentSessionPayload[] {
  const ids = new Set(events.flatMap((event) => event.agentSessionId ?? []))
  return (session.agentSessions ?? []).filter((agentSession) => ids.has(agentSession.id))
}

/**
 * Splits a session's events into its branches, in the order first seen. An event with no branch of its own
 * (outside a repo, a detached HEAD) stays with the branch before it; a commit or move on no known branch goes to the
 * first. Moves are read from every event, whatever the summary leaves out, each with the event that made it.
 */
export function groupByBranch(session: SessionPayload, events: EventPayload[]): BranchGroup[] {
  const order = branchOrderOf(session)
  const groups = new Map<string | null, BranchGroup>(
    order.map((branch) => [branch, { branch, events: [], commits: [], moves: [], agentSessions: [] }])
  )
  const groupOf = (branch: string | null): BranchGroup | undefined =>
    groups.get(branch !== null && groups.has(branch) ? branch : order[0])
  const branchOf = branchKeysOf(order, events)
  for (const [index, event] of events.entries()) groups.get(branchOf[index])?.events.push(event)
  for (const group of groups.values()) group.agentSessions = agentSessionsOf(session, group.events)
  for (const commit of session.commits) groupOf(commit.branch)?.commits.push(commit)
  const { perEvent, leftStashed } = describeEventMoves(session.events)
  for (const [index, moves] of perEvent.entries()) {
    for (const move of moves) groupOf(move.branch)?.moves.push({ line: move.line, event: session.events[index] })
  }
  for (const move of leftStashed) groupOf(move.branch)?.moves.push({ line: move.line, event: null })
  return [...groups.values()]
}

// The events that are not commands the person or agent ran: an edit, a note, and a file deleted or renamed (WOR-175)
const NOT_COMMANDS: ReadonlySet<string> = new Set(['code_edit', 'note', FILE_DELETE_CATEGORY, FILE_RENAME_CATEGORY])

/**
 * A session with nothing to tell but activity says so plainly — the heading already says where — or, when the agent
 * said what its commands were for, what it said it was doing. Every event counts, the categories the story leaves out by
 * default (`exploring`, `linting`) too: a block that has nothing else to tell is made of exactly those.
 */
function describeQuietSession(session: SessionPayload, events: EventPayload[]): string {
  const ranCommands = session.events.some((event) => !NOT_COMMANDS.has(event.category))
  const hasOnlySaves = !ranCommands && eventsOf(events, 'code_edit').length > 0
  return hasOnlySaves ? 'Edited files' : (describeIntents(session.events) ?? 'Explored and ran commands')
}

/** A part as lines: its label, then its bullets. */
export function partLines(part: StoryPart): string[] {
  return [`${part.label}:`, ...toBulletList(part.bullets).split('\n')]
}

/** A branch's block: its `### ` line (none outside a branch), what it was about, then each part. */
function branchBlock(group: BranchGroup, parts: StoryPart[]): string[] {
  const topic = group.commits.length === 0 ? topicOf(group.branch) : null
  return [
    ...(group.branch === null ? [] : [`### ${group.branch}`]),
    ...(topic === null ? [] : [`- ${topic}`]),
    ...parts.flatMap(partLines),
  ]
}

/**
 * The story's lines under the heading: the notes as `- ` bullets, then a `### branch` line per branch and under it each
 * part's plain `Label:` line with its `- ` bullets.
 */
export function storyLines(session: SessionPayload, includeCategories: string[] = []): string[] {
  const events = includedEvents(session.events, includeCategories)
  const isTold = new Set(events)
  const notes = describeNotes(events)
  const labels = partLabelsOf(session.events, session.agentSessions ?? [], session.commits)
  const recaps = turnRecapsOf(session)
  const branches = groupByBranch(session, session.events).flatMap((group) => {
    const parts = partsOf({
      all: group.events,
      included: group.events.filter((event) => isTold.has(event)),
      commits: group.commits,
      moves: group.moves,
      recaps: latestRecapsByOwner(recaps.get(group.branch) ?? []),
      labels,
    })
    return parts.length === 0 ? [] : [branchBlock(group, parts)]
  })

  if (notes.length === 0 && branches.length === 0) return [`- ${describeQuietSession(session, events)}`]
  const noteLines = notes.length > 0 ? toBulletList(notes).split('\n') : []
  return [...noteLines, ...branches.flat()]
}

/**
 * A session's finished summary, heading included — the one renderer `summary`, `export` and `context` share, so
 * every consumer (the terminal, Slack, the VS Code tab and tooltip) gets the same `## `, `### `, `- ` and plain lines.
 */
export function renderSessionStory(session: SessionPayload, includeCategories: string[] = []): string {
  return [formatSessionHeading(session), ...storyLines(session, includeCategories)].join('\n')
}

/**
 * A session's branches with what happened on each — every event, included or not, so a branch's activity can be told
 * like a day's. The week splits each thread this way before merging its branches across days, so a thread's events with
 * no branch stay with that thread's branch.
 */
export function branchGroupsOf(session: SessionPayload): BranchGroup[] {
  return groupByBranch(session, session.events)
}
