// The week, in both its layouts (pure). By project (the default): each project, then each of its branches, then each day
// worked on it with a date line where the day's work starts, then who did it — told like a day's story. Each thread is
// split by branch first and by day after, so a thread's events with no branch stay with that thread's branch.
// By day: the day-by-day digest, a few bullets a day taking turns across locations.
import { formatProjectHeading, UNKNOWN_LOCATION } from '../../../summary/heading'
import { describeProject } from '../../../summary/project-label'
import { formatWeekday, localDateOf } from '../../../utils/format'
import { ownerKeyOf, partLabelsOf, YOU_LABEL } from './agent-label'
import { MAX_DAY_BULLETS } from './constants'
import { countIncludedEvents, describeActivity, describeNotes, includedEvents } from './describe'
import { partsOf, type BranchMove, type StoryPart } from './session-parts'
import { groupByBranch, partLines, type BranchGroup } from './story'
import { latestRecapsByOwner, turnRecapsOf, type RecapLine } from './turn-recaps'
import { pluralize, toBulletList } from './utils'
import type { EventPayload, ProjectLabelPayloadFields, SessionPayload, WeekSummaryPayload } from '../../types'
import type { StoryCommit } from '../../../summary/story-commits'

const NO_BRANCH_LABEL = '(no branch)'
// A branch with nothing to tell but excluded activity still says it was worked on
const QUIET_BRANCH_BULLET = 'Explored and ran commands'

/** What one branch's work on one day was: the notes, then each doer's part. */
export interface DayOfBranch {
  date: string
  notes: string[]
  parts: StoryPart[]
}

export interface BranchWeek {
  /** Null for work on no branch */
  branch: string | null
  /** The local days it had activity, in order */
  days: DayOfBranch[]
}

export interface ProjectWeek {
  project: string
  /** The project's languages and kind of work, as in its day heading (WOR-173): `TypeScript, CLI`. Text only; not in `week --json` */
  label?: string
  branches: BranchWeek[]
}

export interface DayWeek {
  date: string
  bullets: string[]
}

/** The week as laid out: what `summary.format=json` prints after `weekStart` and `weekEnd`, and what's rendered. */
export type WeekLayoutData = { by: 'project'; projects: ProjectWeek[] } | { by: 'day'; days: DayWeek[] }

/** Everything a branch did on one day, gathered from the threads that worked on it. */
interface DayBucket {
  events: EventPayload[]
  commits: StoryCommit[]
  moves: BranchMove[]
  recaps: RecapLine[]
}

const emptyBucket = (): DayBucket => ({ events: [], commits: [], moves: [], recaps: [] })

interface ProjectAccumulator {
  project: string
  /** What the project's heading says of it, taken from its first session that has something to say */
  labelFields: ProjectLabelPayloadFields
  /** Every event of the week in the project, for the languages of the files changed */
  events: EventPayload[]
  /** Its branches, in the order first seen, each with its days */
  branches: Map<string | null, Map<string, DayBucket>>
}

/** The week groups by project identity; work outside any project (no id) by the folder it's named after. */
function projectKeyOf(session: SessionPayload): string {
  return session.projectId === undefined || session.projectId === null
    ? `name:${session.project ?? UNKNOWN_LOCATION}`
    : `id:${session.projectId}`
}

/**
 * A commit told twice: the same hash, or — for a captured commit git didn't return — the same subject at the same
 * time. Never by subject alone: two "wip" commits on different days are two commits.
 */
function commitKeyOf(commit: StoryCommit): string {
  return commit.hash ?? `${commit.subject}@${commit.committedAt}`
}

/** A thread's branch group, split by the local day of what happened. */
function bucketsOf(group: BranchGroup, recaps: RecapLine[], threadDate: string): Map<string, DayBucket> {
  const days = new Map<string, DayBucket>()
  const bucketOf = (date: string): DayBucket => {
    const bucket = days.get(date) ?? emptyBucket()
    days.set(date, bucket)
    return bucket
  }
  for (const event of group.events) bucketOf(localDateOf(event.capturedAt)).events.push(event)
  for (const commit of group.commits) {
    bucketOf(commit.committedAt === null ? threadDate : localDateOf(commit.committedAt)).commits.push(commit)
  }
  for (const move of group.moves) {
    bucketOf(move.event === null ? threadDate : localDateOf(move.event.capturedAt)).moves.push(move)
  }
  for (const recap of recaps) bucketOf(localDateOf(recap.capturedAt)).recaps.push(recap)
  return days
}

