import { describe, it, expect, vi } from 'vitest'

vi.mock('../../src/summary/day-commits', () => ({
  DAY_GIT_BUDGET_MS: 3000,
  lookupDayCommits: vi.fn((windows: unknown[]) => windows.map(() => null)),
}))

vi.mock('../../src/summary/read-resolver', () => ({
  createReadResolver: vi.fn(() => ({ repoRootOf: vi.fn(() => null), ignoredAmong: vi.fn(() => null) })),
}))

import { lookupDayCommits } from '../../src/summary/day-commits'
import { createReadResolver } from '../../src/summary/read-resolver'
import { renderDay } from '../../src/summary/day'
import { block, row, thread } from './contract/fixtures'
import type { SummaryRow } from '../../src/db/summary-store'
import type { WorkscribeConfig } from '../../src/config'

const CONFIG = {} as WorkscribeConfig
const CLI = 1
const VSCODE = 2
const SITE = 3

function event(id: number, minute: number, repo: string) {
  return row({
    id,
    captured_at: new Date(Date.parse('2026-10-28T12:09:00.000Z') + minute * 60_000).toISOString(),
    cwd: `/Users/dev/${repo}`,
    repo_name: repo,
  })
}

// 2026-10-28's shape: cli and vscode interleaved, landing-page's saves in between
const CLI_THREAD = thread([event(1, 0, 'cli'), event(3, 20, 'cli'), event(5, 50, 'cli')], {
  id: 10,
  projectId: CLI,
  repoName: 'cli',
  key: 'cli|2026-10-28T12:09:00.000Z',
  startedAt: '2026-10-28T12:09:00.000Z',
  endedAt: '2026-10-28T13:48:00.000Z',
  activeSlots: 16,
})
const VSCODE_THREAD = thread([event(2, 6, 'vscode')], { id: 11, projectId: VSCODE, repoName: 'vscode', activeSlots: 6 })
const SITE_THREAD = thread([event(4, 21, 'landing-page'), event(6, 91, 'landing-page')], {
  id: 12,
  projectId: SITE,
  repoName: 'landing-page',
  activeSlots: 1,
})

function summaryRow(overrides: Partial<SummaryRow>): SummaryRow {
  return {
    id: 1,
    scope: 'session',
    project_id: SITE,
    first_event_id: 4,
    last_event_id: 6,
    engine: 'skill',
    text: '## landing-page — 5m\n- Rewrote the README',
    created_at: '2026-10-28T20:00:00.000Z',
    source_key: 'landing-page|2026-10-28T12:30:00.000Z',
    origin: 'saved',
    anchor_source: 'thread',
    is_mixed: 0,
    ...overrides,
  }
}

function dayOf(summaries: SummaryRow[] = []) {
  return [block([CLI_THREAD, VSCODE_THREAD, SITE_THREAD], { id: 5, activeSlots: 18, summaries })]
}

function templateProvider() {
  return {
    summarize: vi.fn(async ({ sessions: [session] }) => `## ${session.project}\n- From the template`),
    validate: vi.fn(),
  }
}

