import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('../../src/db', () => ({
  getEventCount: vi.fn(),
  getLastEvent: vi.fn(),
  getEventsForDate: vi.fn(),
  getRecentOtherRate: vi.fn(),
  getDb: vi.fn(() => ({})),
}))

vi.mock('../../src/capture/spool/losses', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/capture/spool/losses')>()),
  readSpoolLosses: vi.fn(),
}))

vi.mock('../../src/capture/capture-filters', () => ({
  captureFiltersState: vi.fn(),
}))

vi.mock('../../src/config', () => ({
  readConfig: vi.fn(),
}))

vi.mock('fs', () => ({
  default: {
    existsSync: vi.fn(),
  },
}))

// The real paths: fs is mocked below, so nothing is read from them
vi.mock('../../src/utils/paths', async (importOriginal) => await importOriginal())

vi.mock('../../src/cli/retention', () => ({
  currentRetentionStatus: vi.fn(() => ({ mode: 'removing' })),
  retentionStatusLine: vi.fn(() => '  Retention    100 days'),
}))

vi.mock('../../src/db/alerts', () => ({
  getPendingAlerts: vi.fn().mockReturnValue([]),
}))

vi.mock('../../src/cli/data-jobs', () => ({
  getDataStatus: vi
    .fn()
    .mockReturnValue({ pending: [], failed: null, failedChecks: [], unresolvedRows: 0, latestBackup: null }),
}))

vi.mock('../../src/capture/hooks', () => ({
  AI_HOOK_INTEGRATIONS: {
    'claude-code': {
      displayName: 'Claude Code',
      checkHealth: vi.fn().mockReturnValue({ installed: false, pinned: true, confirmedBroken: null }),
    },
    'other-agent': {
      displayName: 'Other Agent',
      checkHealth: vi.fn().mockReturnValue({ installed: false, pinned: true, confirmedBroken: null }),
    },
  },
}))

// fs is mocked above, so the skill modules must be too — by default no coding agents are detected
vi.mock('../../src/capture/shell-hook', () => ({
  detectShell: vi.fn(() => ({ name: 'zsh', rcFile: '/home/dev/.zshrc' })),
  shellHookHealth: vi.fn(() => ({ isOutdated: false, hasChronicleHook: false, missingPaths: [] })),
  SHELL_HOOK_VERSIONS: { pwsh: 1, powershell: 1 },
}))
vi.mock('../../src/capture/powershell-profile', () => ({
  findPowerShellTargets: vi.fn(() => ({ targets: [], unanswered: [] })),
}))
vi.mock('../../src/capture/profile-file', () => ({ readProfile: vi.fn(() => null) }))
vi.mock('../../src/skills/detect', () => ({ detectAgents: vi.fn().mockReturnValue([]) }))
vi.mock('../../src/skills/installer', () => ({
  readInstallState: vi.fn(),
  installSkill: vi.fn(),
  uninstallSkill: vi.fn(),
}))

import fs from 'fs'
import path from 'path'
import { Command } from 'commander'
import { detectAgents } from '../../src/skills/detect'
import { readInstallState } from '../../src/skills/installer'
import { skillAgent as agent } from '../helpers/skill-agents'
import { getEventCount, getLastEvent, getEventsForDate, getRecentOtherRate } from '../../src/db'
import { readConfig } from '../../src/config'
import { log } from '../../src/utils/logger'
import { registerStatus } from '../../src/cli/status'
import { isUninstalled } from '../../src/utils/uninstalled'
import { AI_HOOK_INTEGRATIONS } from '../../src/capture/hooks'
import { detectShell, shellHookHealth } from '../../src/capture/shell-hook'
import { getDataStatus } from '../../src/cli/data-jobs'
import { readSpoolLosses } from '../../src/capture/spool/losses'
import { captureFiltersState } from '../../src/capture/capture-filters'
import { findPowerShellTargets } from '../../src/capture/powershell-profile'
import { readProfile } from '../../src/capture/profile-file'

