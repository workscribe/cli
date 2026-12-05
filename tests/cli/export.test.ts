import { describe, it, expect, vi, beforeEach, onTestFinished } from 'vitest'

vi.mock('../../src/cli/thread-day', () => ({
  requireThreadData: vi.fn(),
  loadDayThreads: vi.fn(),
}))

vi.mock('../../src/summary/writer', () => ({
  createSummaryWriter: vi.fn(),
}))

vi.mock('../../src/config', () => ({
  readConfig: vi.fn(),
}))

// The db module would load node:sqlite
vi.mock('../../src/db', () => ({ getDb: vi.fn(() => ({})) }))

// Which part of the day is exported is decided by `chooseDayScope` (tested on its own): the whole day unless a test says otherwise
vi.mock('../../src/cli/day-scope', () => ({ chooseDayScope: vi.fn(), summaryScopeSetting: vi.fn(() => 'cwd') }))

vi.mock('../../src/cli/kept-day', () => ({ keptSummariesOf: vi.fn(() => []) }))

vi.mock('../../src/summary/exclusions', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/summary/exclusions')>()),
  countExcludedEvents: vi.fn(() => new Map()),
}))

vi.mock('../../src/summary/day-commits', () => ({
  DAY_GIT_BUDGET_MS: 3000,
  lookupDayCommits: vi.fn((windows: unknown[]) => windows.map(() => null)),
}))

vi.mock('fs', () => ({
  default: {
    existsSync: vi.fn(),
    mkdirSync: vi.fn(),
    readFileSync: vi.fn(),
    writeFileSync: vi.fn(),
  },
}))

vi.mock('../../src/utils/paths')

import fs from 'fs'
import { Command } from 'commander'
import { loadDayThreads, requireThreadData } from '../../src/cli/thread-day'
import { keptSummariesOf } from '../../src/cli/kept-day'
import { chooseDayScope } from '../../src/cli/day-scope'
import { throwOnExit } from '../helpers/process-exit'
import { chosenProject, WHOLE_DAY } from '../helpers/scope'
import { block, row, thread } from '../summary/contract/fixtures'
import { createSummaryWriter } from '../../src/summary/writer'
import { readConfig } from '../../src/config'
import { countExcludedEvents } from '../../src/summary/exclusions'
import { log } from '../../src/utils/logger'
import { registerExport } from '../../src/cli/export'
import { TemplateProvider } from '../../src/ai/engines/template/provider'

const mockFs = fs as unknown as Record<string, ReturnType<typeof vi.fn>>
const mockLoadDayThreads = vi.mocked(loadDayThreads)
const mockCreateSummaryWriter = createSummaryWriter as ReturnType<typeof vi.fn>
const mockReadConfig = readConfig as ReturnType<typeof vi.fn>
const mockLog = log as Record<string, ReturnType<typeof vi.fn>>

const BASE_CONFIG = { session: { idleTimeout: 30 } }

const COMMIT_EVENT = row({
  id: 1,
  category: 'shipping',
  captured_at: '2026-05-28T09:00:00Z',
  command: 'git commit',
  cwd: '/repo',
  exit_code: 0,
  duration_ms: 100,
  repo_name: 'myapp',
  branch: 'main',
  metadata: null,
})

function dayOf(events = [COMMIT_EVENT], summaries: Parameters<typeof block>[1]['summaries'] = []) {
  const myapp = thread(events, {
    projectId: 4,
    repoName: 'myapp',
    key: 'myapp|2026-05-28T09:00:00Z',
    startedAt: '2026-05-28T09:00:00Z',
    endedAt: '2026-05-28T10:30:00Z',
    activeSlots: 18,
  })
  return [block([myapp], { date: '2026-05-28', activeSlots: 18, summaries })]
}

const SAMPLE_BLOCKS = dayOf()

function makeProgram() {
  const program = new Command()
  program.exitOverride()
  registerExport(program)
  return program
}

beforeEach(() => {
  mockReadConfig.mockReturnValue(BASE_CONFIG)
  vi.mocked(chooseDayScope).mockReturnValue(WHOLE_DAY)
  mockFs.existsSync.mockReturnValue(true)
  mockFs.mkdirSync.mockReturnValue(undefined)
  mockFs.writeFileSync.mockReturnValue(undefined)
  mockFs.readFileSync.mockImplementation(() => {
    throw new Error('ENOENT')
  })
})

