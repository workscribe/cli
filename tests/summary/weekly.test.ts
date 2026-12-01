import { describe, it, expect, vi } from 'vitest'

vi.mock('../../src/summary/webhook', () => ({ postSummary: vi.fn() }))
vi.mock('../../src/summary/day-commits', () => ({
  DAY_GIT_BUDGET_MS: 3000,
  lookupDayCommits: vi.fn((windows: unknown[]) => windows.map(() => null)),
}))
vi.mock('../../src/summary/read-resolver', () => ({
  createReadResolver: vi.fn(() => ({ repoRootOf: vi.fn(() => null), ignoredAmong: vi.fn(() => null) })),
}))
vi.mock('../../src/utils/format', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/utils/format')>()),
  todayDate: vi.fn(() => '2026-10-29'),
  startOfWeek: vi.fn(() => '2026-10-28'),
  eachDayOfRange: vi.fn(() => ['2026-10-28', '2026-10-29']),
}))

import { TemplateProvider } from '../../src/ai/engines/template/provider'
import { lookupDayCommits } from '../../src/summary/day-commits'
import { createScopeMatcher, type DirectoryScope, type ProjectPaths } from '../../src/summary/directory-scope'
import { postSummary } from '../../src/summary/webhook'
import { runWeeklySummary, type WeekScope } from '../../src/summary/weekly'
import { log } from '../../src/utils/logger'
import { block, row, thread } from './contract/fixtures'
import type { WeekSummaryPayload } from '../../src/ai/types'
import type { WorkscribeConfig } from '../../src/config'
import type { DayBlock } from '../../src/db/day-threads'

const mockLog = log as Record<string, ReturnType<typeof vi.fn>>
const CONFIG = { session: { idleTimeout: 30 } } as WorkscribeConfig
const CLI = 1
const VSCODE = 2
const SITE = 3
const PROJECTS: ProjectPaths[] = [
  { id: CLI, paths: ['/Users/dev/cli'] },
  { id: VSCODE, paths: ['/Users/dev/vscode'] },
  { id: SITE, paths: ['/Users/dev/landing-page'] },
]
const sameSpelling = (target: string) => target

/** A commit event `minute`s into a day, in the folder given, linked to its project when it has one. */
function commitEvent(id: number, date: string, minute: number, cwd: string, projectId: number | null) {
  return row({
    id,
    captured_at: new Date(Date.parse(`${date}T12:00:00.000Z`) + minute * 60_000).toISOString(),
    cwd,
    repo_name: projectId === null ? null : cwd.split('/').pop(),
    branch: 'main',
    project_id: projectId,
    category: 'shipping',
    metadata: JSON.stringify({ message: `feat: work in ${cwd.split('/').pop()} #${id}` }),
  })
}

function projectThread(id: number, date: string, projectId: number, folder: string) {
  const events = [
    commitEvent(id * 10, date, 0, folder, projectId),
    commitEvent(id * 10 + 1, date, 10, folder, projectId),
  ]
  return thread(events, {
    id,
    projectId,
    repoName: folder.split('/').pop(),
    startedAt: events[0].captured_at,
    endedAt: events[1].captured_at,
  })
}

/** Work with no project: one event inside the cli's folder, one elsewhere. */
function elsewhereThread(id: number, date: string) {
  const events = [
    commitEvent(id * 10, date, 30, '/Users/dev/cli/docs', null),
    commitEvent(id * 10 + 1, date, 40, '/Users/dev/Downloads', null),
  ]
  return thread(events, {
    id,
    projectId: null,
    repoName: null,
    startedAt: events[0].captured_at,
    endedAt: events[1].captured_at,
  })
}

const TUESDAY = '2026-10-28'
const WEDNESDAY = '2026-10-29'
const DAYS: Record<string, DayBlock[]> = {
  [TUESDAY]: [
    block(
      [
        projectThread(1, TUESDAY, CLI, '/Users/dev/cli'),
        projectThread(2, TUESDAY, VSCODE, '/Users/dev/vscode'),
        projectThread(3, TUESDAY, SITE, '/Users/dev/landing-page'),
        elsewhereThread(4, TUESDAY),
      ],
      { date: TUESDAY }
    ),
  ],
  // The vscode project is hidden on both days of a cli scope, and the site only on Tuesday
  [WEDNESDAY]: [
    block(
      [projectThread(5, WEDNESDAY, CLI, '/Users/dev/cli'), projectThread(6, WEDNESDAY, VSCODE, '/Users/dev/vscode')],
      {
        date: WEDNESDAY,
      }
    ),
  ],
}
const loadDay = (date: string) => DAYS[date] ?? []

const WHOLE: WeekScope = { matcher: null, label: '', json: { kind: 'all' }, postsScoped: false }

function scopeOf(scope: DirectoryScope, label: string, postsScoped = false): WeekScope {
  return {
    matcher: createScopeMatcher(scope, PROJECTS, sameSpelling),
    label,
    json: { kind: scope.kind, name: label },
    postsScoped,
  }
}