const mockFs = fs as unknown as Record<string, ReturnType<typeof vi.fn>>
const mockGetEventCount = getEventCount as ReturnType<typeof vi.fn>
const mockGetLastEvent = getLastEvent as ReturnType<typeof vi.fn>
const mockGetEventsForDate = getEventsForDate as ReturnType<typeof vi.fn>
const mockGetRecentOtherRate = getRecentOtherRate as ReturnType<typeof vi.fn>
const mockReadConfig = readConfig as ReturnType<typeof vi.fn>
const mockLog = log as Record<string, ReturnType<typeof vi.fn>>
const mockCheckHookHealth = AI_HOOK_INTEGRATIONS['claude-code'].checkHealth as ReturnType<typeof vi.fn>
const mockOtherHealth = AI_HOOK_INTEGRATIONS['other-agent'].checkHealth as ReturnType<typeof vi.fn>

const BASE_CONFIG = {
  ai: { provider: 'anthropic', apiKey: 'sk-test', model: null },
  session: { idleTimeout: 30 },
  capture: {},
}

function makeProgram() {
  const program = new Command()
  program.exitOverride()
  registerStatus(program)
  return program
}

beforeEach(() => {
  mockGetEventCount.mockReturnValue(42)
  mockGetEventsForDate.mockReturnValue([])
  mockGetLastEvent.mockReturnValue(undefined)
  mockGetRecentOtherRate.mockReturnValue({ total: 100, otherCount: 10 })
  mockReadConfig.mockReturnValue(BASE_CONFIG)
  mockFs.existsSync.mockReturnValue(false)
  vi.mocked(readSpoolLosses).mockReturnValue({
    droppedRecords: 0,
    expiredRecords: 0,
    expiredFiles: 0,
    undecryptableRecords: 0,
    lastLossAt: null,
  })
  vi.mocked(captureFiltersState).mockReturnValue('missing')
  mockCheckHookHealth.mockReturnValue({ installed: false, pinned: true, confirmedBroken: null })
  mockOtherHealth.mockReturnValue({ installed: false, pinned: true, confirmedBroken: null })
})

const realPlatform = Object.getOwnPropertyDescriptor(process, 'platform')!
beforeEach(() => {
  // These tests are about the POSIX shells; a Windows runner would take the PowerShell path
  Object.defineProperty(process, 'platform', { value: 'linux' })
})
afterEach(() => {
  Object.defineProperty(process, 'platform', realPlatform)
})

