import { describe, it, expect, vi } from 'vitest'

vi.mock('../../src/summary/day-commits', () => ({
  DAY_GIT_BUDGET_MS: 3000,
  lookupDayCommits: vi.fn((windows: unknown[]) => windows.map(() => null)),
}))

vi.mock('../../src/summary/read-resolver', () => ({
  createReadResolver: vi.fn(() => ({ repoRootOf: vi.fn(() => null), ignoredAmong: vi.fn(() => null) })),
}))

import { renderDay } from '../../src/summary/day'
import { narrowThread, scopeDay } from '../../src/summary/day-scope'
import { createScopeMatcher, type DirectoryScope, type ProjectPaths } from '../../src/summary/directory-scope'
import { block, row, thread } from './contract/fixtures'
import type { SummaryRow } from '../../src/db/summary-store'
import type { WorkscribeConfig } from '../../src/config'

const CONFIG = { session: { idleTimeout: 30 } } as WorkscribeConfig
const DATE = '2026-10-28'
const CLI = 1
const VSCODE = 2
const SITE = 3
const PROJECTS: ProjectPaths[] = [
  { id: CLI, paths: ['/Users/dev/cli'] },
  { id: VSCODE, paths: ['/Users/dev/vscode'] },
  { id: SITE, paths: ['/Users/dev/landing-page'] },
]
const sameSpelling = (target: string) => target

/** An event `minute`s after 12:09 UTC, in its own 5-minute slot when the minutes are 5 or more apart. */
function event(id: number, minute: number, cwd: string, projectId: number | null) {
  return row({
    id,
    captured_at: new Date(Date.parse('2026-10-28T12:09:00.000Z') + minute * 60_000).toISOString(),
    cwd,
    repo_name: projectId === null ? null : cwd.split('/').pop(),
    project_id: projectId,
  })
}

const CLI_THREAD = thread([event(1, 0, '/Users/dev/cli', CLI), event(2, 10, '/Users/dev/cli', CLI)], {
  id: 10,
  projectId: CLI,
  repoName: 'cli',
  startedAt: '2026-10-28T12:09:00.000Z',
  endedAt: '2026-10-28T12:19:00.000Z',
  activeSlots: 2,
})
const VSCODE_THREAD = thread([event(3, 5, '/Users/dev/vscode', VSCODE)], {
  id: 11,
  projectId: VSCODE,
  repoName: 'vscode',
  activeSlots: 1,
})
const SITE_THREAD = thread([event(4, 15, '/Users/dev/landing-page', SITE)], {
  id: 12,
  projectId: SITE,
  repoName: 'landing-page',
  activeSlots: 1,
})
// Work with no project: some of it inside the cli's folder, some elsewhere
const ELSEWHERE_THREAD = thread(
  [event(5, 20, '/Users/dev/cli/docs', null), event(6, 25, '/Users/dev/Downloads', null)],
  { id: 13, projectId: null, repoName: null, activeSlots: 2 }
)

function summaryRow(overrides: Partial<SummaryRow>): SummaryRow {
  return {
    id: 1,
    scope: 'session',
    project_id: SITE,
    first_event_id: 4,
    last_event_id: 4,
    engine: 'skill',
    text: '## landing-page — 5m\n- Rewrote the README',
    created_at: '2026-10-28T20:00:00.000Z',
    source_key: 'landing-page|2026-10-28T12:24:00.000Z',
    origin: 'saved',
    anchor_source: 'thread',
    is_mixed: 0,
    ...overrides,
  }
}

const dayBlocks = (summaries: SummaryRow[] = []) => [
  block([CLI_THREAD, VSCODE_THREAD, SITE_THREAD, ELSEWHERE_THREAD], { id: 5, date: DATE, activeSlots: 6, summaries }),
]

function provider() {
  return {
    summarize: vi.fn(async ({ sessions: [session] }) => `## ${session.project}\n- From the template`),
    validate: vi.fn(),
  }
}

async function scoped(
  scope: DirectoryScope,
  label: string,
  summaries: SummaryRow[] = [],
  writer = provider(),
  source: 'template' | 'agent' = 'template'
) {
  const blocks = dayBlocks(summaries)
  const day = await renderDay({ date: DATE, blocks, config: CONFIG, provider: writer, source })
  const view = await scopeDay(day, {
    date: DATE,
    blocks,
    config: CONFIG,
    provider: writer,
    scope: { matcher: createScopeMatcher(scope, PROJECTS, sameSpelling), label },
  })
  return { day, view, writer }
}

const inProject = (projectId: number): DirectoryScope => ({ kind: 'project', projectId, directory: '/Users/dev/x' })