const inProject = (projectId: number): DirectoryScope => ({ kind: 'project', projectId, directory: '/Users/dev/x' })
const underDev: DirectoryScope = { kind: 'directory', directory: '/Users/dev', projectIds: [CLI, VSCODE, SITE] }

interface RunOptions {
  by?: 'project' | 'day'
  format?: 'markdown' | 'json' | 'text'
  slack?: boolean
  webhook?: string
  loadDay?: (date: string) => DayBlock[]
}

/** Runs the week; gives what it printed, and the payloads the provider was asked to tell. */
async function runWeek(scope: WeekScope, options: RunOptions = {}) {
  const template = new TemplateProvider()
  const told: WeekSummaryPayload[] = []
  const provider = {
    ...template,
    validate: vi.fn(),
    summarize: vi.fn(),
    summarizeWeek: vi.fn(async (payload: WeekSummaryPayload) => {
      told.push(payload)
      return template.summarizeWeek(payload)
    }),
  }
  const { loadDay: loadDayOverride, ...weekOptions } = options
  await runWeeklySummary({
    options: weekOptions,
    config: CONFIG,
    provider,
    loadDay: loadDayOverride ?? loadDay,
    scope,
  })
  const printed = mockLog.plain.mock.calls.map(([text]) => String(text)).join('\n')
  return { printed, told }
}

/** The ids of the events a week was told from, read from the number each commit message ends with */
const eventIdsOf = (payload: WeekSummaryPayload) =>
  payload.days.flatMap((day) =>
    day.sessions.flatMap((session) =>
      session.events.map((event) => Number(String(event.metadata.message).split('#')[1]))
    )
  )
const projectsOf = (payload: WeekSummaryPayload) =>
  payload.days.flatMap((day) => day.sessions.map((session) => session.project))