describe('workscribe status', () => {
  describe('capture state', () => {
    it('shows "active" when pause flag does not exist', async () => {
      mockFs.existsSync.mockReturnValue(false)
      await makeProgram().parseAsync(['status'], { from: 'user' })
      expect(mockLog.plain).toHaveBeenCalledWith(expect.stringContaining('active'))
    })

    it('says capture is off and opens no database after an uninstall', async () => {
      vi.mocked(isUninstalled).mockReturnValueOnce(true)

      await makeProgram().parseAsync(['status'], { from: 'user' })

      expect(mockLog.plain).toHaveBeenCalledWith(expect.stringMatching(/Capture\s+.*off/))
      expect(mockGetEventCount).not.toHaveBeenCalled()
    })

    it('shows "paused" when pause flag exists', async () => {
      mockFs.existsSync.mockReturnValue(true)
      await makeProgram().parseAsync(['status'], { from: 'user' })
      expect(mockLog.plain).toHaveBeenCalledWith(expect.stringContaining('paused'))
    })
  })

  describe('excluded folders', () => {
    it('lists each excluded folder', async () => {
      mockReadConfig.mockReturnValue({
        ...BASE_CONFIG,
        capture: { excludePaths: ['/w/client', '/w/other'] },
      })

      await makeProgram().parseAsync(['status'], { from: 'user' })

      expect(mockLog.plain).toHaveBeenCalledWith(expect.stringMatching(/Excluded\s+\/w\/client/))
      expect(mockLog.plain).toHaveBeenCalledWith(expect.stringContaining('/w/other'))
    })

    it('shows nothing about exclusions when there are none', async () => {
      await makeProgram().parseAsync(['status'], { from: 'user' })

      expect(mockLog.plain).not.toHaveBeenCalledWith(expect.stringContaining('Excluded'))
    })
  })

  describe('spool', () => {
    const output = () => mockLog.plain.mock.calls.map((call: unknown[]) => call[0] as string).join('\n')

    it('says nothing when the spool lost nothing', async () => {
      await makeProgram().parseAsync(['status'], { from: 'user' })

      expect(output()).not.toContain('Spool')
    })

    it('tells the records dropped at the cap and the ones that expired', async () => {
      vi.mocked(readSpoolLosses).mockReturnValue({
        droppedRecords: 12,
        expiredRecords: 3,
        expiredFiles: 0,
        undecryptableRecords: 0,
        lastLossAt: '2026-12-05T09:00:00.000Z',
      })

      await makeProgram().parseAsync(['status'], { from: 'user' })

      expect(output()).toMatch(/Spool\s+.*12 records dropped.*3 records expired/)
    })

    it('still prints the rest when the database cannot say', async () => {
      vi.mocked(readSpoolLosses).mockImplementation(() => {
        throw new Error('locked')
      })

      await makeProgram().parseAsync(['status'], { from: 'user' })

      expect(output()).toContain('Events total')
      expect(output()).not.toContain('Spool')
    })

    it('warns when the excluded folders a spooling hook reads differ from the configuration', async () => {
      vi.mocked(captureFiltersState).mockReturnValue('stale')

      await makeProgram().parseAsync(['status'], { from: 'user' })

      expect(output()).toContain('out of date')
      expect(output()).toContain('workscribe init')
    })

    it('warns about a file that is there but cannot be read', async () => {
      vi.mocked(captureFiltersState).mockReturnValue('unreadable')

      await makeProgram().parseAsync(['status'], { from: 'user' })

      expect(output()).toContain("can't be read")
      expect(output()).toContain('workscribe init')
    })

    it('does not warn about a file that was never written, or one that is right', async () => {
      for (const state of ['missing', 'current'] as const) {
        vi.mocked(captureFiltersState).mockReturnValue(state)
        mockLog.plain.mockClear()

        await makeProgram().parseAsync(['status'], { from: 'user' })

        expect(output()).not.toContain('excluded folders')
      }
    })
  })

  describe('event counts', () => {
    it('shows total event count', async () => {
      mockGetEventCount.mockReturnValue(99)
      await makeProgram().parseAsync(['status'], { from: 'user' })
      expect(mockLog.plain).toHaveBeenCalledWith(expect.stringContaining('99'))
    })

    it('shows today event count', async () => {
      mockGetEventsForDate.mockReturnValue([{}, {}])
      await makeProgram().parseAsync(['status'], { from: 'user' })
      const calls = mockLog.plain.mock.calls.map((call: unknown[]) => call[0] as string)
      expect(calls.some((call) => call.includes('2'))).toBe(true)
    })
  })

  describe('last event', () => {
    it('shows last event line when a last event exists', async () => {
      mockGetLastEvent.mockReturnValue({
        id: 1,
        captured_at: '2026-05-28T10:00:00Z',
        command: 'git status',
        category: 'versioning',
        cwd: '/repo',
        exit_code: 0,
        duration_ms: 50,
        repo_name: null,
        branch: null,
        metadata: null,
      })
      await makeProgram().parseAsync(['status'], { from: 'user' })
      expect(mockLog.plain).toHaveBeenCalledWith(expect.stringContaining('git status'))
    })

    it('omits last event line when no events have been captured', async () => {
      mockGetLastEvent.mockReturnValue(undefined)
      await makeProgram().parseAsync(['status'], { from: 'user' })
      const calls = mockLog.plain.mock.calls.map((call: unknown[]) => call[0] as string)
      expect(calls.some((call) => call.includes('Last event'))).toBe(false)
    })
  })

  describe('other event rate hint', () => {
    it('shows a hint when other events exceed 25% of total', async () => {
      mockGetRecentOtherRate.mockReturnValue({ total: 100, otherCount: 30 })
      await makeProgram().parseAsync(['status'], { from: 'user' })
      expect(mockLog.plain).toHaveBeenCalledWith(expect.stringContaining('30%'))
      expect(mockLog.plain).toHaveBeenCalledWith(expect.stringContaining('workscribe events'))
    })

    it('does not show a hint when other events are below 25%', async () => {
      mockGetRecentOtherRate.mockReturnValue({ total: 100, otherCount: 20 })
      await makeProgram().parseAsync(['status'], { from: 'user' })
      const calls = (mockLog.plain as ReturnType<typeof vi.fn>).mock.calls.flat().join(' ')
      expect(calls).not.toContain('uncategorised')
    })

    it('does not show a hint when there are no events', async () => {
      mockGetRecentOtherRate.mockReturnValue({ total: 0, otherCount: 0 })
      await makeProgram().parseAsync(['status'], { from: 'user' })
      const calls = (mockLog.plain as ReturnType<typeof vi.fn>).mock.calls.flat().join(' ')
      expect(calls).not.toContain('uncategorised')
    })
  })

  describe('Claude Code hook health', () => {
    it('shows no warning when no hook is installed', async () => {
      mockCheckHookHealth.mockReturnValue({ installed: false, pinned: true, confirmedBroken: null })
      await makeProgram().parseAsync(['status'], { from: 'user' })
      const calls = (mockLog.plain as ReturnType<typeof vi.fn>).mock.calls.flat().join(' ')
      expect(calls).not.toContain('Claude Code hook')
    })

    it('shows no warning when the installed hook is pinned', async () => {
      mockCheckHookHealth.mockReturnValue({
        installed: true,
        pinned: true,
        guarded: true,
        nodeMissing: false,
        binaryMissing: false,
        confirmedBroken: null,
      })
      await makeProgram().parseAsync(['status'], { from: 'user' })
      const calls = (mockLog.plain as ReturnType<typeof vi.fn>).mock.calls.flat().join(' ')
      expect(calls).not.toContain('Claude Code hook')
    })

    it('says to update a pinned hook from an older version that has no guard', async () => {
      mockCheckHookHealth.mockReturnValue({
        installed: true,
        pinned: true,
        guarded: false,
        nodeMissing: false,
        binaryMissing: false,
        confirmedBroken: null,
      })
      await makeProgram().parseAsync(['status'], { from: 'user' })
      const calls = (mockLog.plain as ReturnType<typeof vi.fn>).mock.calls.flat().join(' ')
      expect(calls).toContain('Claude Code hook is from an older version')
      expect(calls).toContain('Run workscribe init to update it')
    })

    it("says capture is off when the hook's Node.js version is gone", async () => {
      mockCheckHookHealth.mockReturnValue({
        installed: true,
        pinned: true,
        guarded: true,
        nodeMissing: true,
        binaryMissing: false,
        confirmedBroken: null,
      })
      await makeProgram().parseAsync(['status'], { from: 'user' })
      const calls = (mockLog.plain as ReturnType<typeof vi.fn>).mock.calls.flat().join(' ')
      expect(calls).toContain('The Node.js version the Claude Code hook uses is gone')
    })

    it('says capture is off when the Workscribe file the hook runs is gone, with Node still there (WOR-227)', async () => {
      mockCheckHookHealth.mockReturnValue({
        installed: true,
        pinned: true,
        guarded: true,
        nodeMissing: false,
        binaryMissing: true,
        confirmedBroken: null,
      })
      await makeProgram().parseAsync(['status'], { from: 'user' })
      const calls = (mockLog.plain as ReturnType<typeof vi.fn>).mock.calls.flat().join(' ')
      expect(calls).toContain('The Workscribe file the Claude Code hook runs is gone')
      expect(calls).toContain('Run workscribe init to repair it')
      expect(calls).not.toContain('Node.js version')
    })

    it('shows a "failing right now" warning when unpinned and confirmed broken', async () => {
      mockCheckHookHealth.mockReturnValue({ installed: true, pinned: false, confirmedBroken: true })
      await makeProgram().parseAsync(['status'], { from: 'user' })
      expect(mockLog.plain).toHaveBeenCalledWith(expect.stringContaining('is failing right now'))
      expect(mockLog.plain).toHaveBeenCalledWith(expect.stringContaining('workscribe init'))
    })

    it("warns about each agent's hook by its own name, from the registry", async () => {
      mockOtherHealth.mockReturnValue({ installed: true, pinned: false, confirmedBroken: true })
      await makeProgram().parseAsync(['status'], { from: 'user' })
      const calls = (mockLog.plain as ReturnType<typeof vi.fn>).mock.calls.flat().join(' ')
      expect(calls).toContain('Other Agent hook is using an unpinned command and is failing right now')
      expect(calls).not.toContain('Claude Code hook')
    })

    it('shows a softer "can silently break" warning when unpinned but currently working', async () => {
      mockCheckHookHealth.mockReturnValue({ installed: true, pinned: false, confirmedBroken: false })
      await makeProgram().parseAsync(['status'], { from: 'user' })
      expect(mockLog.plain).toHaveBeenCalledWith(expect.stringContaining('can silently break'))
      expect(mockLog.plain).toHaveBeenCalledWith(expect.stringContaining('workscribe init'))
    })
  })

  describe('summaries and old AI settings', () => {
    const configWithoutAi = () => {
      const { ai: _removedAi, ...rest } = BASE_CONFIG
      return rest
    }

    it('says summaries use the offline template', async () => {
      mockReadConfig.mockReturnValue(configWithoutAi())
      await makeProgram().parseAsync(['status'], { from: 'user' })
      expect(mockLog.plain).toHaveBeenCalledWith(expect.stringMatching(/Summaries\s+.*template.*\(offline\)/))
    })

    it('prints the 2.0 notice once for a 1.x config with AI provider settings', async () => {
      await makeProgram().parseAsync(['status'], { from: 'user' })
      expect(mockLog.notice).toHaveBeenCalledTimes(1)
      expect(mockLog.notice).toHaveBeenCalledWith(expect.stringContaining('  workscribe init'))
    })

    it('prints no notice when no old AI settings are left', async () => {
      mockReadConfig.mockReturnValue(configWithoutAi())
      await makeProgram().parseAsync(['status'], { from: 'user' })
      expect(mockLog.notice).not.toHaveBeenCalled()
    })
  })
})

