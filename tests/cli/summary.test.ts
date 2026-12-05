import { describe, it, expect, vi, beforeEach, onTestFinished } from 'vitest'

// summary.ts imports from '../db', which loads node:sqlite (Node 22+ only). Mock it before importing the module under
// test so the import chain never reaches node:sqlite.
vi.mock('../../src/db', () => ({
  saveThreadSummary: vi.fn(),
  getDb: vi.fn(() => ({})),
}))

// Which part of the day is shown is decided by `chooseDayScope` (tested on its own): the whole day unless a test says otherwise
vi.mock('../../src/cli/day-scope', () => ({
  chooseDayScope: vi.fn(),
  summaryScopeSetting: vi.fn(() => 'cwd'),
}))

vi.mock('../../src/cli/thread-day', () => ({
  requireThreadData: vi.fn(),
  loadDayThreads: vi.fn(),
}))

vi.mock('../../src/summary/writer', () => ({
  createSummaryWriter: vi.fn(),
}))

vi.mock('../../src/cli/kept-day', () => ({ keptSummariesOf: vi.fn(() => []) }))

vi.mock('../../src/config', () => ({
  readConfig: vi.fn(),
}))

vi.mock('../../src/integrations/webhook', () => ({
  postToWebhook: vi.fn(),
}))

vi.mock('../../src/integrations/slack', () => ({
  formatForSlack: vi.fn(),
  isSlackWebhookUrl: vi.fn(),
}))

vi.mock('fs', () => ({
  default: {
    existsSync: vi.fn(),
    readFileSync: vi.fn(),
    writeFileSync: vi.fn(),
    mkdirSync: vi.fn(),
  },
}))

vi.mock('../../src/utils/paths')

vi.mock('../../src/utils/format', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/utils/format')>()),
  todayDate: vi.fn(() => '2026-08-17'),
  parseDate: vi.fn((value: string) => value),
  formatDate: vi.fn(() => '09:00'),
  formatDuration: vi.fn(() => '1h'),
  startOfWeek: vi.fn(() => '2026-08-17'),
  eachDayOfRange: vi.fn(() => ['2026-08-17']),
}))

vi.mock('../../src/summary/day-commits', () => ({
  DAY_GIT_BUDGET_MS: 3000,
  lookupDayCommits: vi.fn((windows: unknown[]) => windows.map(() => [])),
}))

vi.mock('../../src/summary/exclusions', () => ({
  buildExcludedSet: vi.fn(() => new Set()),
  countExcludedEvents: vi.fn(() => new Map()),
}))

import { Command } from 'commander'
import fs from 'fs'
import { createSummaryWriter } from '../../src/summary/writer'
import { readConfig } from '../../src/config'
import { saveThreadSummary } from '../../src/db'
import { keptSummariesOf } from '../../src/cli/kept-day'
import { loadDayThreads, requireThreadData } from '../../src/cli/thread-day'
import { chooseDayScope } from '../../src/cli/day-scope'
import { throwOnExit } from '../helpers/process-exit'
import { chosenProject, WHOLE_DAY } from '../helpers/scope'
import { postToWebhook } from '../../src/integrations/webhook'
import { isSlackWebhookUrl } from '../../src/integrations/slack'
import { log } from '../../src/utils/logger'
import { parseBullets, registerSummary } from '../../src/cli/summary'
import { registerWeek } from '../../src/cli/week'
import { lookupDayCommits } from '../../src/summary/day-commits'
import { formatSessionHeading } from '../../src/summary/heading'
import type { DaySummaryPayload } from '../../src/ai/types'
import type { SummaryRow } from '../../src/db/summary-store'
import { block, row, thread } from '../summary/contract/fixtures'

const mockFs = fs as unknown as Record<string, ReturnType<typeof vi.fn>>
const mockCreateSummaryWriter = createSummaryWriter as ReturnType<typeof vi.fn>
const mockReadConfig = readConfig as ReturnType<typeof vi.fn>
const mockSaveThreadSummary = saveThreadSummary as ReturnType<typeof vi.fn>
const mockPostToWebhook = postToWebhook as ReturnType<typeof vi.fn>
const mockIsSlackWebhookUrl = isSlackWebhookUrl as ReturnType<typeof vi.fn>
const mockLog = log as Record<string, ReturnType<typeof vi.fn>>

const BASE_CONFIG = { integrations: {}, session: { idleTimeout: 30 } }

function makeProgram() {
  const program = new Command()
  program.exitOverride()
  registerSummary(program)
  return program
}

describe('parseBullets: a story by branch and by who did the work', () => {
  it('keeps each line under the heading as one entry: the branch line, a part label and its bullets', () => {
    const story =
      '### feat/auth\nClaude Code (7e40d9):\n- Committed: fix: token (385100a)\nYou:\n- Changed README.md (+4 −1)'

    expect(parseBullets(story)).toEqual([
      '### feat/auth',
      'Claude Code (7e40d9):',
      'Committed: fix: token (385100a)',
      'You:',
      'Changed README.md (+4 −1)',
    ])
  })
})

describe('parseBullets', () => {
  it('parses - prefixed bullets', () => {
    const text = '- Resolved failing tests\n- Committed authentication fixes'
    expect(parseBullets(text)).toEqual(['Resolved failing tests', 'Committed authentication fixes'])
  })

  it('parses • prefixed bullets (Slack-formatted)', () => {
    const text = '• Added authentication dependencies\n• Pushed to remote'
    expect(parseBullets(text)).toEqual(['Added authentication dependencies', 'Pushed to remote'])
  })

  it('filters empty lines', () => {
    expect(parseBullets('- First bullet\n\n- Second bullet\n')).toEqual(['First bullet', 'Second bullet'])
  })

  it('handles a single bullet', () => {
    expect(parseBullets('- Only one thing done today')).toEqual(['Only one thing done today'])
  })

  it('returns empty array for empty string', () => {
    expect(parseBullets('')).toEqual([])
  })

  it('returns empty array for whitespace only', () => {
    expect(parseBullets('   \n  \n')).toEqual([])
  })

  it('trims whitespace from bullet text', () => {
    expect(parseBullets('-   Extra spaces   ')).toEqual(['Extra spaces'])
  })
})