describe('renderDay: what was read', () => {
  const reading = (id: number, minute: number, repo: string) => ({
    ...event(id, minute, repo),
    category: 'exploring',
    command: 'cat a.ts',
  })

  it('asks git about what was read for every thread the template tells, saved summary or not', async () => {
    const cliThread = thread([reading(1, 0, 'cli'), reading(5, 50, 'cli')], {
      id: 10,
      projectId: CLI,
      repoName: 'cli',
      startedAt: '2026-10-28T12:09:00.000Z',
      endedAt: '2026-10-28T13:48:00.000Z',
      activeSlots: 16,
    })
    const siteThread = thread([reading(4, 21, 'landing-page'), reading(6, 91, 'landing-page')], {
      id: 12,
      projectId: SITE,
      repoName: 'landing-page',
      activeSlots: 1,
    })
    const blocks = [block([cliThread, siteThread], { id: 5, activeSlots: 17, summaries: [summaryRow({})] })]

    await renderDay({ date: '2026-10-28', blocks, config: CONFIG, provider: templateProvider() })

    const resolver = vi.mocked(createReadResolver).mock.results.at(-1)?.value
    const folders = resolver.repoRootOf.mock.calls.map(([folder]: [string]) => folder)
    expect(folders).toContain('/Users/dev/cli')
    expect(folders).toContain('/Users/dev/landing-page')
  })

  it("asks git about nothing when it tells the agent's words", async () => {
    const blocks = [block([CLI_THREAD], { id: 5, activeSlots: 16, summaries: [] })]
    vi.mocked(lookupDayCommits).mockClear()
    vi.mocked(createReadResolver).mockClear()

    await renderDay({ date: '2026-10-28', blocks, config: CONFIG, provider: templateProvider(), source: 'agent' })

    expect(lookupDayCommits).not.toHaveBeenCalled()
    const resolver = vi.mocked(createReadResolver).mock.results.at(-1)?.value
    expect(resolver.repoRootOf).not.toHaveBeenCalled()
  })
})

