// A day's session as a story: notes first, then what was done on each branch — commits, then outcomes, then what
// shipped and how you moved between branches — and the agent and editor activity in one closing line. Nothing is
// cut or folded: every commit and every move is told, so the story is a full record you can retrace. Pure.
import { formatSessionHeading } from '../../../summary/heading'
import { agentWorkOf, editorSavesOf, isAgentEvent } from './agents'
import { changedFilesOf, describeChangedFiles, describeCommitSize } from './changes'
import { latestRecapOf, shortRecap } from './recap'
import { STORY_BUILD_WORDING, STORY_TEST_WORDING } from './constants'
import {
  describeDependencies,
  describeNotes,
  describePushes,
  describeReleases,
  includedEvents,
  outcomeOf,
} from './describe'
import { describeBranchMoves } from './branch-moves'
import { branchKeysOf, branchOrderOf } from './event-branches'
import { describeIntents } from './intents'
import { describeReads } from './reads'
import { describeScripts } from './scripts'
import { topicOf } from './topic'
import { turnRecapsOf } from './turn-recaps'
import { eventsOf, pluralize, toBulletList } from './utils'
import type { AgentSessionPayload, EventPayload, SessionPayload } from '../../types'
import type { StoryCommit } from '../../../summary/story-commits'
import type { OutcomeWording } from './types'

/** One branch's share of a session: its events, the commits made on it and the branch moves that happened on it. */
export interface BranchGroup {
  branch: string | null
  events: EventPayload[]
  commits: StoryCommit[]
  /** Branch moves (a branch created, a stash moved, a rebase, a discard) that happened on this branch */
  moves: string[]
  /** The agent conversations this branch's events came from, with their recaps */
  agentSessions: AgentSessionPayload[]
}

interface BranchBullets {
  branch: string | null
  bullets: string[]
}

/** The session's agent conversations that these events came from. */
function agentSessionsOf(session: SessionPayload, events: EventPayload[]): AgentSessionPayload[] {
  const ids = new Set(events.flatMap((event) => event.agentSessionId ?? []))
  return (session.agentSessions ?? []).filter((agentSession) => ids.has(agentSession.id))
}

/**
 * The session's events, commits and branch moves, by branch in the order first seen. An event with no branch
 * (outside a repo, a detached HEAD) stays with the branch before it; a commit or move on no known branch goes to the
 * first. Moves are read from every event, whatever the summary leaves out.
 */
function groupByBranch(session: SessionPayload, events: EventPayload[]): BranchGroup[] {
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
  for (const move of describeBranchMoves(session.events)) groupOf(move.branch)?.moves.push(move.line)
  return [...groups.values()]
}

/** How the runs turned out, without counting them: "Tests now passing", not "Ran tests (20 runs)". */
function describeResult(events: EventPayload[], wording: OutcomeWording): string | null {
  const outcome = outcomeOf(eventsOf(events, wording.category))
  return outcome === null ? null : wording[outcome]
}

/**
 * "Committed: fix(db): keep a day (385100a, 5 files, +86 −31)"; the hash only when git returned the commit, the size only
 * when git told it, and no parenthesis when neither is known.
 */
function describeCommit(commit: StoryCommit): string {
  const details = [commit.hash, commit.size === undefined ? null : describeCommitSize(commit.size)].filter(
    (detail): detail is string => detail !== null
  )
  return `Committed: ${commit.subject}${details.length === 0 ? '' : ` (${details.join(', ')})`}`
}

/**
 * What was done on one branch, most telling first: commits, then scripts that ran after them (the day's story tells
 * them, the week doesn't), outcomes, releases and pushes, then branch moves.
 */
function branchBullets(group: BranchGroup, scriptsLine: string | null = null): string[] {
  return [
    ...group.commits.map(describeCommit),
    scriptsLine,
    describeChangedFiles(group.events),
    describeResult(group.events, STORY_TEST_WORDING),
    describeResult(group.events, STORY_BUILD_WORDING),
    ...describeDependencies(group.events, { withRunCount: false }),
    describeReleases(group.events),
    describePushes(group.events),
    ...group.moves,
  ].filter((bullet): bullet is string => bullet !== null)
}

/**
 * "With Claude Code: added branch-move reading (2 sessions, 14 files changed)" when an agent session left a recap,
 * else "With Claude Code (2 sessions)". Agents are read from every event (`allEvents`), excluded categories too.
 */
function describeAgentPart(allEvents: EventPayload[], agentSessions: AgentSessionPayload[]): string | null {
  const work = agentWorkOf(allEvents)
  if (work === null) return null
  const sessionCount = pluralize(work.sessionIds.size, 'session')
  const recap = latestRecapOf(agentSessions.filter((agentSession) => work.sessionIds.has(agentSession.id)))
  if (recap === null) return `With ${work.names}${work.sessionIds.size > 0 ? ` (${sessionCount})` : ''}`
  const files = changedFilesOf(allEvents.filter(isAgentEvent))?.total.files ?? 0
  const counts = [
    work.sessionIds.size > 0 ? sessionCount : null,
    files > 0 ? `${pluralize(files, 'file')} changed` : null,
  ].filter((count): count is string => count !== null)
  return `With ${work.names}: ${shortRecap(recap)}${counts.length > 0 ? ` (${counts.join(', ')})` : ''}`
}

