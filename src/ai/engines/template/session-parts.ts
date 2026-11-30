// What one branch's work was, told part by part: each coding-agent session and the developer ("You") get the lines for
// what they did themselves — what was read, commits, the files changed, outcomes, branch moves and the agent's recaps.
// Pure.
import { STORY_BUILD_WORDING, STORY_TEST_WORDING } from './constants'
import { ownerKeyOf, YOU_KEY, YOU_LABEL } from './agent-label'
import { describeFileLines, describeCommitSize } from './changes'
import { describeDependencies, describePushes, describeReleases, outcomeOf } from './describe'
import { describeReads } from './reads'
import { describeScripts } from './scripts'
import { eventsOf } from './utils'
import type { StoryCommit } from '../../../summary/story-commits'
import type { EventPayload } from '../../types'
import type { OutcomeWording } from './types'

const UNKNOWN_AGENT_LABEL = 'An agent'

/** A branch move or other line, and the event that made it — null when no event did (a stash nobody restored). */
export interface BranchMove {
  line: string
  event: EventPayload | null
}

/** One doer's lines for a branch: a label ("Claude Code (7e40d9)", "You") and its bullets, in the order told. */
export interface StoryPart {
  label: string
  bullets: string[]
}

/** Everything known of one branch's work in a stretch of time, for `partsOf`. */
export interface BranchWork {
  /** Every event on the branch: reads and scripts may be filed under categories the story leaves out */
  all: EventPayload[]
  /** The events the story tells: those not in an excluded category */
  included: EventPayload[]
  commits: StoryCommit[]
  moves: BranchMove[]
  /** Each agent session's recap lines on this branch, by owner key, oldest first */
  recaps: Map<string, string[]>
  /** The label of each owner key (`partLabelsOf`) */
  labels: Map<string, string>
}

/** "Committed: fix(db): keep a day (385100a, 5 files, +86 −31)"; the hash and size only when git told them. */
export function describeCommit(commit: StoryCommit): string {
  const size = commit.size === undefined ? null : describeCommitSize(commit.size)
  const details = [commit.hash, size].filter((detail): detail is string => detail !== null)
  const told = details.length === 0 ? '' : ` (${details.join(', ')})`
  return `Committed: ${commit.subject}${told}`
}

/** How the runs turned out, without counting them: "Tests now passing", not "Ran tests (20 runs)". */
function describeResult(events: EventPayload[], wording: OutcomeWording): string | null {
  const outcome = outcomeOf(eventsOf(events, wording.category))
  return outcome === null ? null : wording[outcome]
}

/** Who made a move: the doer of the event behind it, or you for a stash nobody restored. */
function moveOwnerKeyOf({ event }: BranchMove): string {
  return event === null ? YOU_KEY : ownerKeyOf(event)
}

/** The owner keys that did something in this work: agents in the order they started, then "You". */
function ownerKeysOf(work: BranchWork): string[] {
  const keys = new Set<string>([
    ...work.all.map(ownerKeyOf),
    ...work.commits.map(ownerKeyOf),
    ...work.moves.map(moveOwnerKeyOf),
    ...work.recaps.keys(),
  ])
  return [...keys].sort((first, second) => Number(first === YOU_KEY) - Number(second === YOU_KEY))
}

function bulletsOf(work: BranchWork, key: string): string[] {
  const isOwn = (doer: Parameters<typeof ownerKeyOf>[0]): boolean => ownerKeyOf(doer) === key
  const all = work.all.filter(isOwn)
  const included = work.included.filter(isOwn)
  return [
    describeReads(all),
    ...work.commits.filter(isOwn).map(describeCommit),
    ...describeFileLines(included),
    describeScripts(all, work.commits),
    describeResult(included, STORY_TEST_WORDING),
    describeResult(included, STORY_BUILD_WORDING),
    ...describeDependencies(included, { withRunCount: false }),
    describeReleases(included),
    describePushes(included),
    ...work.moves.filter((move) => moveOwnerKeyOf(move) === key).map(({ line }) => line),
    ...(work.recaps.get(key) ?? []),
  ].filter((bullet): bullet is string => bullet !== null)
}

/** A part whose doer no label was made for: you, or an agent the story knows only from something it left. */
function labelOfUnknown(key: string): string {
  return key === YOU_KEY ? YOU_LABEL : UNKNOWN_AGENT_LABEL
}

/** The branch's parts, those with something to tell only. */
export function partsOf(work: BranchWork): StoryPart[] {
  return ownerKeysOf(work).flatMap((key) => {
    const bullets = bulletsOf(work, key)
    return bullets.length === 0 ? [] : [{ label: work.labels.get(key) ?? labelOfUnknown(key), bullets }]
  })
}