describe('the week, scoped', () => {
  it('tells the whole week for the whole scope, as before', async () => {
    const { printed, told } = await runWeek(WHOLE)

    expect(projectsOf(told[0])).toEqual(['cli', 'vscode', 'landing-page', '/Users/dev/cli/docs', 'cli', 'vscode'])
    expect(printed).toContain('## vscode')
    expect(printed).not.toContain('had activity this week')
  })

  it("tells only one project's week from inside it, and says how many other projects had activity", async () => {
    const { printed, told } = await runWeek(scopeOf(inProject(CLI), 'cli'))

    expect(printed).toContain('## cli')
    expect(printed).not.toContain('## vscode')
    expect(printed).not.toContain('## landing-page')
    // vscode and landing-page, each once although vscode was hidden on two days
    expect(printed).toContain('2 other projects had activity this week. Use --all to see them.')
    expect(told).toHaveLength(1)
  })

  it('tells a thread with no project by its events in scope only', async () => {
    const { told } = await runWeek(scopeOf(inProject(CLI), 'cli'))

    // 40 and 41 are the events of the thread with no project: only the one inside the cli's folder is told
    const eventIds = eventIdsOf(told[0])
    expect(eventIds).toContain(40)
    expect(eventIds).not.toContain(41)
  })

  it("tells every project's week from the folder above them", async () => {
    const { printed, told } = await runWeek(scopeOf(underDev, 'dev'))

    expect(printed).toContain('## cli')
    expect(printed).toContain('## vscode')
    expect(printed).toContain('## landing-page')
    expect(told[0].days).toHaveLength(2)
  })

  it('lays the scoped week out day by day too', async () => {
    const { printed } = await runWeek(scopeOf(inProject(SITE), 'landing-page'), { by: 'day' })

    expect(printed).toContain('### 2026-10-28')
    expect(printed).toContain('landing-page: ')
    expect(printed).not.toContain('vscode: ')
    expect(printed).not.toContain('### 2026-10-29')
  })

  it('counts each hidden project once however many days it had work, and the work with no project as one', async () => {
    const { printed } = await runWeek(scopeOf(inProject(SITE), 'landing-page'))

    // cli and vscode worked on both days, the work with no project on one: three, not five
    expect(printed).toContain('3 other projects had activity this week')
  })

  it('counts the work with no project as hidden for each thread of it hidden, as the day does, once for the week', async () => {
    // Tuesday's work with no project is partly in the cli's folder (shown); Wednesday's is wholly elsewhere (hidden)
    const wednesdayElsewhere = thread([commitEvent(70, WEDNESDAY, 30, '/Users/dev/Downloads', null)], {
      id: 7,
      projectId: null,
      repoName: null,
      startedAt: `${WEDNESDAY}T12:30:00.000Z`,
      endedAt: `${WEDNESDAY}T12:30:00.000Z`,
    })
    const week = (date: string) =>
      date === WEDNESDAY
        ? [block([projectThread(5, WEDNESDAY, CLI, '/Users/dev/cli'), wednesdayElsewhere], { date: WEDNESDAY })]
        : DAYS[TUESDAY]

    const { printed } = await runWeek(scopeOf(inProject(CLI), 'cli'), { loadDay: week })

    // vscode and the site on Tuesday, and the work with no project on Wednesday
    expect(printed).toContain('3 other projects had activity this week')
  })

  it('says why everything is shown when nothing is recorded for the directory', async () => {
    const { printed } = await runWeek({ ...WHOLE, unknownDirectory: '/Users/dev/new-repo' })

    expect(printed).toContain('Nothing is recorded for /Users/dev/new-repo, so this shows the whole week.')
  })

  it('says when nothing in the scope had activity, and how many other projects did', async () => {
    const quietWeek = (date: string) => (date === TUESDAY ? DAYS[TUESDAY].slice(0, 1) : [])
    const onlyVscode = (date: string) =>
      quietWeek(date).map((dayBlock) => ({ ...dayBlock, threads: [dayBlock.threads[1]] }))

    const { printed, told } = await runWeek(scopeOf(inProject(CLI), 'cli'), { loadDay: onlyVscode })

    expect(printed).toContain('No activity in cli this week; 1 other project had activity (--all)')
    expect(told).toHaveLength(0)
  })

  it('still says there was no activity this week when nothing was captured at all', async () => {
    const { printed } = await runWeek(scopeOf(inProject(CLI), 'cli'), { loadDay: () => [] })

    expect(printed).toBe('No activity captured this week.')
  })

  it('prints the scope and what it hid in the JSON, and an empty week for an empty scope', async () => {
    const { printed } = await runWeek(scopeOf(inProject(CLI), 'cli'), { format: 'json' })
    const json = JSON.parse(printed)

    expect(json).toMatchObject({ scope: { kind: 'project', name: 'cli' }, hidden: { projects: 2 }, by: 'project' })
    // The thread with no project is told too, from its one event inside the cli's folder
    expect(json.projects.map((project: { project: string }) => project.project)).toEqual(['cli', '/Users/dev/cli/docs'])

    mockLog.plain.mockClear()
    const empty = await runWeek(scopeOf(inProject(CLI), 'cli'), {
      format: 'json',
      loadDay: (date) => (date === TUESDAY ? [{ ...DAYS[TUESDAY][0], threads: [DAYS[TUESDAY][0].threads[1]] }] : []),
    })

    expect(JSON.parse(empty.printed)).toMatchObject({
      scope: { kind: 'project' },
      hidden: { projects: 1 },
      projects: [],
    })
  })

  it('says the whole scope in the JSON, with nothing hidden', async () => {
    const { printed } = await runWeek(WHOLE, { format: 'json' })

    expect(JSON.parse(printed)).toMatchObject({ scope: { kind: 'all' }, hidden: { projects: 0 } })
  })

  it('asks git for the week once, for every thread, and again only for a thread told by part of its events', async () => {
    await runWeek(scopeOf(underDev, 'dev'))
    expect(lookupDayCommits).toHaveBeenCalledOnce()

    vi.mocked(lookupDayCommits).mockClear()
    await runWeek(scopeOf(inProject(CLI), 'cli'))

    // once for the six threads, once for the one that is partly in scope
    expect(lookupDayCommits).toHaveBeenCalledTimes(2)
    expect(vi.mocked(lookupDayCommits).mock.calls[1][0]).toHaveLength(1)
  })
})

describe('the week, posted', () => {
  const postedText = () => vi.mocked(postSummary).mock.calls[0][0].summary

  it('posts the whole week from inside a project', async () => {
    await runWeek(scopeOf(inProject(CLI), 'cli'), { slack: true })

    expect(postedText()).toContain('## vscode')
    expect(postedText()).toContain('## cli')
    expect(postedText()).toContain('## landing-page')
  })

  it("posts only the project's week with --project, and tells the console the same week", async () => {
    const { printed } = await runWeek(scopeOf(inProject(CLI), 'cli', true), { webhook: 'https://example.com/hook' })

    expect(postedText()).toContain('## cli')
    expect(postedText()).not.toContain('## vscode')
    expect(printed).not.toContain('## vscode')
  })

  it('posts everything with --all, as the console shows it', async () => {
    await runWeek(WHOLE, { slack: true })

    expect(postedText()).toContain('## landing-page')
  })

  it('posts nothing for --project when the project had no activity', async () => {
    await runWeek(scopeOf(inProject(CLI), 'cli', true), {
      slack: true,
      loadDay: (date) => (date === TUESDAY ? [{ ...DAYS[TUESDAY][0], threads: [DAYS[TUESDAY][0].threads[1]] }] : []),
    })

    expect(postSummary).not.toHaveBeenCalled()
  })

  it('does not tell the whole week twice when it is not posting', async () => {
    const { told } = await runWeek(scopeOf(inProject(CLI), 'cli'))

    expect(told).toHaveLength(1)
  })
})