describe('scopeDay: the sections shown', () => {
  it("shows only the project's section, and still says who worked alongside, from the whole block", async () => {
    const { view } = await scoped(inProject(CLI), 'cli')

    // The thread with no project is told too, from the one event it has in the cli's folder
    expect(view.summaries.map((summary) => summary.split('\n')[0])).toEqual(['## cli', '## /Users/dev/cli/docs'])
    expect(view.fullSummary).toContain('Alongside: vscode, landing-page')
  })

  it("shows every project's section under a directory", async () => {
    const { view } = await scoped(
      { kind: 'directory', directory: '/Users/dev', projectIds: [CLI, VSCODE, SITE] },
      'dev'
    )

    expect(view.sessionPayloads.map((payload) => payload.project)).toEqual([
      'cli',
      'vscode',
      'landing-page',
      '/Users/dev/cli/docs',
    ])
  })

  it('tells a thread with no project by its events in scope only', async () => {
    const { view, writer } = await scoped(inProject(CLI), 'cli')

    const told = writer.summarize.mock.calls.map(([payload]) => payload.sessions[0])
    const elsewherePayload = told.findLast((payload) => payload.project === '/Users/dev/cli/docs')
    expect(view.sessionPayloads).toHaveLength(2)
    expect(elsewherePayload.events).toHaveLength(1)
    expect(view.summaries).toHaveLength(2)
  })

  it('leaves a thread with no project out when none of its events is in scope', async () => {
    const { view } = await scoped(inProject(SITE), 'landing-page')

    expect(view.sessionPayloads.map((payload) => payload.project)).toEqual(['landing-page'])
  })

  it('shows nothing, and counts every project hidden, when nothing is in scope', async () => {
    const { view } = await scoped(inProject(99), 'nothing')

    expect(view.sessionPayloads).toEqual([])
    expect(view.summaries).toEqual([])
    expect(view.hiddenProjects).toBe(4)
  })
})

describe('scopeDay: a thread that is only partly in scope', () => {
  it('is told with only the agent sessions that ran in scope', async () => {
    const inFolder = { ...event(5, 20, '/Users/dev/cli/docs', null), agent_session_id: 1 }
    const outside = { ...event(6, 25, '/Users/dev/Downloads', null), agent_session_id: 2 }
    const mixed = thread([inFolder, outside], {
      id: 13,
      projectId: null,
      repoName: null,
      activeSlots: 2,
      agentSessions: [1, 2].map((id) => ({
        id,
        source: 'claude-code',
        sessionId: `session-${id}`,
        startedAt: '2026-10-28T12:00:00.000Z',
        lastSeenAt: '2026-10-28T13:00:00.000Z',
        endedAt: null,
        recap: `Recap of ${id}`,
        recaps: [],
      })),
    })
    const blocks = [block([CLI_THREAD, mixed], { id: 5, date: DATE, activeSlots: 4 })]
    const writer = provider()
    const day = await renderDay({ date: DATE, blocks, config: CONFIG, provider: writer })

    await scopeDay(day, {
      date: DATE,
      blocks,
      config: CONFIG,
      provider: writer,
      scope: { matcher: createScopeMatcher(inProject(CLI), PROJECTS, sameSpelling), label: 'cli' },
    })

    const [told] = writer.summarize.mock.calls.at(-1)?.[0].sessions ?? []
    expect(told.agentSessions.map((agentSession: { id: number }) => agentSession.id)).toEqual([1])
  })

  it("is told by its in-scope events too when it has a project, so its time is the scope's", async () => {
    // A project thread with one event in a folder that is no project's, and one elsewhere
    const linked = thread([event(7, 0, '/Users/dev/scratch', 9), event(8, 30, '/Users/dev/elsewhere', 9)], {
      id: 14,
      projectId: 9,
      repoName: 'linked',
      activeSlots: 2,
    })
    const blocks = [block([linked], { id: 8, date: DATE, activeSlots: 2 })]
    const writer = provider()
    const day = await renderDay({ date: DATE, blocks, config: CONFIG, provider: writer })

    const view = await scopeDay(day, {
      date: DATE,
      blocks,
      config: CONFIG,
      provider: writer,
      scope: {
        matcher: createScopeMatcher(
          { kind: 'directory', directory: '/Users/dev/scratch', projectIds: [] },
          PROJECTS,
          sameSpelling
        ),
        label: 'scratch',
      },
    })

    expect(view.sessionPayloads).toHaveLength(1)
    expect(view.sessionPayloads[0].events).toHaveLength(1)
    expect(view.activeMinutes).toBe(5)
  })
})