describe('workscribe status — agent skill', () => {
  const skillLines = () =>
    mockLog.plain.mock.calls
      .map(([line]: unknown[]) => String(line))
      .filter((line) => ['.claude', '.cursor'].some((folder) => line.includes(path.join('~', folder, 'skills'))))

  it('shows one line per detected agent with its state and the fix', async () => {
    vi.mocked(detectAgents).mockReturnValue([agent('claude-code'), agent('cursor')])
    vi.mocked(readInstallState).mockImplementation((folder: string) =>
      folder.endsWith(path.join('.claude', 'skills'))
        ? { kind: 'installed', version: '0.0.0-test' }
        : { kind: 'not-installed' }
    )

    await makeProgram().parseAsync(['status'], { from: 'user' })

    const lines = skillLines()
    expect(lines).toHaveLength(2)
    expect(lines[0]).toMatch(/Agent skill\s+Claude Code.*installed \(0\.0\.0-test\)/)
    expect(lines[1]).toMatch(/^\s+Cursor.*not installed — run workscribe skill install/)
  })

  it('shows nothing about skills when no coding agents are detected', async () => {
    vi.mocked(detectAgents).mockReturnValue([])

    await makeProgram().parseAsync(['status'], { from: 'user' })

    expect(skillLines()).toEqual([])
  })
})