describe('workscribe summary --week', () => {
  beforeEach(() => {
    mockReadConfig.mockReturnValue(BASE_CONFIG)
    vi.mocked(chooseDayScope).mockReturnValue(WHOLE_DAY)
    vi.mocked(loadDayThreads).mockReturnValue([
      block([thread([row({ category: 'shipping', repo_name: 'my-app' })], { repoName: 'my-app' })], {
        date: '2026-08-17',
      }),
    ])
    mockCreateSummaryWriter.mockReturnValue({
      summarizeWeek: vi.fn().mockResolvedValue('# Week summary\n- Shipped a fix'),
    })
    mockFs.existsSync.mockReturnValue(false)
  })

  it('generates and outputs a weekly summary', async () => {
    await makeProgram().parseAsync(['summary', '--week'], { from: 'user' })
    expect(mockLog.plain).toHaveBeenCalledWith(expect.stringContaining('Week summary'))
  })

  it('takes --all and --project, and chooses the scope as the day does', async () => {
    await makeProgram().parseAsync(['summary', '--week', '--project', 'api'], { from: 'user' })

    expect(chooseDayScope).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ project: 'api' }))
    expect(mockLog.plain).toHaveBeenCalledWith(expect.stringContaining('Week summary'))
  })

  it('exits with the error when the weekly digest fails', async () => {
    mockCreateSummaryWriter.mockReturnValue({ summarizeWeek: vi.fn().mockRejectedValue(new Error('disk full')) })
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never)
    onTestFinished(() => exitSpy.mockRestore())

    await makeProgram().parseAsync(['summary', '--week'], { from: 'user' })

    expect(mockLog.error).toHaveBeenCalledWith('disk full')
    expect(exitSpy).toHaveBeenCalledWith(1)
  })

  it('prints exactly what `week` prints, through the same handler, and takes --by', async () => {
    const summarizeWeek = vi.fn().mockResolvedValue('## my-app\n\n### main — Mon 17 Aug\n- Shipped a fix')
    mockCreateSummaryWriter.mockReturnValue({ summarizeWeek })
    const program = makeProgram()
    registerWeek(program)

    await program.parseAsync(['summary', '--week', '--by', 'day'], { from: 'user' })
    const fromSummary = mockLog.plain.mock.calls.slice()
    mockLog.plain.mockClear()
    await program.parseAsync(['week', '--by', 'day'], { from: 'user' })

    expect(mockLog.plain.mock.calls).toEqual(fromSummary)
    expect(summarizeWeek.mock.calls[0]).toEqual(summarizeWeek.mock.calls[1])
    expect(summarizeWeek.mock.calls[0][0].by).toBe('day')
  })

  it('refuses --by without --week, before reading anything', async () => {
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation((() => {
      throw new Error('exit')
    }) as never)
    onTestFinished(() => exitSpy.mockRestore())

    await expect(makeProgram().parseAsync(['summary', '--by', 'day'], { from: 'user' })).rejects.toThrow('exit')

    expect(mockLog.error).toHaveBeenCalledWith('--by only applies to --week')
    expect(requireThreadData).not.toHaveBeenCalled()
  })

  it('passes --format through to the week', async () => {
    mockCreateSummaryWriter.mockReturnValue({ summarizeWeek: vi.fn().mockResolvedValue('## my-app\n- Shipped') })

    await makeProgram().parseAsync(['summary', '--week', '--format', 'text'], { from: 'user' })

    expect(mockLog.plain).toHaveBeenCalledTimes(1)
    expect(mockLog.plain).toHaveBeenCalledWith('my-app\n- Shipped')
  })

  it('renders the digest fresh every time and writes no weekly cache', async () => {
    await makeProgram().parseAsync(['summary', '--week'], { from: 'user' })

    expect(mockFs.readFileSync).not.toHaveBeenCalled()
    expect(mockFs.writeFileSync).not.toHaveBeenCalled()
  })
})