describe('scopeDay: saved summaries', () => {
  it('tells a thread shown with the template, whatever was saved for it', async () => {
    const { view } = await scoped(inProject(SITE), 'landing-page', [summaryRow({})])

    expect(view.summaries).toEqual(['## landing-page\n- From the template'])
    expect(view.saved.map((entry) => entry?.fromSkill)).toEqual([true])
    expect(view.needsGeneration).toBe(true)
  })

  it('shows the saved summary of a thread shown with --agent, as it was saved, and leaves the whole day untouched', async () => {
    const { day, view } = await scoped(inProject(SITE), 'landing-page', [summaryRow({})], provider(), 'agent')

    expect(view.summaries).toEqual(['## landing-page — 5m\n- Rewrote the README'])
    expect(view.saved.map((entry) => entry?.fromSkill)).toEqual([true])
    expect(day.summaries).toContain('## landing-page — 5m\n- Rewrote the README')
    expect(day.summaries).toHaveLength(4)
    expect(view.needsGeneration).toBe(false)
  })

  it('never gives the saved summary of a thread hidden to one that is shown', async () => {
    const { view } = await scoped(inProject(CLI), 'cli', [summaryRow({})], provider(), 'agent')

    expect(view.summaries.join('\n')).not.toContain('Rewrote the README')
  })

  it('tells a partly shown thread with no project by the template, not by a summary of all its folders', async () => {
    const saved = summaryRow({
      project_id: null,
      first_event_id: 5,
      last_event_id: 6,
      text: '## elsewhere\n- Everything',
    })
    const { view } = await scoped(inProject(CLI), 'cli', [saved])

    expect(view.summaries.join('\n')).not.toContain('Everything')
  })

  it('tells a partly shown thread with no project by no story at all with --agent: its summary covers other folders', async () => {
    const saved = summaryRow({
      project_id: null,
      first_event_id: 5,
      last_event_id: 6,
      text: '## elsewhere\n- Everything',
    })
    const writer = provider()
    const { view } = await scoped(inProject(CLI), 'cli', [saved], writer, 'agent')

    expect(view.summaries[1]).toMatch(/^## .+\nNo agent summary saved for this session\.$/)
    expect(view.summaries.join('\n')).not.toContain('Everything')
    expect(view.summaries.join('\n')).not.toContain('From the template')
    expect(writer.summarize).not.toHaveBeenCalled()
  })

  it('shows the saved summary of a thread with no project when all of its events are in scope', async () => {
    const saved = summaryRow({
      project_id: null,
      first_event_id: 5,
      last_event_id: 6,
      text: '## elsewhere\n- Everything',
    })
    const { view } = await scoped(
      { kind: 'directory', directory: '/Users/dev', projectIds: [] },
      'dev',
      [saved],
      provider(),
      'agent'
    )

    expect(view.summaries.join('\n')).toContain('Everything')
  })
})

describe('scopeDay: time worked', () => {
  it('counts the distinct slots of the events in scope, labelled with the scope', async () => {
    const { view } = await scoped(inProject(CLI), 'cli')

    // The cli's two events (minutes 0 and 10) and the elsewhere event inside its folder (minute 20): three slots
    expect(view.activeMinutes).toBe(15)
    expect(view.fullSummary.endsWith('Time worked in cli: 15m')).toBe(true)
  })

  it("equals the day's time for a scope that holds everything", async () => {
    const { day, view } = await scoped(
      { kind: 'directory', directory: '/Users/dev', projectIds: [CLI, VSCODE, SITE] },
      'dev'
    )

    expect(view.activeMinutes).toBe(day.activeMinutes)
  })

  it("sums each block's own slots, so a slot shared by two blocks counts in both, as the day's time does", async () => {
    const first = thread([event(1, 0, '/Users/dev/cli', CLI)], {
      id: 20,
      projectId: CLI,
      repoName: 'cli',
      activeSlots: 1,
    })
    const second = thread([event(2, 2, '/Users/dev/cli', CLI)], {
      id: 21,
      projectId: CLI,
      repoName: 'cli',
      activeSlots: 1,
    })
    const blocks = [
      block([first], { id: 6, date: DATE, activeSlots: 1 }),
      block([second], { id: 7, date: DATE, activeSlots: 1 }),
    ]
    const writer = provider()
    const day = await renderDay({ date: DATE, blocks, config: CONFIG, provider: writer })

    const view = await scopeDay(day, {
      date: DATE,
      blocks,
      config: CONFIG,
      provider: writer,
      scope: { matcher: createScopeMatcher(inProject(CLI), PROJECTS, sameSpelling), label: 'cli' },
    })

    expect(day.activeMinutes).toBe(10)
    expect(view.activeMinutes).toBe(10)
  })
})

describe('scopeDay: what it hides', () => {
  it('counts the other projects whose work is hidden, the work with no project as one', async () => {
    const { view } = await scoped(inProject(SITE), 'landing-page')

    // cli and vscode; the thread with no project has no event in the site's folder, so it is hidden too
    expect(view.hiddenProjects).toBe(3)
  })

  it('does not count a thread that is partly shown as hidden', async () => {
    const { view } = await scoped(inProject(CLI), 'cli')

    expect(view.hiddenProjects).toBe(2)
  })
})

describe('narrowThread', () => {
  const matcher = createScopeMatcher(inProject(CLI), PROJECTS, sameSpelling)

  it('gives a thread whose events are all in scope as it is', () => {
    expect(narrowThread(CLI_THREAD, matcher)).toBe(CLI_THREAD)
  })

  it('gives nothing for a thread with no event in scope', () => {
    expect(narrowThread(VSCODE_THREAD, matcher)).toBeNull()
  })

  it('gives a thread that is partly in scope with only its events in scope, from the first to the last of them', () => {
    const narrowed = narrowThread(ELSEWHERE_THREAD, matcher)

    expect(narrowed?.events.map((event) => event.id)).toEqual([5])
    expect(narrowed?.startedAt).toBe(narrowed?.events[0].captured_at)
    expect(narrowed?.endedAt).toBe(narrowed?.events[0].captured_at)
  })
})