/** The commits not yet told: each once by its key, and one with no time once for the whole branch, not once a day. */
function newCommitsOf(known: Map<string, DayBucket>, date: string, commits: StoryCommit[]): StoryCommit[] {
  const buckets = [...known.values()]
  const told = new Set(buckets.flatMap((bucket) => bucket.commits.map(commitKeyOf)))
  const todays = new Set((known.get(date)?.commits ?? []).map(commitKeyOf))
  return commits.filter((commit) => {
    const key = commitKeyOf(commit)
    return commit.committedAt === null ? !told.has(key) : !todays.has(key)
  })
}

/** What a branch has so far with a thread's days added; neither is changed. */
function mergedDays(known: Map<string, DayBucket>, added: Map<string, DayBucket>): Map<string, DayBucket> {
  const merged = new Map(known)
  for (const [date, bucket] of added) {
    const earlier = merged.get(date) ?? emptyBucket()
    const commits = newCommitsOf(known, date, bucket.commits)
    merged.set(date, {
      events: [...earlier.events, ...bucket.events],
      commits: [
        ...earlier.commits,
        ...commits.filter(
          (commit, index) => commits.findIndex((other) => commitKeyOf(other) === commitKeyOf(commit)) === index
        ),
      ],
      moves: [...earlier.moves, ...bucket.moves],
      recaps: [...earlier.recaps, ...bucket.recaps],
    })
  }
  return merged
}

function toDayOfBranch(
  [date, bucket]: [string, DayBucket],
  labels: Map<string, string>,
  includeCategories: string[]
): DayOfBranch {
  const events = [...bucket.events].sort((first, second) => first.capturedAt.localeCompare(second.capturedAt))
  const included = includedEvents(events, includeCategories)
  return {
    date,
    notes: describeNotes(included),
    parts: partsOf({
      all: events,
      included,
      commits: bucket.commits,
      moves: bucket.moves,
      recaps: latestRecapsByOwner(bucket.recaps),
      labels,
    }),
  }
}

/** A branch whose days all had nothing to tell still says it was worked on, under whoever was first at it. */
function quietDayOf(days: Map<string, DayBucket>, labels: Map<string, string>): DayOfBranch[] {
  const [first] = [...days].sort(([firstDate], [secondDate]) => firstDate.localeCompare(secondDate))
  if (first === undefined) return []
  const [date, bucket] = first
  const label = bucket.events[0] === undefined ? undefined : labels.get(ownerKeyOf(bucket.events[0]))
  return [{ date, notes: [], parts: [{ label: label ?? YOU_LABEL, bullets: [QUIET_BRANCH_BULLET] }] }]
}

function toBranchWeek(
  branch: string | null,
  days: Map<string, DayBucket>,
  labels: Map<string, string>,
  includeCategories: string[]
): BranchWeek {
  const told = [...days]
    .sort(([firstDate], [secondDate]) => firstDate.localeCompare(secondDate))
    .map((entry) => toDayOfBranch(entry, labels, includeCategories))
    .filter((day) => day.notes.length > 0 || day.parts.length > 0)
  return { branch, days: told.length > 0 ? told : quietDayOf(days, labels) }
}

function labelFieldsOf(session: SessionPayload): ProjectLabelPayloadFields {
  const { kindOfWork, languages, languagesCorrected } = session
  return {
    ...(kindOfWork === undefined ? {} : { kindOfWork }),
    ...(languages === undefined ? {} : { languages }),
    ...(languagesCorrected === undefined ? {} : { languagesCorrected }),
  }
}

/** `{ label }` for a project that has languages or a kind of work to tell, else nothing, so its entry is as it was. */
function labelOf({ labelFields, events }: ProjectAccumulator): { label?: string } {
  const label = describeProject({ ...labelFields, events })
  return label === null ? {} : { label }
}