describe('workscribe export', () => {
  describe('no sessions', () => {
    it('logs no-activity message and does not summarize', async () => {
      mockLoadDayThreads.mockReturnValue([])
      const mockProvider = { summarize: vi.fn() }
      mockCreateSummaryWriter.mockReturnValue(mockProvider)

      await makeProgram().parseAsync(['export'], { from: 'user' })

      expect(mockLog.plain).toHaveBeenCalledWith(expect.stringContaining('No activity captured'))
      expect(mockProvider.summarize).not.toHaveBeenCalled()
    })
  })

  describe('a day whose events were removed (WOR-179)', () => {
    it('exports the summaries saved for it, with the note, and never calls the writer', async () => {
      mockLoadDayThreads.mockReturnValue([])
      vi.mocked(keptSummariesOf).mockReturnValue(['## api (main) — 1h\n\nFixed the refresh race.'])
      const mockProvider = { summarize: vi.fn() }
      mockCreateSummaryWriter.mockReturnValue(mockProvider)

      await makeProgram().parseAsync(['export', '--date', '2026-08-01', '--output', '/tmp/out.md'], { from: 'user' })

      const written = vi.mocked(fs.writeFileSync).mock.calls[0]
      expect(written[0]).toBe('/tmp/out.md')
      expect(String(written[1])).toContain('# Work Summary — 2026-08-01')
      expect(String(written[1])).toContain('Fixed the refresh race.')
      expect(String(written[1])).toContain('has been removed')
      expect(mockProvider.summarize).not.toHaveBeenCalled()
    })
  })

  describe('happy path', () => {
    it('summarizes the day and writes the output file', async () => {
      const mockProvider = { summarize: vi.fn().mockResolvedValue('## Summary\n\nDid some coding.') }
      mockLoadDayThreads.mockReturnValue(SAMPLE_BLOCKS)
      mockCreateSummaryWriter.mockReturnValue(mockProvider)

      await makeProgram().parseAsync(['export', '--date', '2026-05-28'], { from: 'user' })

      expect(mockProvider.summarize).toHaveBeenCalledOnce()
      expect(mockFs.writeFileSync).toHaveBeenCalledOnce()
    })

    it('exports offline with the template engine, every thread under its heading, then the time worked', async () => {
      mockLoadDayThreads.mockReturnValue(dayOf([{ ...COMMIT_EVENT, metadata: '{"message":"fix: login"}' }]))
      mockCreateSummaryWriter.mockReturnValue(new TemplateProvider())

      await makeProgram().parseAsync(['export', '--date', '2026-05-28'], { from: 'user' })

      expect(mockFs.writeFileSync).toHaveBeenCalledWith(
        expect.any(String),
        '# Work Summary — 2026-05-28\n\n## myapp\n### main\nYou:\n- Committed: fix: login\n\nTime worked: 1h 30m\n',
        expect.any(Object)
      )
    })

    it('writes to the default exports directory path', async () => {
      const mockProvider = { summarize: vi.fn().mockResolvedValue('summary') }
      mockLoadDayThreads.mockReturnValue(SAMPLE_BLOCKS)
      mockCreateSummaryWriter.mockReturnValue(mockProvider)

      await makeProgram().parseAsync(['export', '--date', '2026-05-28'], { from: 'user' })

      const [writePath] = mockFs.writeFileSync.mock.calls[0] as [string, ...unknown[]]
      expect(writePath).toContain('workscribe-2026-05-28.md')
    })

    it('logs a success message with the output path', async () => {
      const mockProvider = { summarize: vi.fn().mockResolvedValue('summary') }
      mockLoadDayThreads.mockReturnValue(SAMPLE_BLOCKS)
      mockCreateSummaryWriter.mockReturnValue(mockProvider)

      await makeProgram().parseAsync(['export', '--date', '2026-05-28'], { from: 'user' })

      expect(mockLog.success).toHaveBeenCalledWith(expect.stringContaining('Saved'))
    })
  })

  describe('the data upgrade', () => {
    it("stops before reading the day while it isn't finished", async () => {
      vi.mocked(requireThreadData).mockImplementationOnce(() => {
        throw new Error('exit')
      })

      await expect(makeProgram().parseAsync(['export'], { from: 'user' })).rejects.toThrow('exit')

      expect(mockLoadDayThreads).not.toHaveBeenCalled()
      expect(mockFs.writeFileSync).not.toHaveBeenCalled()
    })
  })

  describe('--output', () => {
    it('writes to the custom path when --output is provided', async () => {
      const mockProvider = { summarize: vi.fn().mockResolvedValue('summary') }
      mockLoadDayThreads.mockReturnValue(SAMPLE_BLOCKS)
      mockCreateSummaryWriter.mockReturnValue(mockProvider)

      await makeProgram().parseAsync(['export', '--output', '/tmp/my-summary.md'], { from: 'user' })

      const [writePath] = mockFs.writeFileSync.mock.calls[0] as [string, ...unknown[]]
      expect(writePath).toBe('/tmp/my-summary.md')
    })
  })

  describe('--date', () => {
    it('logs an error and exits on an invalid date', async () => {
      await expect(makeProgram().parseAsync(['export', '--date', 'not-a-date'], { from: 'user' })).rejects.toThrow()
      expect(mockLog.error).toHaveBeenCalledWith(expect.stringContaining('Invalid date'))
    })
  })

  describe('the same day as workscribe summary', () => {
    const skillSummary = {
      id: 1,
      scope: 'session',
      project_id: 4,
      first_event_id: 1,
      last_event_id: 1,
      engine: 'skill' as const,
      text: '## myapp (main) — 1h 30m\n- Shipped the login fix',
      created_at: '2026-05-28T11:00:00Z',
      source_key: 'myapp|2026-05-28T09:00:00Z',
      origin: 'saved' as const,
      anchor_source: 'thread' as const,
      is_mixed: 0,
    }

    it('writes the summary the agent skill saved with --agent, and no template', async () => {
      const mockProvider = { summarize: vi.fn() }
      mockLoadDayThreads.mockReturnValue(dayOf([COMMIT_EVENT], [skillSummary]))
      mockCreateSummaryWriter.mockReturnValue(mockProvider)

      await makeProgram().parseAsync(['export', '--date', '2026-05-28', '--agent'], { from: 'user' })

      expect(mockProvider.summarize).not.toHaveBeenCalled()
      const [, content] = mockFs.writeFileSync.mock.calls[0] as [string, string]
      expect(content).toBe(
        '# Work Summary — 2026-05-28\n\n## myapp (main) — 1h 30m\n- Shipped the login fix\n\nTime worked: 1h 30m\n'
      )
    })

    it('writes the template by default and says on the console, not in the file, that a summary is saved', async () => {
      mockLoadDayThreads.mockReturnValue(dayOf([COMMIT_EVENT], [skillSummary]))
      mockCreateSummaryWriter.mockReturnValue(new TemplateProvider())

      await makeProgram().parseAsync(['export', '--date', '2026-05-28'], { from: 'user' })

      const [, content] = mockFs.writeFileSync.mock.calls[0] as [string, string]
      expect(content).not.toContain('Shipped the login fix')
      expect(content).not.toContain('agent summary')
      expect(mockLog.plain).toHaveBeenCalledWith(
        expect.stringContaining('1 session has an agent summary saved — workscribe export --agent shows it')
      )
    })

    it('writes no file with --agent when no agent summary is saved for the day', async () => {
      mockLoadDayThreads.mockReturnValue(dayOf([COMMIT_EVENT], []))
      mockCreateSummaryWriter.mockReturnValue({ summarize: vi.fn() })

      await makeProgram().parseAsync(['export', '--date', '2026-05-28', '--agent'], { from: 'user' })

      expect(mockFs.writeFileSync).not.toHaveBeenCalled()
      expect(mockLog.plain).toHaveBeenCalledWith('No agent summary saved for 2026-05-28.')
    })

    it('renders the template with --fresh, which older scripts still pass', async () => {
      mockLoadDayThreads.mockReturnValue(dayOf([COMMIT_EVENT], [skillSummary]))
      mockCreateSummaryWriter.mockReturnValue(new TemplateProvider())

      await makeProgram().parseAsync(['export', '--date', '2026-05-28', '--fresh'], { from: 'user' })

      const [, content] = mockFs.writeFileSync.mock.calls[0] as [string, string]
      expect(content).not.toContain('Shipped the login fix')
      expect(content).toContain('## myapp\n')
    })

    it('prints the left-out events on the console, not into the file', async () => {
      vi.mocked(countExcludedEvents).mockReturnValue(new Map([['exploring', 3]]))
      mockLoadDayThreads.mockReturnValue(SAMPLE_BLOCKS)
      mockCreateSummaryWriter.mockReturnValue(new TemplateProvider())

      await makeProgram().parseAsync(['export', '--date', '2026-05-28'], { from: 'user' })

      expect(mockLog.plain).toHaveBeenCalledWith(expect.stringContaining('3 events not included in summary'))
      const [, content] = mockFs.writeFileSync.mock.calls[0] as [string, string]
      expect(content).not.toContain('not included')
    })

    it('always writes markdown, even with summary.format set to json', async () => {
      mockReadConfig.mockReturnValue({ ...BASE_CONFIG, summary: { format: 'json' } })
      mockLoadDayThreads.mockReturnValue(SAMPLE_BLOCKS)
      mockCreateSummaryWriter.mockReturnValue(new TemplateProvider())

      await makeProgram().parseAsync(['export', '--date', '2026-05-28'], { from: 'user' })

      const [, content] = mockFs.writeFileSync.mock.calls[0] as [string, string]
      expect(content).toMatch(/^# Work Summary — 2026-05-28\n\n## myapp/)
    })

    it('says so and stops when the summary fails', async () => {
      mockLoadDayThreads.mockReturnValue(SAMPLE_BLOCKS)
      mockCreateSummaryWriter.mockReturnValue({ summarize: vi.fn().mockRejectedValue(new Error('disk full')) })
      // A real exit stops the command here
      const exitSpy = vi.spyOn(process, 'exit').mockImplementation(() => {
        throw new Error('process.exit')
      })
      onTestFinished(() => exitSpy.mockRestore())

      await expect(makeProgram().parseAsync(['export', '--date', '2026-05-28'], { from: 'user' })).rejects.toThrow()

      expect(mockLog.error).toHaveBeenCalledWith('Export failed: disk full')
      expect(exitSpy).toHaveBeenCalledWith(1)
      expect(mockFs.writeFileSync).not.toHaveBeenCalled()
    })
  })

  describe('old AI settings', () => {
    beforeEach(() => {
      mockLoadDayThreads.mockReturnValue(SAMPLE_BLOCKS)
      mockCreateSummaryWriter.mockReturnValue({ summarize: vi.fn().mockResolvedValue('- Did some coding') })
    })

    it('prints the 2.0 notice once for a 1.x config, even on a day with no activity', async () => {
      mockReadConfig.mockReturnValue({ ...BASE_CONFIG, ai: { provider: 'openai', apiKey: 'sk-old' } })
      mockLoadDayThreads.mockReturnValue([])

      await makeProgram().parseAsync(['export'], { from: 'user' })

      expect(mockLog.notice).toHaveBeenCalledTimes(1)
    })

    it('prints no notice for a 2.0 config', async () => {
      await makeProgram().parseAsync(['export', '--date', '2026-05-28'], { from: 'user' })

      expect(mockLog.notice).not.toHaveBeenCalled()
    })
  })
})

describe('workscribe export: the scope (WOR-199)', () => {
  const MYAPP = 4
  const WEB = 5
  const commitIn = (id: number, repoName: string, projectId: number) =>
    row({
      id,
      category: 'shipping',
      captured_at: '2026-05-28T09:00:00Z',
      command: 'git commit',
      cwd: `/Users/dev/${repoName}`,
      repo_name: repoName,
      project_id: projectId,
      branch: 'main',
      metadata: JSON.stringify({ message: `fix: ${repoName}` }),
    })
  const threadIn = (id: number, repoName: string, projectId: number) =>
    thread([commitIn(id, repoName, projectId)], {
      id,
      projectId,
      repoName,
      key: `${repoName}|2026-05-28T09:00:00Z`,
      startedAt: '2026-05-28T09:00:00Z',
      endedAt: '2026-05-28T09:30:00Z',
    })
  const inMyapp = chosenProject({
    projectId: MYAPP,
    directory: '/Users/dev/myapp',
    label: 'myapp',
    projects: [
      { id: MYAPP, paths: ['/Users/dev/myapp'] },
      { id: WEB, paths: ['/Users/dev/web'] },
    ],
  })

  function twoProjects() {
    mockLoadDayThreads.mockReturnValue([
      block([threadIn(1, 'myapp', MYAPP), threadIn(2, 'web', WEB)], { date: '2026-05-28', activeSlots: 6 }),
    ])
    mockCreateSummaryWriter.mockReturnValue(new TemplateProvider())
  }

  const exported = () => mockFs.writeFileSync.mock.calls[0] as [string, string]

  it('takes --all and --project, and chooses the scope as `summary` does', async () => {
    twoProjects()

    await makeProgram().parseAsync(['export', '--date', '2026-05-28', '--project', 'myapp'], { from: 'user' })
    await makeProgram().parseAsync(['export', '--date', '2026-05-28', '--all'], { from: 'user' })

    expect(chooseDayScope).toHaveBeenNthCalledWith(1, expect.anything(), expect.objectContaining({ project: 'myapp' }))
    expect(chooseDayScope).toHaveBeenNthCalledWith(2, expect.anything(), expect.objectContaining({ all: true }))
  })

  it("exports only the project's day, in a file and a title that name it", async () => {
    twoProjects()
    vi.mocked(chooseDayScope).mockReturnValue(inMyapp)

    await makeProgram().parseAsync(['export', '--date', '2026-05-28'], { from: 'user' })

    const [path, content] = exported()
    expect(path).toContain('workscribe-2026-05-28-myapp.md')
    expect(content).toMatch(/^# Work Summary — 2026-05-28 \(myapp\)\n\n## myapp/)
    expect(content).toContain('fix: myapp')
    // Who worked alongside is still told, as in `summary`; the other project's own work is not
    expect(content).not.toContain('fix: web')
  })

  it('says on the console what it left out, never in the file', async () => {
    twoProjects()
    vi.mocked(chooseDayScope).mockReturnValue(inMyapp)

    await makeProgram().parseAsync(['export', '--date', '2026-05-28'], { from: 'user' })

    expect(mockLog.plain).toHaveBeenCalledWith(expect.stringContaining('1 other project had activity on 2026-05-28'))
    expect(exported()[1]).not.toContain('other project')
  })

  it('keeps the whole day in the file it always wrote with --all', async () => {
    twoProjects()

    await makeProgram().parseAsync(['export', '--date', '2026-05-28', '--all'], { from: 'user' })

    const [path, content] = exported()
    expect(path).toContain('workscribe-2026-05-28.md')
    expect(path).not.toContain('myapp')
    expect(content).toMatch(/^# Work Summary — 2026-05-28\n\n/)
    expect(content).toContain('fix: web')
  })

  it('writes where --output says, with the scope still in the title', async () => {
    twoProjects()
    vi.mocked(chooseDayScope).mockReturnValue(inMyapp)

    await makeProgram().parseAsync(['export', '--date', '2026-05-28', '--output', '/tmp/standup.md'], { from: 'user' })

    expect(exported()[0]).toBe('/tmp/standup.md')
    expect(exported()[1]).toContain('(myapp)')
  })

  it('writes no file when nothing in the scope had activity, and says so', async () => {
    mockLoadDayThreads.mockReturnValue([block([threadIn(2, 'web', WEB)], { date: '2026-05-28' })])
    mockCreateSummaryWriter.mockReturnValue(new TemplateProvider())
    vi.mocked(chooseDayScope).mockReturnValue(inMyapp)

    await makeProgram().parseAsync(['export', '--date', '2026-05-28'], { from: 'user' })

    expect(mockFs.writeFileSync).not.toHaveBeenCalled()
    expect(mockLog.plain).toHaveBeenCalledWith(
      'No activity in myapp on 2026-05-28; 1 other project had activity (--all)'
    )
  })

  it('exports the summaries kept for a day whose events were removed, whatever the scope', async () => {
    mockLoadDayThreads.mockReturnValue([])
    vi.mocked(keptSummariesOf).mockReturnValue(['## api (main) — 1h\n\nFixed the refresh race.'])
    vi.mocked(chooseDayScope).mockReturnValue(inMyapp)

    await makeProgram().parseAsync(['export', '--date', '2026-05-28'], { from: 'user' })

    expect(exported()[0]).toContain('workscribe-2026-05-28.md')
    expect(exported()[1]).toContain('Fixed the refresh race.')
  })

  it('exports the kept summaries with --agent too, saying they are the agent summaries saved for the day', async () => {
    mockLoadDayThreads.mockReturnValue([])
    vi.mocked(keptSummariesOf).mockReturnValue(['## api (main) — 1h\n\nFixed the refresh race.'])

    await makeProgram().parseAsync(['export', '--date', '2026-05-28', '--agent'], { from: 'user' })

    expect(exported()[1]).toContain('Fixed the refresh race.')
    expect(exported()[1]).toContain('agent summaries that were saved for it')
  })

  it('tells the user the kept summaries are the whole day when a scope was asked for', async () => {
    mockLoadDayThreads.mockReturnValue([])
    vi.mocked(keptSummariesOf).mockReturnValue(['## api (main) — 1h\n\nFixed the refresh race.'])
    vi.mocked(chooseDayScope).mockReturnValue(inMyapp)

    await makeProgram().parseAsync(['export', '--date', '2026-05-28'], { from: 'user' })

    expect(mockLog.plain).toHaveBeenCalledWith(expect.stringContaining('summaries kept for the whole day'))
  })

  it('says nothing of a scope for kept summaries when the whole day was asked for', async () => {
    mockLoadDayThreads.mockReturnValue([])
    vi.mocked(keptSummariesOf).mockReturnValue(['## api (main) — 1h\n\nFixed the refresh race.'])

    await makeProgram().parseAsync(['export', '--date', '2026-05-28'], { from: 'user' })

    expect(mockLog.plain).not.toHaveBeenCalledWith(expect.stringContaining('summaries kept for the whole day'))
  })

  it('says why the whole day is exported when nothing is recorded for the directory', async () => {
    twoProjects()
    vi.mocked(chooseDayScope).mockReturnValue({ ...WHOLE_DAY, scope: { kind: 'all', reason: 'unknown' } })

    await makeProgram().parseAsync(['export', '--date', '2026-05-28'], { from: 'user' })

    expect(mockLog.plain).toHaveBeenCalledWith(expect.stringContaining('so this shows the whole day'))
  })

  describe('when two scopes have the same file name', () => {
    const rival = { ...inMyapp, label: 'my-app' }
    const takenBy = (firstLine: string) => {
      mockFs.existsSync.mockImplementation((target: string) =>
        String(target).endsWith('workscribe-2026-05-28-my-app.md')
      )
      mockFs.readFileSync.mockReturnValue(`${firstLine}\n\nsomething else\n`)
    }

    it("goes on to the next name rather than replace another scope's export", async () => {
      twoProjects()
      vi.mocked(chooseDayScope).mockReturnValue({ ...rival, label: 'my_app' })
      takenBy('# Work Summary — 2026-05-28 (my-app)')

      await makeProgram().parseAsync(['export', '--date', '2026-05-28'], { from: 'user' })

      expect(exported()[0]).toContain('workscribe-2026-05-28-my-app-2.md')
    })

    it("replaces the scope's own earlier export of the day", async () => {
      twoProjects()
      vi.mocked(chooseDayScope).mockReturnValue(rival)
      takenBy('# Work Summary — 2026-05-28 (my-app)')

      await makeProgram().parseAsync(['export', '--date', '2026-05-28'], { from: 'user' })

      expect(exported()[0]).toContain('workscribe-2026-05-28-my-app.md')
    })

    it('does not look for another name when --output says where', async () => {
      twoProjects()
      vi.mocked(chooseDayScope).mockReturnValue({ ...rival, label: 'my_app' })
      takenBy('# Work Summary — 2026-05-28 (my-app)')

      await makeProgram().parseAsync(['export', '--date', '2026-05-28', '--output', '/tmp/standup.md'], {
        from: 'user',
      })

      expect(exported()[0]).toBe('/tmp/standup.md')
    })
  })

  it('says why and writes nothing when the scope cannot be chosen', async () => {
    twoProjects()
    vi.mocked(chooseDayScope).mockReturnValue({ ok: false, message: 'No project named "x". Known projects: myapp' })
    throwOnExit()

    await expect(makeProgram().parseAsync(['export', '--project', 'x'], { from: 'user' })).rejects.toThrow('exit')

    expect(mockLog.error).toHaveBeenCalledWith('No project named "x". Known projects: myapp')
    expect(mockFs.writeFileSync).not.toHaveBeenCalled()
  })
})