describe('workscribe status — data', () => {
  const mockGetDataStatus = getDataStatus as ReturnType<typeof vi.fn>
  const UP_TO_DATE = { pending: [], failed: null, failedChecks: [], unresolvedRows: 0, latestBackup: null }

  function printedLines(): string[] {
    return mockLog.plain.mock.calls.map((call: unknown[]) => call[0] as string)
  }

  it('says the data is up to date when no job is pending', async () => {
    mockGetDataStatus.mockReturnValue(UP_TO_DATE)
    await makeProgram().parseAsync(['status'], { from: 'user' })
    expect(printedLines()).toContainEqual(expect.stringMatching(/Data .*up to date/))
  })

  it('points at workscribe upgrade when jobs are pending', async () => {
    mockGetDataStatus.mockReturnValue({ ...UP_TO_DATE, pending: ['projects', 'tickets'] })
    await makeProgram().parseAsync(['status'], { from: 'user' })
    expect(printedLines()).toContainEqual(expect.stringMatching(/2 upgrades pending.*workscribe upgrade/))
  })

  it('names a failed job', async () => {
    mockGetDataStatus.mockReturnValue({ ...UP_TO_DATE, failed: { name: 'projects', error: 'boom' } })
    await makeProgram().parseAsync(['status'], { from: 'user' })
    expect(printedLines()).toContainEqual(expect.stringContaining('upgrade failed: projects'))
  })

  it('names a job whose check failed, even though nothing is pending', async () => {
    mockGetDataStatus.mockReturnValue({ ...UP_TO_DATE, failedChecks: ['projects'] })
    await makeProgram().parseAsync(['status'], { from: 'user' })
    expect(printedLines()).toContainEqual(expect.stringMatching(/upgrade check failed: projects.*bug-report/))
    expect(printedLines()).not.toContainEqual(expect.stringContaining('up to date'))
  })

  it('shows unresolved rows across every job and the latest backup', async () => {
    mockGetDataStatus.mockReturnValue({
      ...UP_TO_DATE,
      unresolvedRows: 2,
      latestBackup: '/home/user/.workscribe/backups/workscribe-2.2.0-x.db',
    })
    await makeProgram().parseAsync(['status'], { from: 'user' })
    expect(printedLines()).toContainEqual(expect.stringContaining('2 rows left unresolved'))
    expect(printedLines()).toContainEqual(
      expect.stringContaining('backup: /home/user/.workscribe/backups/workscribe-2.2.0-x.db')
    )
  })

  describe('shell hook', () => {
    const printed = () => (mockLog.plain as ReturnType<typeof vi.fn>).mock.calls.flat().join(' ')

    beforeEach(() => {
      vi.mocked(detectShell).mockReturnValue({ name: 'zsh', rcFile: '/home/dev/.zshrc' })
      vi.mocked(shellHookHealth).mockReturnValue({ isOutdated: false, hasChronicleHook: false, missingPaths: [] })
    })

    it('says to run init when the zsh hook is from an older version', async () => {
      vi.mocked(shellHookHealth).mockReturnValue({ isOutdated: true, hasChronicleHook: false, missingPaths: [] })

      await makeProgram().parseAsync(['status'], { from: 'user' })

      expect(printed()).toContain('Your zsh hook is from an older version.')
      expect(printed()).toContain('Run workscribe init to update it, then open a new terminal')
    })

    it('says to run init when a Chronicle hook is left in the rc file', async () => {
      vi.mocked(shellHookHealth).mockReturnValue({ isOutdated: false, hasChronicleHook: true, missingPaths: [] })

      await makeProgram().parseAsync(['status'], { from: 'user' })

      expect(printed()).toContain('An old Chronicle hook in /home/dev/.zshrc errors at every prompt.')
    })

    it('names each file the pinned shell hook runs that is gone, and says to run init (WOR-227)', async () => {
      vi.mocked(shellHookHealth).mockReturnValue({
        isOutdated: false,
        hasChronicleHook: false,
        missingPaths: ['/home/dev/.nvm/versions/node/v22.0.0/bin/node', '/usr/local/bin/workscribe'],
      })

      await makeProgram().parseAsync(['status'], { from: 'user' })

      expect(printed()).toContain(
        "Your zsh hook runs /home/dev/.nvm/versions/node/v22.0.0/bin/node, which no longer exists — commands aren't being captured."
      )
      expect(printed()).toContain(
        "Your zsh hook runs /usr/local/bin/workscribe, which no longer exists — commands aren't being captured."
      )
      expect(printed()).toContain('Run workscribe init to repair it')
    })

    describe('PowerShell', () => {
      const originalPlatform = Object.getOwnPropertyDescriptor(process, 'platform')!
      const originalShell = process.env.SHELL
      const edition = {
        name: 'pwsh',
        rcFile: 'C:\\Users\\dev\\Documents\\PowerShell\\profile.ps1',
        executable: 'pwsh',
        executionPolicy: 'RemoteSigned',
      }

      beforeEach(() => {
        Object.defineProperty(process, 'platform', { value: 'win32' })
        delete process.env.SHELL
        vi.mocked(findPowerShellTargets).mockReturnValue({ targets: [edition], unanswered: [] })
      })
      afterEach(() => {
        Object.defineProperty(process, 'platform', originalPlatform)
        if (originalShell !== undefined) process.env.SHELL = originalShell
      })

      it('checks each PowerShell edition on Windows when there is no $SHELL, and says to run init when the profile has no hook', async () => {
        vi.mocked(readProfile).mockReturnValue({ text: '# mine\n', encoding: 'utf8', eol: '\n' })

        await makeProgram().parseAsync(['status'], { from: 'user' })

        expect(findPowerShellTargets).toHaveBeenCalled()
        expect(printed()).toContain("The PowerShell hook isn't installed in your profile")
        expect(printed()).toContain('Run workscribe init, then open a new terminal')
        expect(shellHookHealth).not.toHaveBeenCalled()
      })

      it('says nothing when there is no PowerShell, or the profile cannot be read', async () => {
        vi.mocked(findPowerShellTargets).mockReturnValue({ targets: [], unanswered: [] })
        await makeProgram().parseAsync(['status'], { from: 'user' })
        vi.mocked(findPowerShellTargets).mockReturnValue({ targets: [edition], unanswered: [] })
        vi.mocked(readProfile).mockImplementation(() => {
          throw new Error('EBUSY')
        })
        await makeProgram().parseAsync(['status'], { from: 'user' })

        expect(printed()).not.toContain('PowerShell hook')
      })

      it('says to run init when the profile does not exist yet', async () => {
        vi.mocked(readProfile).mockReturnValue(null)

        await makeProgram().parseAsync(['status'], { from: 'user' })

        expect(printed()).toContain("The PowerShell hook isn't installed in your profile")
        expect(printed()).toContain('Run workscribe init, then open a new terminal')
      })
    })

    it('refuses --shell pwsh off Windows with a plain message', async () => {
      Object.defineProperty(process, 'platform', { value: 'linux' })
      await makeProgram().parseAsync(['status', '--shell', 'pwsh'], { from: 'user' })

      expect(printed()).toContain('PowerShell capture is only available on Windows')
    })

    it('checks the shell --shell names instead of the one $SHELL names', async () => {
      await makeProgram().parseAsync(['status', '--shell', 'bash'], { from: 'user' })

      expect(shellHookHealth).toHaveBeenCalledWith({ name: 'bash', rcFile: expect.stringContaining('.bashrc') })
    })

    it('says nothing about the shell hook when it is current, or the shell is unknown', async () => {
      await makeProgram().parseAsync(['status'], { from: 'user' })
      vi.mocked(detectShell).mockReturnValue(null)
      await makeProgram().parseAsync(['status'], { from: 'user' })

      expect(printed()).not.toContain('hook is from an older version')
      expect(printed()).not.toContain('Chronicle')
      expect(printed()).not.toContain('no longer exists')
    })
  })
})