/** Each project of the week, in the order of its first activity, with its branches in the order first seen. */
export function weekByProject(payload: WeekSummaryPayload, includeCategories: string[] = []): ProjectWeek[] {
  const sessions = payload.days.flatMap((day) => day.sessions.map((session) => ({ session, date: day.date })))
  const labels = partLabelsOf(
    sessions.flatMap(({ session }) => session.events),
    sessions.flatMap(({ session }) => session.agentSessions ?? []),
    sessions.flatMap(({ session }) => session.commits)
  )
  const projects = new Map<string, ProjectAccumulator>()
  for (const { session, date } of sessions) {
    const key = projectKeyOf(session)
    const project: ProjectAccumulator = projects.get(key) ?? {
      project: session.project ?? UNKNOWN_LOCATION,
      labelFields: {},
      events: [],
      branches: new Map(),
    }
    projects.set(key, project)
    for (const event of session.events) project.events.push(event)
    if (Object.keys(project.labelFields).length === 0) project.labelFields = labelFieldsOf(session)
    const recaps = turnRecapsOf(session)
    for (const group of groupByBranch(session, session.events)) {
      const added = bucketsOf(group, recaps.get(group.branch) ?? [], date)
      project.branches.set(group.branch, mergedDays(project.branches.get(group.branch) ?? new Map(), added))
    }
  }
  return [...projects.values()].map((project) => ({
    project: project.project,
    ...labelOf(project),
    branches: [...project.branches].map(([branch, days]) => toBranchWeek(branch, days, labels, includeCategories)),
  }))
}

function renderBranch(branch: BranchWeek): string {
  const days = branch.days.flatMap((day) => [
    formatWeekday(day.date),
    ...(day.notes.length > 0 ? toBulletList(day.notes).split('\n') : []),
    ...day.parts.flatMap(partLines),
  ])
  return [`### ${branch.branch ?? NO_BRANCH_LABEL}`, ...days].join('\n')
}

/** The week as text: a `## project` section per project, a `### branch` block per branch, a date line per day. */
export function renderWeekByProject(projects: ProjectWeek[]): string {
  return projects
    .map((project) =>
      [formatProjectHeading(project.project, project.label), ...project.branches.map(renderBranch)].join('\n\n')
    )
    .join('\n\n')
}

/** One entry per location for the day — several sessions in the same repo read as one block of work. */
export function mergeByLocation(sessions: SessionPayload[]): SessionPayload[] {
  const merged = new Map<string, SessionPayload>()
  for (const session of sessions) {
    const location = session.project ?? UNKNOWN_LOCATION
    const existing = merged.get(location)
    merged.set(
      location,
      existing
        ? {
            ...existing,
            events: [...existing.events, ...session.events],
            branches: [...new Set([...existing.branches, ...session.branches])],
            durationMinutes: existing.durationMinutes + session.durationMinutes,
          }
        : { ...session, project: location }
    )
  }
  return [...merged.values()]
}

function locationBullets(session: SessionPayload, includeCategories: string[]): string[] {
  const bullets = describeActivity(session, includeCategories)
  const lines = bullets.length > 0 ? bullets : [pluralize(countIncludedEvents(session, includeCategories), 'command')]
  return lines.map((line) => `${session.project}: ${line}`)
}

/** Takes the top bullet of every location, then the second, and so on — so one busy repo can't fill the day. */
function pickDayBullets(sessions: SessionPayload[], includeCategories: string[]): string[] {
  const perLocation = mergeByLocation(sessions).map((session) => locationBullets(session, includeCategories))
  const longest = Math.max(0, ...perLocation.map((bullets) => bullets.length))
  const interleaved = Array.from({ length: longest }, (_unused, index) =>
    perLocation.flatMap((bullets) => (index < bullets.length ? [bullets[index]] : []))
  ).flat()
  return interleaved.slice(0, MAX_DAY_BULLETS)
}

/** The week day by day (`--by day`): each day's bullets, taking turns across locations, at most 5 a day. */
export function weekByDay(payload: WeekSummaryPayload, includeCategories: string[] = []): DayWeek[] {
  return payload.days.map((day) => ({ date: day.date, bullets: pickDayBullets(day.sessions, includeCategories) }))
}

/** The week laid out as `payload.by` asks — the one place the two layouts are chosen between. */
export function weekLayoutOf(payload: WeekSummaryPayload, includeCategories: string[] = []): WeekLayoutData {
  if (payload.by === 'project') return { by: 'project', projects: weekByProject(payload, includeCategories) }
  return { by: 'day', days: weekByDay(payload, includeCategories) }
}

/** The laid-out week as text. */
export function renderWeek(layout: WeekLayoutData): string {
  if (layout.by === 'project') return renderWeekByProject(layout.projects)
  return layout.days.map((day) => `### ${day.date}\n${toBulletList(day.bullets)}`).join('\n\n')
}