/** "With Claude Code (2 sessions) · 3 file saves in the editor" — how, not what, so it comes last. */
function describeActivityLine(
  allEvents: EventPayload[],
  events: EventPayload[],
  agentSessions: AgentSessionPayload[]
): string | null {
  // An agent's edits aren't saves in the editor: they're the agent's work, which the agent part names
  const saves = editorSavesOf(events).length
  const parts = [
    describeAgentPart(allEvents, agentSessions),
    saves > 0 ? `${pluralize(saves, 'file save')} in the editor` : null,
  ].filter((part): part is string => part !== null)
  return parts.length > 0 ? parts.join(' · ') : null
}

/**
 * A session with nothing to tell but activity says so plainly — the heading already says where and how long — or, when
 * the agent said what its commands were for, what it said it was doing. Every event counts, the categories the story
 * leaves out by default (`exploring`, `linting`) too: a block that has nothing else to tell is made of exactly those.
 */
function describeQuietSession(session: SessionPayload, events: EventPayload[]): string {
  const ranCommands = session.events.some((event) => event.category !== 'code_edit' && event.category !== 'note')
  const hasOnlySaves = !ranCommands && eventsOf(events, 'code_edit').length > 0
  return hasOnlySaves ? 'Edited files' : (describeIntents(session.events) ?? 'Explored and ran commands')
}

function branchLines(groups: BranchBullets[], isMultiBranch: boolean): string[] {
  return groups.flatMap((group) => {
    const bullets = toBulletList(group.bullets).split('\n')
    return isMultiBranch && group.branch !== null ? [`On ${group.branch}:`, ...bullets] : bullets
  })
}

/** What a branch's every event says that its included events don't: what was read, and the scripts that ran. */
interface BranchContext {
  reads: string | null
  scripts: string | null
  /** The recaps of the agent's turns made on the branch, oldest first, as lines */
  recaps: string[]
}

/**
 * What each branch read and what scripts ran on it, from every event: reads are `exploring` and a script may be filed
 * under a category the story leaves out, so neither is in the included events.
 */
function contextByBranch(
  session: SessionPayload,
  recapsByBranch: Map<string | null, string[]>
): Map<string | null, BranchContext> {
  return new Map(
    branchGroupsOf(session).map((group) => [
      group.branch,
      {
        reads: describeReads(group.events),
        scripts: describeScripts(group.events, group.commits),
        recaps: recapsByBranch.get(group.branch) ?? [],
      },
    ])
  )
}

/**
 * A branch's bullets with what it was about and what it read in front, and the agent's recaps of its turns last: the
 * topic from its ticket and slug, but only for a branch no commit names the work of and that has something else to tell
 * — it never stands alone.
 */
function bulletsWithContext(group: BranchGroup, context: BranchContext | undefined): string[] {
  const bullets = [
    ...(context?.reads ? [context.reads] : []),
    ...branchBullets(group, context?.scripts ?? null),
    ...(context?.recaps ?? []),
  ]
  const topic = group.commits.length === 0 && bullets.length > 0 ? topicOf(group.branch) : null
  return topic === null ? bullets : [topic, ...bullets]
}

/** The story's lines under the heading: `- ` bullets, plain `On <branch>:` lines and a plain activity line. */
export function storyLines(session: SessionPayload, includeCategories: string[] = []): string[] {
  const events = includedEvents(session.events, includeCategories)
  const notes = describeNotes(events)
  const recaps = turnRecapsOf(session)
  const contexts = contextByBranch(session, recaps.byBranch)
  const groups = groupByBranch(session, events)
    .map((group) => ({ branch: group.branch, bullets: bulletsWithContext(group, contexts.get(group.branch)) }))
    .filter((group) => group.bullets.length > 0)
  // A recap told under its branch isn't told again in the closing line
  const closingSessions = (session.agentSessions ?? []).map((agentSession) =>
    recaps.toldSessionIds.has(agentSession.id) ? { ...agentSession, recap: null } : agentSession
  )
  const activityLine = describeActivityLine(session.events, events, closingSessions)
  const closing = activityLine === null ? [] : [activityLine]

  if (notes.length === 0 && groups.length === 0) {
    return [`- ${describeQuietSession(session, events)}`, ...closing]
  }
  const noteLines = notes.length > 0 ? toBulletList(notes).split('\n') : []
  return [...noteLines, ...branchLines(groups, session.branches.length > 1), ...closing]
}

/**
 * A session's finished summary, heading included — the one renderer `summary`, `export` and `context` share, so
 * every consumer (the terminal, Slack, the VS Code tab and tooltip) gets the same `## `, `- ` and plain lines.
 */
export function renderSessionStory(session: SessionPayload, includeCategories: string[] = []): string {
  return [formatSessionHeading(session), ...storyLines(session, includeCategories)].join('\n')
}

/**
 * A session's branches with what happened on each — every event, included or not, so a branch's activity can be
 * counted like a day's. The week splits each thread this way before merging its branches across days, so a thread's
 * events with no branch stay with that thread's branch.
 */
export function branchGroupsOf(session: SessionPayload): BranchGroup[] {
  return groupByBranch(session, session.events)
}

/** What one branch's story says: its notes, then what was done on it, and how — told like a day's branch. */
export function storyOfBranch(
  group: BranchGroup,
  includeCategories: string[] = []
): { bullets: string[]; activity: string | null } {
  const events = includedEvents(group.events, includeCategories)
  return {
    bullets: [...describeNotes(events), ...branchBullets({ ...group, events })],
    activity: describeActivityLine(group.events, events, group.agentSessions),
  }
}