describe('workscribe summary (daily)', () => {
  const SHIPPING_EVENT = row({
    id: 1,
    category: 'shipping',
    command: 'git commit -m "fix: bug"',
    metadata: '{"message":"fix: bug"}',
    exit_code: 0,
    duration_ms: null,
    branch: 'main',
    captured_at: '2026-08-17T09:00:00.000Z',
    cwd: '/Users/dev/my-app',
    repo_name: 'my-app',
  })
  const OTHER_EVENT = row({
    id: 1,
    category: 'other',
    metadata: '{"hint":"make deploy","tool":"make","target":"deploy"}',
    exit_code: 0,
    duration_ms: 1200,
    branch: 'main',
    captured_at: '2026-08-17T09:30:00.000Z',
  })
  const MY_APP = thread([SHIPPING_EVENT], {
    id: 1,
    projectId: 4,
    repoName: 'my-app',
    key: 'my-app|2026-08-17T09:00:00.000Z',
    startedAt: '2026-08-17T09:00:00.000Z',
    endedAt: '2026-08-17T10:00:00.000Z',
  })
  const API = thread([{ ...SHIPPING_EVENT, id: 2, cwd: '/Users/dev/api', repo_name: 'api' }], {
    id: 2,
    projectId: 5,
    repoName: 'api',
    key: 'api|2026-08-17T09:00:00.000Z',
    startedAt: '2026-08-17T09:00:00.000Z',
    endedAt: '2026-08-17T10:00:00.000Z',
  })

  /** A stored summary anchored to the my-app thread. */
  function savedRow(engine: string, text: string): SummaryRow {
    return {
      id: 1,
      scope: 'session',
      project_id: 4,
      first_event_id: 1,
      last_event_id: 1,
      engine: engine as SummaryRow['engine'],
      text,
      created_at: '2026-08-17T10:00:00.000Z',
      source_key: MY_APP.key,
      origin: 'saved',
      anchor_source: 'thread',
      is_mixed: 0,
    }
  }

  /** Each thread in a block of its own, unless `together`. */
  function dayOf(threads = [MY_APP], { summaries = [] as SummaryRow[], together = false } = {}) {
    const blocks = together
      ? [block(threads, { date: '2026-08-17', summaries })]
      : threads.map((member, index) =>
          block([member], { id: index + 1, date: '2026-08-17', summaries: index === 0 ? summaries : [] })
        )
    vi.mocked(loadDayThreads).mockReturnValue(blocks)
  }

  // The writer returns each thread's finished story, heading included
  function mockSummarize(bullets = '- Shipped a fix') {
    const summarize = vi.fn(
      async (payload: DaySummaryPayload) => `${formatSessionHeading(payload.sessions[0])}\n${bullets}`
    )
    mockCreateSummaryWriter.mockReturnValue({ summarize })
    return summarize
  }

  beforeEach(() => {
    mockReadConfig.mockReturnValue(BASE_CONFIG)
    vi.mocked(chooseDayScope).mockReturnValue(WHOLE_DAY)
    dayOf()
  })

  describe('the scope (WOR-198)', () => {
    const inMyApp = chosenProject({
      projectId: 4,
      directory: '/Users/dev/my-app',
      label: 'workscribe/my-app',
      projects: [{ id: 4, paths: ['/Users/dev/my-app'] }],
    })
    // MY_APP is project 4 and API project 5, as the fixtures above build them; their events carry the project they belong to
    const twoProjects = () => {
      const mine = {
        ...MY_APP,
        events: MY_APP.events.map((event) => ({ ...event, project_id: 4, cwd: '/Users/dev/my-app' })),
      }
      const other = { ...API, events: API.events.map((event) => ({ ...event, project_id: 5, cwd: '/Users/dev/api' })) }
      dayOf([mine, other], { together: true })
    }
    const printed = () => mockLog.plain.mock.calls.map(([line]) => String(line)).join('\n')

    it('shows only the current project, says what it hid, and counts its own time', async () => {
      twoProjects()
      mockSummarize()
      vi.mocked(chooseDayScope).mockReturnValue(inMyApp)

      await makeProgram().parseAsync(['summary'], { from: 'user' })

      expect(printed()).toContain('## my-app')
      expect(printed()).not.toContain('## api')
      expect(printed()).toContain('Alongside: api')
      expect(printed()).toContain('Time worked in workscribe/my-app:')
      expect(printed()).toContain('1 other project had activity today. Use --all to see them.')
    })

    it('passes `--all`, `--project`, the setting and the directory to the choice of scope', async () => {
      mockSummarize()

      await makeProgram().parseAsync(['summary', '--all'], { from: 'user' })
      await makeProgram().parseAsync(['summary', '--project', 'api'], { from: 'user' })

      expect(chooseDayScope).toHaveBeenNthCalledWith(
        1,
        expect.anything(),
        expect.objectContaining({ all: true, setting: 'cwd' })
      )
      expect(chooseDayScope).toHaveBeenNthCalledWith(2, expect.anything(), expect.objectContaining({ project: 'api' }))
      expect(vi.mocked(chooseDayScope).mock.calls[0][1].directory).toEqual(expect.any(String))
    })

    it('says so, and stops, when `--project` or the scope cannot be chosen', async () => {
      throwOnExit()
      vi.mocked(chooseDayScope).mockReturnValue({ ok: false, message: 'No project named "x"' })

      await expect(makeProgram().parseAsync(['summary', '--project', 'x'], { from: 'user' })).rejects.toThrow('exit')

      expect(mockLog.error).toHaveBeenCalledWith('No project named "x"')
    })

    it('says the scope cannot be chosen even on a day with no activity, as on a busy one', async () => {
      throwOnExit()
      vi.mocked(loadDayThreads).mockReturnValue([])
      vi.mocked(chooseDayScope).mockReturnValue({ ok: false, message: 'No project named "typo"' })

      await expect(
        makeProgram().parseAsync(['summary', '--project', 'typo', '--date', '2026-08-01'], { from: 'user' })
      ).rejects.toThrow('exit')

      expect(mockLog.error).toHaveBeenCalledWith('No project named "typo"')
    })

    it('words the footer with the date when the day is not today', async () => {
      twoProjects()
      mockSummarize()
      vi.mocked(chooseDayScope).mockReturnValue(inMyApp)

      await makeProgram().parseAsync(['summary', '--date', '2026-08-10'], { from: 'user' })

      expect(printed()).toContain('1 other project had activity on 2026-08-10. Use --all to see them.')
    })

    it('shows the whole day, with no footer, from `~`', async () => {
      twoProjects()
      mockSummarize()
      vi.mocked(chooseDayScope).mockReturnValue({ ...WHOLE_DAY, scope: { kind: 'all', reason: 'home' } })

      await makeProgram().parseAsync(['summary'], { from: 'user' })

      expect(printed()).toContain('## api')
      expect(printed()).not.toContain('other project')
      expect(printed()).toContain('Time worked: ')
    })

    it('lists the events of the scope only with --verbose', async () => {
      twoProjects()
      mockSummarize()
      vi.mocked(chooseDayScope).mockReturnValue(inMyApp)

      await makeProgram().parseAsync(['summary', '--verbose'], { from: 'user' })

      expect(printed()).toContain('Captured events (--verbose)')
      expect(printed()).toContain('my-app (main)')
      expect(printed()).not.toContain('api (main)')
    })

    it('says what is empty, and what was hidden, when nothing is in scope', async () => {
      twoProjects()
      mockSummarize()
      vi.mocked(chooseDayScope).mockReturnValue({
        ...inMyApp,
        scope: { kind: 'project', projectId: 99, directory: '' },
        projects: [],
        label: 'nothing',
      })

      await makeProgram().parseAsync(['summary'], { from: 'user' })

      expect(mockLog.plain).toHaveBeenCalledWith(
        'No activity in nothing on 2026-08-17; 2 other projects had activity (--all)'
      )
    })

    it('prints the empty scope as plain text for `--format text`, and as a document for `--format json`', async () => {
      twoProjects()
      mockSummarize()
      vi.mocked(chooseDayScope).mockReturnValue({
        ...inMyApp,
        scope: { kind: 'project', projectId: 99, directory: '' },
        projects: [],
        label: 'nothing',
      })

      await makeProgram().parseAsync(['summary', '--format', 'text'], { from: 'user' })
      await makeProgram().parseAsync(['summary', '--format', 'json'], { from: 'user' })

      const [text, json] = mockLog.plain.mock.calls.map(([line]) => String(line))
      expect(text).toContain('No activity in nothing')
      expect(JSON.parse(json)).toMatchObject({
        sessions: [],
        activeMinutes: 0,
        scope: { kind: 'project', name: 'nothing' },
        hidden: { projects: 2 },
      })
    })

    it('adds the scope and what is hidden to the JSON, keeping its shape', async () => {
      twoProjects()
      mockSummarize()
      vi.mocked(chooseDayScope).mockReturnValue(inMyApp)

      await makeProgram().parseAsync(['summary', '--format', 'json'], { from: 'user' })

      const document = JSON.parse(String(mockLog.plain.mock.calls[0][0]))
      expect(document.sessions.map((session: { project: string }) => session.project)).toEqual(['my-app'])
      expect(document).toMatchObject({
        date: '2026-08-17',
        scope: { kind: 'project', name: 'workscribe/my-app' },
        hidden: { projects: 1 },
      })
      expect(document.sessions[0]).toHaveProperty('alongside', ['api'])
    })

    it('says the whole day has no scope in the JSON, and nothing is hidden', async () => {
      mockSummarize()

      await makeProgram().parseAsync(['summary', '--format', 'json'], { from: 'user' })

      expect(JSON.parse(String(mockLog.plain.mock.calls[0][0]))).toMatchObject({
        scope: { kind: 'all' },
        hidden: { projects: 0 },
      })
    })

    it('puts no console line in the text format', async () => {
      twoProjects()
      mockSummarize()
      vi.mocked(chooseDayScope).mockReturnValue(inMyApp)

      await makeProgram().parseAsync(['summary', '--format', 'text'], { from: 'user' })

      expect(printed()).not.toContain('other project')
      expect(printed()).toContain('Time worked in workscribe/my-app:')
    })

    it('says a folder nothing is recorded for shows the whole day', async () => {
      mockSummarize()
      vi.mocked(chooseDayScope).mockReturnValue({ ...WHOLE_DAY, scope: { kind: 'all', reason: 'unknown' } })

      await makeProgram().parseAsync(['summary'], { from: 'user' })

      expect(printed()).toContain('Nothing is recorded for')
      expect(printed()).toContain('so this shows the whole day')
    })

    it('posts the whole day from inside a project, however it is shown', async () => {
      twoProjects()
      mockSummarize()
      vi.mocked(chooseDayScope).mockReturnValue(inMyApp)

      await makeProgram().parseAsync(['summary', '--webhook', 'https://example.com/hook'], { from: 'user' })

      const [, posted] = vi.mocked(postToWebhook).mock.calls[0]
      expect(String(posted)).toContain('## my-app')
      expect(String(posted)).toContain('## api')
      expect(String(posted)).toContain('Time worked: ')
      expect(printed()).not.toContain('## api')
    })

    it("posts only the project's day with `--project`, as it is shown", async () => {
      twoProjects()
      mockSummarize()
      vi.mocked(chooseDayScope).mockReturnValue(inMyApp)

      await makeProgram().parseAsync(['summary', '--project', 'my-app', '--webhook', 'https://example.com/hook'], {
        from: 'user',
      })

      const [, posted] = vi.mocked(postToWebhook).mock.calls[0]
      expect(String(posted)).toContain('## my-app')
      expect(String(posted)).not.toContain('## api')
      expect(String(posted)).toContain('Time worked in workscribe/my-app:')
    })

    it('posts everything with `--all`', async () => {
      twoProjects()
      mockSummarize()

      await makeProgram().parseAsync(['summary', '--all', '--webhook', 'https://example.com/hook'], { from: 'user' })

      const [, posted] = vi.mocked(postToWebhook).mock.calls[0]
      expect(String(posted)).toContain('## my-app')
      expect(String(posted)).toContain('## api')
    })

    it('posts nothing for `--project` when the project had no activity that day', async () => {
      dayOf([API])
      mockSummarize()
      vi.mocked(chooseDayScope).mockReturnValue({ ...inMyApp, projects: [{ id: 99, paths: ['/Users/dev/nothing'] }] })

      await makeProgram().parseAsync(['summary', '--project', 'my-app', '--webhook', 'https://example.com/hook'], {
        from: 'user',
      })

      expect(postToWebhook).not.toHaveBeenCalled()
    })
  })

  describe("the hint that Claude Code's recaps are off", () => {
    const withClaude = thread([SHIPPING_EVENT], {
      id: 1,
      projectId: 4,
      repoName: 'my-app',
      key: 'my-app|2026-08-17T09:00:00.000Z',
      startedAt: '2026-08-17T09:00:00.000Z',
      endedAt: '2026-08-17T10:00:00.000Z',
      agentSessions: [
        {
          id: 1,
          source: 'claude-code',
          sessionId: 's',
          startedAt: '2026-08-17T09:00:00.000Z',
          lastSeenAt: '2026-08-17T10:00:00.000Z',
          endedAt: null,
          recap: null,
          recaps: [],
        },
      ],
    })
    const printedLines = () => mockLog.plain.mock.calls.map(([line]) => String(line))
    const hinted = () => printedLines().some((line) => line.includes('recaps are off'))

    beforeEach(() => {
      vi.mocked(loadDayThreads).mockReturnValue([block([withClaude], { date: '2026-08-17' })])
      mockSummarize()
    })

    it('is printed after the day, when the setting is off', async () => {
      mockReadConfig.mockReturnValue({ ...BASE_CONFIG, capture: { agentMessages: false } })

      await makeProgram().parseAsync(['summary'], { from: 'user' })

      expect(hinted()).toBe(true)
    })

    it('is not printed with the setting on, or in any other format', async () => {
      mockReadConfig.mockReturnValue({ ...BASE_CONFIG, capture: { agentMessages: true } })
      await makeProgram().parseAsync(['summary'], { from: 'user' })
      expect(hinted()).toBe(false)

      mockReadConfig.mockReturnValue({ ...BASE_CONFIG, capture: { agentMessages: false } })
      for (const format of ['json', 'text']) {
        await makeProgram().parseAsync(['summary', '--format', format], { from: 'user' })
      }
      expect(hinted()).toBe(false)
    })

    it('is not printed for a day told in the agent’s words: nothing the setting changes is shown', async () => {
      mockReadConfig.mockReturnValue({ ...BASE_CONFIG, capture: { agentMessages: false } })
      vi.mocked(loadDayThreads).mockReturnValue([
        block([withClaude], { date: '2026-08-17', summaries: [savedRow('skill', '## my-app\n- Saved')] }),
      ])

      await makeProgram().parseAsync(['summary', '--agent'], { from: 'user' })

      expect(hinted()).toBe(false)
    })
  })

  it('summarizes each thread separately and saves nothing', async () => {
    dayOf([MY_APP, API])
    const summarize = mockSummarize()

    await makeProgram().parseAsync(['summary'], { from: 'user' })

    expect(loadDayThreads).toHaveBeenCalledWith('2026-08-17')
    expect(summarize).toHaveBeenCalledTimes(2)
    expect(summarize.mock.calls.map(([payload]) => payload.sessions.map((session) => session.project))).toEqual([
      ['my-app'],
      ['api'],
    ])
    expect(summarize).toHaveBeenNthCalledWith(1, {
      date: '2026-08-17',
      sessions: [
        {
          date: '2026-08-17',
          project: 'my-app',
          branch: 'main',
          branches: ['main'],
          startTime: '09:00',
          endTime: '09:00',
          durationMinutes: 60,
          activeMinutes: 30,
          projectId: 4,
          stack: null,
          alongside: [],
          events: [
            {
              category: 'shipping',
              metadata: { message: 'fix: bug' },
              exitCode: 0,
              durationMs: null,
              branch: 'main',
              capturedAt: '2026-08-17T09:00:00.000Z',
              source: 'shell',
            },
          ],
          commits: [
            {
              hash: null,
              subject: 'fix: bug',
              committedAt: '2026-08-17T09:00:00.000Z',
              branch: 'main',
              source: 'shell',
            },
          ],
        },
      ],
    })
    expect(mockSaveThreadSummary).not.toHaveBeenCalled()
    expect(mockLog.plain).toHaveBeenCalledWith(expect.stringContaining('## my-app\n'))
  })

  it('names the projects worked alongside under each section, and ends with the time worked', async () => {
    dayOf([MY_APP, API], { together: true })
    mockSummarize()

    await makeProgram().parseAsync(['summary'], { from: 'user' })

    expect(mockLog.plain).toHaveBeenCalledWith(
      [
        '## my-app\n- Shipped a fix\nAlongside: api',
        '## api\n- Shipped a fix\nAlongside: my-app',
        'Time worked: 1h',
      ].join('\n\n')
    )
  })

  it('says there was no activity for a day with no blocks', async () => {
    vi.mocked(loadDayThreads).mockReturnValue([])
    const summarize = mockSummarize()

    await makeProgram().parseAsync(['summary'], { from: 'user' })

    expect(mockLog.plain).toHaveBeenCalledWith('No activity captured for 2026-08-17')
    expect(summarize).not.toHaveBeenCalled()
  })

  describe('a day whose events were removed (WOR-179)', () => {
    const KEPT = ['## api (main) — 1h\n\nFixed the refresh race.']

    it('shows the summaries saved for it, with a note saying the activity is gone', async () => {
      vi.mocked(loadDayThreads).mockReturnValue([])
      vi.mocked(keptSummariesOf).mockReturnValue(KEPT)
      const summarize = mockSummarize()

      await makeProgram().parseAsync(['summary', '--date', '2026-08-01'], { from: 'user' })

      expect(keptSummariesOf).toHaveBeenCalledWith('2026-08-01')
      const printed = mockLog.plain.mock.calls.map((call) => String(call[0])).join('\n')
      expect(printed).toContain('Fixed the refresh race.')
      expect(printed).toContain('has been removed')
      expect(printed).not.toContain('No activity captured')
      expect(summarize).not.toHaveBeenCalled()
    })

    const inAnApp = chosenProject({
      projectId: 4,
      directory: '/Users/dev/my-app',
      label: 'my-app',
      projects: [{ id: 4, paths: ['/Users/dev/my-app'] }],
    })

    it('says the summaries kept are the whole day when a scope was asked for', async () => {
      vi.mocked(loadDayThreads).mockReturnValue([])
      vi.mocked(keptSummariesOf).mockReturnValue(KEPT)
      vi.mocked(chooseDayScope).mockReturnValue(inAnApp)

      await makeProgram().parseAsync(['summary', '--date', '2026-08-01'], { from: 'user' })

      expect(mockLog.plain).toHaveBeenCalledWith(expect.stringContaining('summaries kept for the whole day'))
    })

    it('keeps JSON to the document even when a scope was asked for', async () => {
      vi.mocked(loadDayThreads).mockReturnValue([])
      vi.mocked(keptSummariesOf).mockReturnValue(KEPT)
      vi.mocked(chooseDayScope).mockReturnValue(inAnApp)

      await makeProgram().parseAsync(['summary', '--date', '2026-08-01', '--format', 'json'], { from: 'user' })

      expect(mockLog.plain).toHaveBeenCalledTimes(1)
    })

    it('still says there was no activity for a day that never had any', async () => {
      vi.mocked(loadDayThreads).mockReturnValue([])
      vi.mocked(keptSummariesOf).mockReturnValue([])

      await makeProgram().parseAsync(['summary', '--date', '2026-08-02'], { from: 'user' })

      expect(mockLog.plain).toHaveBeenCalledWith('No activity captured for 2026-08-02')
    })

    it('prints only JSON with the json format, so it can be piped', async () => {
      vi.mocked(loadDayThreads).mockReturnValue([])
      vi.mocked(keptSummariesOf).mockReturnValue(KEPT)

      await makeProgram().parseAsync(['summary', '--date', '2026-08-01', '--format', 'json'], { from: 'user' })

      expect(mockLog.plain).toHaveBeenCalledTimes(1)
      expect(JSON.parse(String(mockLog.plain.mock.calls[0][0]))).toEqual({
        date: '2026-08-01',
        activeMinutes: null,
        sessions: [],
        activityRemoved: true,
        keptSummaries: KEPT,
      })
    })
  })

  it("stops before reading the day while the data upgrade isn't finished", async () => {
    vi.mocked(requireThreadData).mockImplementationOnce(() => {
      throw new Error('exit')
    })
    mockSummarize()

    await expect(makeProgram().parseAsync(['summary'], { from: 'user' })).rejects.toThrow('exit')

    expect(loadDayThreads).not.toHaveBeenCalled()
  })

  it('lifts the hint out of other events and strips hint/tool from metadata', async () => {
    dayOf([{ ...MY_APP, events: [OTHER_EVENT] }])
    const summarize = mockSummarize()

    await makeProgram().parseAsync(['summary'], { from: 'user' })

    const [event] = summarize.mock.calls[0][0].sessions[0].events
    expect(event).toEqual({
      category: 'other',
      hint: 'make deploy',
      metadata: { target: 'deploy' },
      exitCode: 0,
      durationMs: 1200,
      branch: 'main',
      capturedAt: '2026-08-17T09:30:00.000Z',
      source: 'shell',
    })
  })

  it('still shows a summary a 1.x AI provider wrote for the thread with --agent, and tells no template', async () => {
    dayOf([MY_APP], { summaries: [savedRow('provider', '## my-app — 1h\n- Cached work')] })
    const summarize = mockSummarize()

    await makeProgram().parseAsync(['summary', '--agent'], { from: 'user' })

    expect(summarize).not.toHaveBeenCalled()
    expect(mockLog.plain).toHaveBeenCalledWith('## my-app — 1h\n- Cached work\n\nTime worked: 1h')
  })

  it('tells the template, not a 1.x summary, without --agent, and says one is saved', async () => {
    dayOf([MY_APP], { summaries: [savedRow('provider', '## my-app — 1h\n- Cached work')] })
    const summarize = mockSummarize()

    await makeProgram().parseAsync(['summary'], { from: 'user' })

    expect(summarize).toHaveBeenCalledTimes(1)
    expect(mockLog.plain).not.toHaveBeenCalledWith(expect.stringContaining('Cached work'))
    expect(mockLog.plain).toHaveBeenCalledWith(
      expect.stringContaining('1 session has an agent summary saved — workscribe summary --agent shows it')
    )
  })

  it('prints JSON when summary.format is json, with active time and the projects alongside', async () => {
    mockReadConfig.mockReturnValue({ ...BASE_CONFIG, summary: { format: 'json' } })
    mockSummarize('- First thing\n- Second thing')

    await makeProgram().parseAsync(['summary'], { from: 'user' })

    const expected = {
      date: '2026-08-17',
      activeMinutes: 40,
      scope: { kind: 'all' },
      hidden: { projects: 0 },
      sessions: [
        {
          project: 'my-app',
          branch: 'main',
          durationMinutes: 60,
          activeMinutes: 30,
          alongside: [],
          bullets: ['First thing', 'Second thing'],
        },
      ],
    }
    expect(mockLog.plain).toHaveBeenCalledWith(JSON.stringify(expected, null, 2))
  })

  it('keeps the alongside and time-worked lines out of the JSON bullets', async () => {
    mockReadConfig.mockReturnValue({ ...BASE_CONFIG, summary: { format: 'json' } })
    dayOf([MY_APP, API], { together: true })
    mockSummarize()

    await makeProgram().parseAsync(['summary'], { from: 'user' })

    const json = JSON.parse(mockLog.plain.mock.calls[0][0])
    expect(json.sessions.map((session: { alongside: string[] }) => session.alongside)).toEqual([['api'], ['my-app']])
    expect(json.sessions[0].bullets).toEqual(['Shipped a fix'])
  })

  it('prints only the JSON in JSON mode — no saved-summary note or footer', async () => {
    mockReadConfig.mockReturnValue({ ...BASE_CONFIG, summary: { format: 'json' } })
    dayOf([MY_APP], { summaries: [savedRow('skill', '## my-app — 1h\n- From the skill')] })
    mockSummarize()

    await makeProgram().parseAsync(['summary'], { from: 'user' })

    expect(mockLog.plain).toHaveBeenCalledTimes(1)
    expect(() => JSON.parse(mockLog.plain.mock.calls[0][0])).not.toThrow()
  })

  it('keeps stdout to the JSON with --slack: posting status goes to stderr', async () => {
    mockReadConfig.mockReturnValue({
      ...BASE_CONFIG,
      summary: { format: 'json' },
      integrations: { slackWebhook: 'https://hooks.slack.com/services/T/B/X' },
    })
    mockIsSlackWebhookUrl.mockReturnValue(true)
    mockSummarize()

    await makeProgram().parseAsync(['summary', '--slack'], { from: 'user' })

    expect(mockLog.plain).toHaveBeenCalledTimes(1)
    expect(mockLog.notice).toHaveBeenCalledWith('Posted.')
  })

  it('skips --verbose in JSON mode, saying why on stderr', async () => {
    mockReadConfig.mockReturnValue({ ...BASE_CONFIG, summary: { format: 'json' } })
    mockSummarize()

    await makeProgram().parseAsync(['summary', '--verbose'], { from: 'user' })

    expect(mockLog.plain).toHaveBeenCalledTimes(1)
    expect(mockLog.notice).toHaveBeenCalledWith(expect.stringContaining('--verbose is skipped'))
  })

  it('prints only plain text with --format text: no markdown, saved note or footer', async () => {
    dayOf([MY_APP], { summaries: [savedRow('skill', '## my-app — 1h\n* **From** the `skill`')] })
    mockSummarize()

    await makeProgram().parseAsync(['summary', '--agent', '--format', 'text'], { from: 'user' })

    expect(mockLog.plain).toHaveBeenCalledTimes(1)
    const text = mockLog.plain.mock.calls[0][0]
    expect(text).toContain('my-app — 1h\n- From the skill')
    expect(text).toContain('Time worked:')
    expect(text).not.toMatch(/##|\*\*|`/)
  })

  it('prints plain text when summary.format is text', async () => {
    mockReadConfig.mockReturnValue({ ...BASE_CONFIG, summary: { format: 'text' } })
    mockSummarize()

    await makeProgram().parseAsync(['summary'], { from: 'user' })

    expect(mockLog.plain).toHaveBeenCalledTimes(1)
    expect(mockLog.plain.mock.calls[0][0]).not.toContain('##')
  })

  it('lets --format override summary.format, in both directions', async () => {
    mockSummarize()
    mockReadConfig.mockReturnValue({ ...BASE_CONFIG, summary: { format: 'text' } })

    await makeProgram().parseAsync(['summary', '--format', 'markdown'], { from: 'user' })

    expect(mockLog.plain).toHaveBeenCalledWith(expect.stringContaining('## '))

    mockLog.plain.mockClear()
    mockReadConfig.mockReturnValue({ ...BASE_CONFIG, summary: { format: 'json' } })

    await makeProgram().parseAsync(['summary', '--format', 'text'], { from: 'user' })

    expect(mockLog.plain).toHaveBeenCalledTimes(1)
    expect(() => JSON.parse(mockLog.plain.mock.calls[0][0])).toThrow()
  })

  it('skips --verbose in text mode, saying why on stderr', async () => {
    mockSummarize()

    await makeProgram().parseAsync(['summary', '--format', 'text', '--verbose'], { from: 'user' })

    expect(mockLog.plain).toHaveBeenCalledTimes(1)
    expect(mockLog.notice).toHaveBeenCalledWith(expect.stringContaining('--verbose is skipped with the text format'))
  })

  it('still posts the markdown in text mode, with its status on stderr', async () => {
    mockSummarize()
    mockIsSlackWebhookUrl.mockReturnValue(false)

    await makeProgram().parseAsync(['summary', '--format', 'text', '--webhook', 'https://example.com/hook'], {
      from: 'user',
    })

    expect(mockPostToWebhook).toHaveBeenCalledWith('https://example.com/hook', expect.stringContaining('## my-app'))
    expect(mockLog.plain).toHaveBeenCalledTimes(1)
    expect(mockLog.notice).toHaveBeenCalledWith('Posted.')
  })

  it('rejects an unknown --format before reading anything', async () => {
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(() => {
      throw new Error('exit')
    })
    onTestFinished(() => exitSpy.mockRestore())

    await expect(makeProgram().parseAsync(['summary', '--format', 'xml'], { from: 'user' })).rejects.toThrow('exit')

    expect(mockLog.error).toHaveBeenCalledWith('--format must be markdown, json or text')
    expect(requireThreadData).not.toHaveBeenCalled()
  })

  it('posts the full summary, time worked included, to --webhook', async () => {
    mockSummarize()
    mockIsSlackWebhookUrl.mockReturnValue(false)

    await makeProgram().parseAsync(['summary', '--webhook', 'https://example.com/hook'], { from: 'user' })

    expect(mockPostToWebhook).toHaveBeenCalledWith(
      'https://example.com/hook',
      '## my-app\n- Shipped a fix\n\nTime worked: 1h'
    )
  })

  it('serves a summary migrated from the 1.x sessions table', async () => {
    dayOf([MY_APP], { summaries: [savedRow('legacy', '## my-app — 1h\n- From 1.x')] })
    const summarize = mockSummarize()

    await makeProgram().parseAsync(['summary', '--agent'], { from: 'user' })

    expect(summarize).not.toHaveBeenCalled()
    expect(mockLog.plain).toHaveBeenCalledWith('## my-app — 1h\n- From 1.x\n\nTime worked: 1h')
  })

  it('never serves a stored template summary — the template always renders fresh', async () => {
    dayOf([MY_APP], { summaries: [savedRow('template', '## my-app — 1h\n- Template text')] })
    const summarize = mockSummarize()

    await makeProgram().parseAsync(['summary'], { from: 'user' })

    expect(summarize).toHaveBeenCalledTimes(1)
  })

  it('shows the summary the agent skill saved for the thread with --agent, and renders no template', async () => {
    dayOf([MY_APP], { summaries: [savedRow('skill', '## my-app (main) — 1h\n- Written by the agent')] })
    const summarize = mockSummarize()

    await makeProgram().parseAsync(['summary', '--agent'], { from: 'user' })

    expect(summarize).not.toHaveBeenCalled()
    expect(mockLog.plain).toHaveBeenCalledWith('## my-app (main) — 1h\n- Written by the agent\n\nTime worked: 1h')
    expect(mockLog.plain).not.toHaveBeenCalledWith(expect.stringContaining('agent summary saved'))
  })

  it('renders the template for a thread with a saved skill summary, so the work after it is told', async () => {
    dayOf([MY_APP], { summaries: [savedRow('skill', '## my-app (main) — 1h\n- Written by the agent')] })
    const summarize = mockSummarize()

    await makeProgram().parseAsync(['summary'], { from: 'user' })

    expect(summarize).toHaveBeenCalledTimes(1)
    expect(mockLog.plain).toHaveBeenCalledWith('## my-app\n- Shipped a fix\n\nTime worked: 1h')
    expect(mockLog.plain).not.toHaveBeenCalledWith(expect.stringContaining('Written by the agent'))
  })

  it('says, under --agent, how many events came after a summary was written', async () => {
    dayOf([MY_APP], {
      summaries: [
        { ...savedRow('skill', '## my-app — 1h\n- Written by the agent'), created_at: '2026-08-17T08:00:00.000Z' },
      ],
    })
    mockSummarize()

    await makeProgram().parseAsync(['summary', '--agent'], { from: 'user' })

    expect(mockLog.plain).toHaveBeenCalledWith(expect.stringContaining('my-app: 1 event since the summary was written'))
  })

  it('says nothing about newer work for a summary written after all of its thread’s events', async () => {
    dayOf([MY_APP], { summaries: [savedRow('skill', '## my-app — 1h\n- Written by the agent')] })
    mockSummarize()

    await makeProgram().parseAsync(['summary', '--agent'], { from: 'user' })

    expect(mockLog.plain).not.toHaveBeenCalledWith(expect.stringContaining('since the summary was written'))
  })

  it('says there is no agent summary, once, when none is saved for the day, and tells no template', async () => {
    const summarize = mockSummarize()

    await makeProgram().parseAsync(['summary', '--agent'], { from: 'user' })

    expect(mockLog.plain).toHaveBeenCalledWith('No agent summary saved for 2026-08-17.')
    expect(summarize).not.toHaveBeenCalled()
  })

  it('posts the template by default, and the agent summaries with --agent', async () => {
    dayOf([MY_APP], { summaries: [savedRow('skill', '## my-app — 1h\n- Written by the agent')] })
    mockSummarize()

    await makeProgram().parseAsync(['summary', '--webhook', 'https://example.com/hook'], { from: 'user' })
    await makeProgram().parseAsync(['summary', '--agent', '--webhook', 'https://example.com/hook'], { from: 'user' })

    expect(mockPostToWebhook.mock.calls.map((call) => call[1])).toEqual([
      '## my-app\n- Shipped a fix\n\nTime worked: 1h',
      '## my-app — 1h\n- Written by the agent\n\nTime worked: 1h',
    ])
  })

  it('posts nothing with --agent when no agent summary is saved, instead of sections that say so', async () => {
    dayOf([MY_APP, API])
    mockSummarize()

    await makeProgram().parseAsync(['summary', '--agent', '--webhook', 'https://example.com/hook'], { from: 'user' })

    expect(mockPostToWebhook).not.toHaveBeenCalled()
  })

  it('refuses --agent for the week, which is built later', async () => {
    throwOnExit()

    await expect(makeProgram().parseAsync(['summary', '--week', '--agent'], { from: 'user' })).rejects.toThrow()

    expect(mockLog.error).toHaveBeenCalledWith(expect.stringContaining('--agent is not available for the week yet'))
  })

  it('shows the kept summaries of a day whose events were removed, with or without --agent', async () => {
    vi.mocked(loadDayThreads).mockReturnValue([])
    vi.mocked(keptSummariesOf).mockReturnValue(['## api (main) — 1h\n\nFixed the refresh race.'])
    mockSummarize()

    for (const args of [['summary'], ['summary', '--agent']]) {
      mockLog.plain.mockClear()
      await makeProgram().parseAsync(args, { from: 'user' })
      const printed = mockLog.plain.mock.calls.map((call) => String(call[0])).join('\n')
      expect(printed).toContain('Fixed the refresh race.')
      expect(printed).toContain('agent summaries that were saved for it')
    }
  })

  it('prefers the skill summary over a 1.x AI summary', async () => {
    dayOf([MY_APP], {
      summaries: [
        savedRow('provider', '## my-app — 1h\n- Provider text'),
        { ...savedRow('skill', '## my-app — 1h\n- Skill text'), id: 2 },
      ],
    })
    mockSummarize()

    await makeProgram().parseAsync(['summary', '--agent'], { from: 'user' })

    expect(mockLog.plain).toHaveBeenCalledWith('## my-app — 1h\n- Skill text\n\nTime worked: 1h')
  })

  it('asks git about every thread the template tells, saved summary or not, and hands the commits to the writer', async () => {
    dayOf([MY_APP, API], { summaries: [savedRow('skill', '## my-app — 1h\n- From the skill')] })
    const gitCommit = { hash: 'a1b2c3d', subject: 'feat: refresh tokens', committedAt: '2026-08-17T09:30:00.000Z' }
    vi.mocked(lookupDayCommits).mockReturnValue([[gitCommit]])
    const summarize = mockSummarize()

    await makeProgram().parseAsync(['summary'], { from: 'user' })

    expect(lookupDayCommits).toHaveBeenCalledWith(
      [
        { cwd: '/Users/dev/my-app', startedAt: MY_APP.startedAt, endedAt: MY_APP.endedAt },
        { cwd: '/Users/dev/api', startedAt: API.startedAt, endedAt: API.endedAt },
      ],
      { budgetMs: 3000 }
    )
    expect(summarize.mock.calls[0][0].sessions[0].commits).toContainEqual(
      expect.objectContaining({ hash: 'a1b2c3d', subject: 'feat: refresh tokens' })
    )
  })

  it('shows only the saved summaries with --agent, and for a thread with none its heading and no template', async () => {
    dayOf([MY_APP, API], { summaries: [savedRow('skill', '## my-app — 1h\n- From the skill')] })
    const summarize = mockSummarize()

    await makeProgram().parseAsync(['summary', '--agent'], { from: 'user' })

    expect(summarize).not.toHaveBeenCalled()
    expect(lookupDayCommits).not.toHaveBeenCalled()
    expect(mockLog.plain).toHaveBeenCalledWith(
      '## my-app — 1h\n- From the skill\n\n## api\nNo agent summary saved for this session.\n\nTime worked: 1h'
    )
  })

  it('turns a saved skill summary into bullets in JSON mode with --agent, saying whose words they are', async () => {
    mockReadConfig.mockReturnValue({ ...BASE_CONFIG, summary: { format: 'json' } })
    dayOf([MY_APP, API], { summaries: [savedRow('skill', '## my-app (main) — 1h\n- First outcome\n- Second outcome')] })
    mockSummarize()

    await makeProgram().parseAsync(['summary', '--agent'], { from: 'user' })

    const [entry, none] = JSON.parse(mockLog.plain.mock.calls[0][0]).sessions
    expect(entry.bullets).toEqual(['First outcome', 'Second outcome'])
    expect(entry.source).toBe('agent')
    expect(entry).not.toHaveProperty('newerEvents')
    expect(none).toMatchObject({ bullets: [], source: 'none' })
  })

  it('counts the work after a saved summary in the JSON with --agent', async () => {
    mockReadConfig.mockReturnValue({ ...BASE_CONFIG, summary: { format: 'json' } })
    dayOf([MY_APP], {
      summaries: [{ ...savedRow('skill', '## my-app — 1h\n- From the skill'), created_at: '2026-08-17T08:00:00.000Z' }],
    })
    mockSummarize()

    await makeProgram().parseAsync(['summary', '--agent'], { from: 'user' })

    expect(JSON.parse(mockLog.plain.mock.calls[0][0]).sessions[0]).toMatchObject({ source: 'agent', newerEvents: 1 })
  })

  it('adds nothing about saved summaries to the JSON without --agent', async () => {
    mockReadConfig.mockReturnValue({ ...BASE_CONFIG, summary: { format: 'json' } })
    dayOf([MY_APP], { summaries: [savedRow('skill', '## my-app — 1h\n- From the skill')] })
    mockSummarize()

    await makeProgram().parseAsync(['summary'], { from: 'user' })

    const [entry] = JSON.parse(mockLog.plain.mock.calls[0][0]).sessions
    expect(Object.keys(entry).sort()).toEqual(
      ['activeMinutes', 'alongside', 'branch', 'bullets', 'durationMinutes', 'project'].sort()
    )
    expect(entry.bullets).toEqual(['Shipped a fix'])
  })

  it('accepts --fresh from older scripts and changes nothing: the template is told either way', async () => {
    dayOf([MY_APP], { summaries: [savedRow('skill', '## my-app — 1h\n- From the skill')] })
    const summarize = mockSummarize()

    await makeProgram().parseAsync(['summary', '--fresh'], { from: 'user' })

    expect(summarize).toHaveBeenCalledTimes(1)
    expect(mockLog.plain).toHaveBeenCalledWith('## my-app\n- Shipped a fix\n\nTime worked: 1h')
  })

  it('names the "elsewhere" thread by its directory', async () => {
    dayOf([
      {
        ...MY_APP,
        projectId: null,
        repoName: null,
        events: [{ ...SHIPPING_EVENT, cwd: '/tmp/scripts', repo_name: null }],
      },
    ])
    mockSummarize()

    await makeProgram().parseAsync(['summary'], { from: 'user' })

    expect(mockLog.plain).toHaveBeenCalledWith(expect.stringContaining('## /tmp/scripts\n'))
  })

  it('warns when --slack is passed but no Slack webhook is configured', async () => {
    mockSummarize()

    await makeProgram().parseAsync(['summary', '--slack'], { from: 'user' })

    expect(mockPostToWebhook).not.toHaveBeenCalled()
    expect(mockLog.warn).toHaveBeenCalledWith(expect.stringContaining('integrations.slackWebhook'))
  })

  it('prints the 2.0 notice once for a 1.x config with AI provider settings', async () => {
    mockReadConfig.mockReturnValue({ ...BASE_CONFIG, ai: { provider: 'anthropic', apiKey: 'sk-old' } })
    mockSummarize()

    await makeProgram().parseAsync(['summary'], { from: 'user' })

    expect(mockLog.notice).toHaveBeenCalledTimes(1)
    expect(mockLog.notice).toHaveBeenCalledWith(expect.stringContaining('AI providers were removed in Workscribe 2.0'))
  })

  it('prints no notice for a 2.0 config', async () => {
    mockSummarize()

    await makeProgram().parseAsync(['summary'], { from: 'user' })

    expect(mockLog.notice).not.toHaveBeenCalled()
  })
})