describe('renderDay', () => {
  it('tells each thread in its own section, with its own active time and the projects alongside it', async () => {
    const provider = templateProvider()

    const day = await renderDay({ date: '2026-10-28', blocks: dayOf(), config: CONFIG, provider })

    expect(day.sessionPayloads.map((payload) => [payload.project, payload.activeMinutes, payload.alongside])).toEqual([
      ['cli', 80, ['vscode', 'landing-page']],
      ['vscode', 30, ['cli', 'landing-page']],
      ['landing-page', 5, ['cli', 'vscode']],
    ])
    expect(day.sessionPayloads[0].durationMinutes).toBe(99)
    expect(day.fullSummary).toBe(
      [
        '## cli\n- From the template\nAlongside: vscode, landing-page',
        '## vscode\n- From the template\nAlongside: cli, landing-page',
        '## landing-page\n- From the template\nAlongside: cli, vscode',
        'Time worked: 1h 30m',
      ].join('\n\n')
    )
    // The per-thread texts JSON bullets come from carry neither added line
    expect(day.summaries.join('\n')).not.toMatch(/Alongside:|Time worked:/)
  })

  describe('where the sessions of a thread started (WOR-201)', () => {
    const agentSession = (cwd: string | null) => ({
      id: 1,
      source: 'claude-code',
      sessionId: 'abc123',
      startedAt: '2026-10-28T12:09:00.000Z',
      lastSeenAt: '2026-10-28T13:48:00.000Z',
      endedAt: null,
      cwd,
      recap: null,
      recaps: [],
    })
    const startedFromParent = thread(CLI_THREAD.events, {
      ...CLI_THREAD,
      projectPaths: ['/Users/dev/cli'],
      agentSessions: [agentSession('/Users/dev/sandbox/workscribe')],
    })
    const startedInside = { ...startedFromParent, agentSessions: [agentSession('/Users/dev/cli')] }
    const dayWith = (member: typeof CLI_THREAD, summaries: SummaryRow[] = []) => [
      block([member, VSCODE_THREAD], { id: 5, activeSlots: 18, summaries }),
    ]

    it('says it under a told section, before who worked alongside, and only for the thread that has it', async () => {
      const day = await renderDay({
        date: '2026-10-28',
        blocks: dayWith(startedFromParent),
        config: CONFIG,
        provider: templateProvider(),
      })

      expect(day.fullSummary).toContain('## cli\n- From the template\nStarted in: workscribe/\nAlongside: vscode')
      expect(day.fullSummary).toContain('## vscode\n- From the template\nAlongside: cli')
      expect(day.fullSummary).not.toContain('Started in: workscribe/\nAlongside: cli')
    })

    it("says it under an agent's saved summary too, as Alongside is, and not in the text itself", async () => {
      const saved = summaryRow({
        project_id: CLI,
        first_event_id: 1,
        last_event_id: 5,
        text: '## cli — 1h\n- Fixed the race',
        source_key: 'cli|2026-10-28T12:09:00.000Z',
      })

      const day = await renderDay({
        date: '2026-10-28',
        blocks: dayWith(startedFromParent, [saved]),
        config: CONFIG,
        provider: templateProvider(),
        source: 'agent',
      })

      expect(day.fullSummary).toContain('## cli — 1h\n- Fixed the race\nStarted in: workscribe/\nAlongside: vscode')
      expect(day.summaries[0]).not.toContain('Started in:')
    })

    it('says nothing when the session started in the project', async () => {
      const day = await renderDay({
        date: '2026-10-28',
        blocks: dayWith(startedInside),
        config: CONFIG,
        provider: templateProvider(),
      })

      expect(day.fullSummary).not.toContain('Started in:')
    })
  })

  it("counts time worked from the blocks, never the sum of the threads'", async () => {
    const second = block([thread([event(9, 300, 'cli')], { id: 20, activeSlots: 3 })], { id: 6, activeSlots: 3 })

    const day = await renderDay({
      date: '2026-10-28',
      blocks: [...dayOf(), second],
      config: CONFIG,
      provider: templateProvider(),
    })

    expect(day.activeMinutes).toBe(105)
    expect(day.fullSummary.endsWith('Time worked: 1h 45m')).toBe(true)
    // A block of one thread has no one alongside
    expect(day.fullSummary).toContain('## api\n- From the template\n\nTime worked')
  })

  it("shows the summary saved for a small thread worked in between a busier project's events, with --agent", async () => {
    const provider = templateProvider()

    const day = await renderDay({
      date: '2026-10-28',
      blocks: dayOf([summaryRow({})]),
      config: CONFIG,
      provider,
      source: 'agent',
    })

    expect(day.summaries[2]).toBe('## landing-page — 5m\n- Rewrote the README')
    expect(day.saved.map((entry) => entry?.fromSkill ?? null)).toEqual([null, null, true])
    expect(day.fullSummary).toContain('- Rewrote the README\nAlongside: cli, vscode')
    expect(provider.summarize).not.toHaveBeenCalled()
    expect(day.needsGeneration).toBe(false)
  })

  describe('whose words a day is told in (WOR-177)', () => {
    it('tells every thread with the template, a saved summary never replacing one', async () => {
      const provider = templateProvider()

      const day = await renderDay({ date: '2026-10-28', blocks: dayOf([summaryRow({})]), config: CONFIG, provider })

      expect(day.source).toBe('template')
      expect(day.summaries).toEqual([
        '## cli\n- From the template',
        '## vscode\n- From the template',
        '## landing-page\n- From the template',
      ])
      expect(day.fullSummary).not.toContain('Rewrote the README')
      expect(provider.summarize).toHaveBeenCalledTimes(3)
      expect(day.needsGeneration).toBe(true)
    })

    it('still knows which threads have a saved summary, so the command can say so', async () => {
      const day = await renderDay({
        date: '2026-10-28',
        blocks: dayOf([summaryRow({})]),
        config: CONFIG,
        provider: templateProvider(),
      })

      expect(day.saved.map((entry) => entry?.fromSkill ?? null)).toEqual([null, null, true])
    })

    it('tells a thread with no saved summary by its heading and a sentence, never by the template', async () => {
      const provider = templateProvider()

      const day = await renderDay({
        date: '2026-10-28',
        blocks: dayOf([summaryRow({})]),
        config: CONFIG,
        provider,
        source: 'agent',
      })

      expect(day.summaries[0]).toBe('## cli\nNo agent summary saved for this session.')
      expect(day.summaries[1]).toBe('## vscode\nNo agent summary saved for this session.')
      expect(day.fullSummary).not.toContain('From the template')
    })

    it('says how much work came after a saved summary: events after it was written, a merged edit included', async () => {
      const merged = row({
        id: 5,
        captured_at: '2026-10-28T13:40:00.000Z',
        cwd: '/Users/dev/cli',
        repo_name: 'cli',
        metadata: JSON.stringify({ lastEditAt: '2026-10-28T21:30:00.000Z' }),
      })
      const later = row({ id: 7, captured_at: '2026-10-28T22:00:00.000Z', cwd: '/Users/dev/cli', repo_name: 'cli' })
      const { events: _events, ...cliFields } = CLI_THREAD
      const cliThread = thread([event(1, 0, 'cli'), merged, later], cliFields)
      const saved = summaryRow({
        project_id: CLI,
        first_event_id: 1,
        last_event_id: 5,
        source_key: 'cli|2026-10-28T12:09:00.000Z',
        created_at: '2026-10-28T20:00:00.000Z',
      })
      const blocks = [block([cliThread], { id: 5, activeSlots: 16, summaries: [saved] })]

      const day = await renderDay({
        date: '2026-10-28',
        blocks,
        config: CONFIG,
        provider: templateProvider(),
        source: 'agent',
      })

      expect(day.saved[0]).toMatchObject({ newerEvents: 2, lastNewerAt: '2026-10-28T22:00:00.000Z' })
    })

    it('counts nothing for a saved summary written after all of its thread’s work', async () => {
      const day = await renderDay({
        date: '2026-10-28',
        blocks: dayOf([summaryRow({})]),
        config: CONFIG,
        provider: templateProvider(),
        source: 'agent',
      })

      expect(day.saved[2]).toMatchObject({ newerEvents: 0, lastNewerAt: null })
    })
  })

  it("never shows a mapped summary that fits no thread, like session 183's", async () => {
    const mixed = summaryRow({ first_event_id: 1, last_event_id: 6, origin: 'mapped', anchor_source: 'cached' })

    const day = await renderDay({
      date: '2026-10-28',
      blocks: dayOf([mixed]),
      config: CONFIG,
      provider: templateProvider(),
    })

    expect(day.saved).toEqual([null, null, null])
  })

  it('shows a mapped summary on the thread that holds most of its range with --agent, and never a template row', async () => {
    const mapped = summaryRow({
      project_id: CLI,
      first_event_id: 1,
      last_event_id: 3,
      origin: 'mapped',
      anchor_source: 'cached',
      text: 'old cli summary',
      engine: 'legacy',
    })
    const template = summaryRow({
      id: 2,
      project_id: VSCODE,
      first_event_id: 2,
      last_event_id: 2,
      engine: 'template',
      text: 'stale',
    })

    const day = await renderDay({
      date: '2026-10-28',
      blocks: dayOf([mapped, template]),
      config: CONFIG,
      provider: templateProvider(),
      source: 'agent',
    })

    expect(day.summaries[0]).toBe('old cli summary')
    expect(day.saved[0]).toEqual({
      text: 'old cli summary',
      fromSkill: false,
      createdAt: '2026-10-28T20:00:00.000Z',
      newerEvents: 0,
      lastNewerAt: null,
    })
    expect(day.saved[1]).toBeNull()
  })

  it('asks git about every thread the template tells, from a folder inside each repo', async () => {
    await renderDay({
      date: '2026-10-28',
      blocks: dayOf([summaryRow({})]),
      config: CONFIG,
      provider: templateProvider(),
    })

    expect(lookupDayCommits).toHaveBeenCalledWith(
      [
        { cwd: '/Users/dev/cli', startedAt: '2026-10-28T12:09:00.000Z', endedAt: '2026-10-28T13:48:00.000Z' },
        { cwd: '/Users/dev/vscode', startedAt: VSCODE_THREAD.startedAt, endedAt: VSCODE_THREAD.endedAt },
        { cwd: '/Users/dev/landing-page', startedAt: SITE_THREAD.startedAt, endedAt: SITE_THREAD.endedAt },
      ],
      { budgetMs: 3000 }
    )
  })

  it('lets a failing writer throw, so the command can say so', async () => {
    const provider = { summarize: vi.fn(async () => Promise.reject(new Error('disk full'))), validate: vi.fn() }

    await expect(renderDay({ date: '2026-10-28', blocks: dayOf(), config: CONFIG, provider })).rejects.toThrow(
      'disk full'
    )
  })
})
