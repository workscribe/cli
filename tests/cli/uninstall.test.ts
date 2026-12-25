import { describe, it, expect, vi, beforeEach, afterEach, onTestFinished } from 'vitest'

vi.mock('fs', () => ({
  default: {
    existsSync: vi.fn(),
    rmSync: vi.fn(),
  },
}))

vi.mock('prompts', () => ({ default: vi.fn() }))

// Uninstall never opens the database, so nothing it imports may reach it: the folder it deletes is never held by it
vi.mock('../../src/db/index', () => {
  throw new Error('uninstall must not load the database')
})

vi.mock('../../src/utils/paths', () => ({
  WORKSCRIBE_DIR: '/home/user/.local/share/workscribe',
  LEGACY_DIR: '/home/user/.workscribe',
  REQUIRED_DIRS: ['/home/user/.local/share/workscribe', '/home/user/.config/workscribe', '/home/user/.workscribe'],
}))

vi.mock('../../src/capture/shell-hook', () => ({
  isHookInstalled: vi.fn(),
  removeHook: vi.fn(),
  removeCompletions: vi.fn(() => false),
  removeFishCompletions: vi.fn(() => false),
  removeChronicleHook: vi.fn(() => false),
}))

vi.mock('../../src/capture/powershell-profile', () => ({
  findPowerShellTargets: vi.fn(() => ({ targets: [], unanswered: [] })),
}))
vi.mock('../../src/capture/powershell-install', () => ({
  powerShellHookFileIn: vi.fn((folder: string) => `${folder}/shell/hook.ps1`),
  removeFromProfile: vi.fn(),
  removeHookFile: vi.fn(() => false),
}))

// Mocked whole: the real integrations import child_process and read agents' settings files. Two agents, so
// uninstall is shown to go through the registry rather than to Claude Code
vi.mock('../../src/capture/hooks', () => ({
  AI_HOOK_INTEGRATIONS: {
    'claude-code': {
      displayName: 'Claude Code',
      settingsPath: '~/.claude/settings.json',
      isInstalled: vi.fn(() => false),
      uninstall: vi.fn(() => 'not-installed'),
    },
    'other-agent': {
      displayName: 'Other Agent',
      settingsPath: '~/.other/hooks.json',
      isInstalled: vi.fn(() => false),
      uninstall: vi.fn(() => 'not-installed'),
    },
  },
}))

// fs is mocked above, so the skill installer is too — tests/skills/installer.test.ts covers the real one
vi.mock('../../src/skills/installer', () => ({
  uninstallSkill: vi.fn().mockReturnValue('not-installed'),
  readInstallState: vi.fn(),
  installSkill: vi.fn(),
}))

import fs from 'fs'
import prompts from 'prompts'
import os from 'os'
import path from 'path'
import { removalCommand } from '../../src/utils/locked-files'
import { uninstallSkill } from '../../src/skills/installer'
import { log } from '../../src/utils/logger'
import { markUninstalled } from '../../src/utils/uninstalled'
import {
  isHookInstalled,
  removeChronicleHook,
  removeHook,
  removeCompletions,
  removeFishCompletions,
} from '../../src/capture/shell-hook'
import { AI_HOOK_INTEGRATIONS } from '../../src/capture/hooks'
import { Command } from 'commander'
import { registerUninstall } from '../../src/cli/uninstall'
import { findPowerShellTargets } from '../../src/capture/powershell-profile'
import { removeFromProfile, removeHookFile } from '../../src/capture/powershell-install'

// Spelled the way this machine joins paths, as os.homedir() would be
const HOME = path.normalize('/Users/dev')

const mockFs = fs as unknown as Record<string, ReturnType<typeof vi.fn>>
const mockPrompts = prompts as ReturnType<typeof vi.fn>
const mockIsHookInstalled = isHookInstalled as ReturnType<typeof vi.fn>
const mockRemoveHook = removeHook as ReturnType<typeof vi.fn>

function makeProgram() {
  const program = new Command()
  program.exitOverride()
  registerUninstall(program)
  return program
}

const claudeCodeIntegration = AI_HOOK_INTEGRATIONS['claude-code']
const otherIntegration = AI_HOOK_INTEGRATIONS['other-agent']

describe('workscribe uninstall', () => {
  describe('shell hook removal', () => {
    it('reports no hooks found when none are installed', async () => {
      mockFs.existsSync.mockReturnValue(false)
      mockIsHookInstalled.mockReturnValue(false)
      mockPrompts.mockResolvedValue({ deleteData: false })

      await makeProgram().parseAsync(['uninstall'], { from: 'user' })

      expect(mockRemoveHook).not.toHaveBeenCalled()
    })

    it('calls removeHook for each rc file that has the hook installed', async () => {
      // existsSync: rc files exist, WORKSCRIBE_DIR does not
      mockFs.existsSync.mockImplementation((p: string) => {
        if (p.endsWith('.zshrc') || p.endsWith('.bashrc') || p.endsWith('.bash_profile')) return true
        return false
      })
      mockIsHookInstalled.mockReturnValue(true)
      mockPrompts.mockResolvedValue({ deleteData: false })

      await makeProgram().parseAsync(['uninstall'], { from: 'user' })

      expect(mockRemoveHook).toHaveBeenCalled()
    })

    it('only removes hooks from files that have them installed', async () => {
      mockFs.existsSync.mockImplementation((p: string) => p.endsWith('.zshrc'))
      mockIsHookInstalled.mockImplementation((p: string) => p.endsWith('.zshrc'))
      mockPrompts.mockResolvedValue({ deleteData: false })

      await makeProgram().parseAsync(['uninstall'], { from: 'user' })

      expect(mockRemoveHook).toHaveBeenCalledTimes(1)
      expect(mockRemoveHook).toHaveBeenCalledWith(expect.stringContaining('.zshrc'))
    })
  })

  describe('data directory', () => {
    it('prompts to delete data when ~/.workscribe exists', async () => {
      mockFs.existsSync.mockReturnValue(true)
      mockIsHookInstalled.mockReturnValue(false)
      mockPrompts.mockResolvedValue({ deleteData: false })

      await makeProgram().parseAsync(['uninstall'], { from: 'user' })

      expect(mockPrompts).toHaveBeenCalledWith(expect.objectContaining({ name: 'deleteData' }))
    })

    it('deletes the data directory when user confirms', async () => {
      mockFs.existsSync.mockReturnValue(true)
      mockIsHookInstalled.mockReturnValue(false)
      mockPrompts.mockResolvedValue({ deleteData: true })

      await makeProgram().parseAsync(['uninstall'], { from: 'user' })

      expect(mockFs.rmSync).toHaveBeenCalledWith(
        '/home/user/.workscribe',
        expect.objectContaining({ recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
      )
    })

    it('says how to remove a folder that stays locked, and sets a failing exit code', async () => {
      mockFs.existsSync.mockReturnValue(true)
      mockIsHookInstalled.mockReturnValue(false)
      mockPrompts.mockResolvedValue({ deleteData: true })
      mockFs.rmSync.mockImplementationOnce(() => undefined) // ~/.workscribe
      mockFs.rmSync.mockImplementationOnce(() => {
        throw new Error('EBUSY: resource busy or locked')
      })
      onTestFinished(() => {
        process.exitCode = undefined
      })

      await makeProgram().parseAsync(['uninstall'], { from: 'user' })

      expect(mockFs.rmSync).toHaveBeenCalledTimes(3) // the other folders are still deleted
      expect(log.warn).toHaveBeenCalledWith(expect.stringContaining('EBUSY'))
      expect(log.warn).toHaveBeenCalledWith(
        expect.stringContaining(removalCommand('/home/user/.local/share/workscribe'))
      )
      expect(process.exitCode).toBe(1)
    })

    it('deletes ~/.workscribe first, and leaves the other folders when it stays, so a retry finds the same data', async () => {
      mockFs.existsSync.mockReturnValue(true)
      mockIsHookInstalled.mockReturnValue(false)
      mockPrompts.mockResolvedValue({ deleteData: true })
      mockFs.rmSync.mockImplementationOnce(() => {
        throw new Error('EBUSY: resource busy or locked')
      })
      onTestFinished(() => {
        process.exitCode = undefined
      })

      await makeProgram().parseAsync(['uninstall'], { from: 'user' })

      expect(mockFs.rmSync).toHaveBeenCalledTimes(1)
      expect(mockFs.rmSync).toHaveBeenCalledWith('/home/user/.workscribe', expect.anything())
      expect(log.warn).toHaveBeenCalledWith(expect.stringContaining('running uninstall again finds the same data'))
    })

    it('keeps the data directory when user declines', async () => {
      mockFs.existsSync.mockReturnValue(true)
      mockIsHookInstalled.mockReturnValue(false)
      mockPrompts.mockResolvedValue({ deleteData: false })

      await makeProgram().parseAsync(['uninstall'], { from: 'user' })

      expect(mockFs.rmSync).not.toHaveBeenCalled()
    })

    it('does not prompt when ~/.workscribe does not exist', async () => {
      mockFs.existsSync.mockReturnValue(false)
      mockIsHookInstalled.mockReturnValue(false)

      await makeProgram().parseAsync(['uninstall'], { from: 'user' })

      expect(mockPrompts).not.toHaveBeenCalled()
    })
  })
})

describe('workscribe uninstall — agent skills', () => {
  const mockLog = log as Record<string, ReturnType<typeof vi.fn>>

  function prepare() {
    const homeSpy = vi.spyOn(os, 'homedir').mockReturnValue(HOME)
    onTestFinished(() => homeSpy.mockRestore())
    mockFs.existsSync.mockReturnValue(false)
    mockIsHookInstalled.mockReturnValue(false)
    mockPrompts.mockResolvedValue({ deleteData: false })
  }

  it('removes Workscribe-installed skills from every skills folder on a full uninstall', async () => {
    prepare()
    vi.mocked(uninstallSkill).mockImplementation((folder: string) =>
      folder.endsWith(path.join('.claude', 'skills')) ? 'removed' : 'not-installed'
    )

    await makeProgram().parseAsync(['uninstall'], { from: 'user' })

    expect(vi.mocked(uninstallSkill).mock.calls.map(([folder]) => folder)).toEqual([
      ...['.claude/skills', '.agents/skills', '.cursor/skills'].map((folder) => path.join(HOME, folder)),
    ])
    expect(mockLog.success).toHaveBeenCalledWith(
      `Removed the Workscribe skill from Claude Code (${path.join('~', '.claude/skills/workscribe')})`
    )
    // folders that never had the skill stay quiet
    expect(mockLog.info).not.toHaveBeenCalledWith(expect.stringContaining("isn't installed"))
  })

  it('warns and still offers to delete data when a skill cannot be removed', async () => {
    prepare()
    mockFs.existsSync.mockReturnValue(true)
    vi.mocked(uninstallSkill).mockImplementation(() => {
      throw new Error('EPERM: operation not permitted')
    })

    await makeProgram().parseAsync(['uninstall'], { from: 'user' })

    expect(mockLog.warn).toHaveBeenCalledWith(expect.stringContaining("Couldn't remove the Workscribe skill"))
    expect(mockPrompts).toHaveBeenCalledWith(expect.objectContaining({ name: 'deleteData' }))
  })

  it('never removes skills with --hooks-only, which npm can run during an upgrade', async () => {
    prepare()

    await makeProgram().parseAsync(['uninstall', '--hooks-only'], { from: 'user' })

    expect(uninstallSkill).not.toHaveBeenCalled()
  })
})

describe('workscribe uninstall — completions and the Claude Code hook (WOR-120)', () => {
  const mockLog = log as Record<string, ReturnType<typeof vi.fn>>

  function prepare() {
    const homeSpy = vi.spyOn(os, 'homedir').mockReturnValue(HOME)
    onTestFinished(() => homeSpy.mockRestore())
    mockFs.existsSync.mockReturnValue(false)
    mockIsHookInstalled.mockReturnValue(false)
    mockPrompts.mockResolvedValue({ deleteData: false })
    vi.mocked(removeCompletions).mockReturnValue(false)
    vi.mocked(claudeCodeIntegration.uninstall).mockReturnValue('not-installed')
    vi.mocked(otherIntegration.uninstall).mockReturnValue('not-installed')
  }

  it('removes a leftover Chronicle hook from the rc files 0.2.1 wrote it to', async () => {
    prepare()
    vi.mocked(removeChronicleHook).mockImplementation((rcFile: string) => rcFile.endsWith('.zshrc'))

    await makeProgram().parseAsync(['uninstall'], { from: 'user' })

    expect(vi.mocked(removeChronicleHook).mock.calls.map(([rcFile]) => rcFile)).toEqual([
      path.join(HOME, '.zshrc'),
      path.join(HOME, '.bashrc'),
    ])
    expect(mockLog.success).toHaveBeenCalledWith(`Old Chronicle hook removed from ${path.join(HOME, '.zshrc')}`)
  })

  it('removes the completions block from every rc file that has one, even without the shell hook', async () => {
    prepare()
    vi.mocked(removeCompletions).mockImplementation((rcFile: string) => rcFile.endsWith('.bashrc'))

    await makeProgram().parseAsync(['uninstall'], { from: 'user' })

    expect(vi.mocked(removeCompletions).mock.calls.map(([rcFile]) => rcFile)).toEqual([
      path.join(HOME, '.zshrc'),
      path.join(HOME, '.bashrc'),
      path.join(HOME, '.bash_profile'),
    ])
    expect(mockLog.success).toHaveBeenCalledWith(`Shell completions removed from ${path.join(HOME, '.bashrc')}`)
    expect(removeFishCompletions).toHaveBeenCalled()
  })

  it('removes the Claude Code hook even when Claude Code is no longer on PATH', async () => {
    prepare()
    vi.mocked(claudeCodeIntegration.uninstall).mockReturnValue('removed')

    await makeProgram().parseAsync(['uninstall'], { from: 'user' })

    expect(claudeCodeIntegration.uninstall).toHaveBeenCalled()
    expect(claudeCodeIntegration.isInstalled).not.toHaveBeenCalled()
    expect(mockLog.success).toHaveBeenCalledWith('Claude Code session hook removed from ~/.claude/settings.json')
  })

  it('warns, with what to do, when settings.json cannot be read', async () => {
    prepare()
    vi.mocked(claudeCodeIntegration.uninstall).mockReturnValue('unreadable')

    await makeProgram().parseAsync(['uninstall'], { from: 'user' })

    expect(mockLog.warn).toHaveBeenCalledWith(expect.stringContaining('workscribe uninstall --hooks-only'))
  })

  it("removes every registered agent's hook, and names each file it could not read", async () => {
    prepare()
    vi.mocked(claudeCodeIntegration.uninstall).mockReturnValue('removed')
    vi.mocked(otherIntegration.uninstall).mockReturnValue('unreadable')

    await makeProgram().parseAsync(['uninstall'], { from: 'user' })

    expect(mockLog.success).toHaveBeenCalledWith('Claude Code session hook removed from ~/.claude/settings.json')
    expect(mockLog.warn).toHaveBeenCalledWith(expect.stringContaining("Couldn't read ~/.other/hooks.json"))
    expect(mockLog.warn).toHaveBeenCalledWith(expect.stringContaining('Other Agent session hook was left in place'))
  })

  it('removes completions and the Claude Code hook with --hooks-only too', async () => {
    prepare()

    await makeProgram().parseAsync(['uninstall', '--hooks-only'], { from: 'user' })

    expect(removeCompletions).toHaveBeenCalledTimes(3)
    expect(claudeCodeIntegration.uninstall).toHaveBeenCalled()
  })
})

describe('workscribe uninstall — the PowerShell hook', () => {
  const originalPlatform = Object.getOwnPropertyDescriptor(process, 'platform')!
  const edition = {
    name: 'pwsh',
    rcFile: 'C:\\Users\\dev\\Documents\\PowerShell\\profile.ps1',
    executable: 'pwsh',
    executionPolicy: 'RemoteSigned',
  }

  beforeEach(() => {
    vi.clearAllMocks()
    mockFs.existsSync.mockReturnValue(false)
    mockPrompts.mockResolvedValue({ deleteData: false })
  })
  afterEach(() => {
    Object.defineProperty(process, 'platform', originalPlatform)
  })

  it('takes the block out of each edition and deletes the hook file on Windows', async () => {
    Object.defineProperty(process, 'platform', { value: 'win32' })
    vi.mocked(findPowerShellTargets).mockReturnValue({ targets: [edition], unanswered: [] })
    vi.mocked(removeFromProfile).mockReturnValue({ kind: 'removed', target: edition, backup: 'profile.ps1.backup' })
    vi.mocked(removeHookFile).mockReturnValue(true)

    await makeProgram().parseAsync(['uninstall'], { from: 'user' })

    expect(removeFromProfile).toHaveBeenCalledWith(edition)
    expect(removeHookFile).toHaveBeenCalledWith('/home/user/.local/share/workscribe/shell/hook.ps1')
    expect(vi.mocked(log.success)).toHaveBeenCalledWith(`PowerShell hook removed from ${edition.rcFile}`)
    expect(vi.mocked(log.plain)).toHaveBeenCalledWith(
      expect.stringContaining('Close PowerShell windows that are already open')
    )
  })

  it('reports a profile it could not change and still deletes the hook file', async () => {
    Object.defineProperty(process, 'platform', { value: 'win32' })
    vi.mocked(findPowerShellTargets).mockReturnValue({ targets: [edition], unanswered: [] })
    vi.mocked(removeFromProfile).mockReturnValue({ kind: 'failed', target: edition, reason: 'EBUSY' })

    await makeProgram().parseAsync(['uninstall'], { from: 'user' })

    expect(vi.mocked(log.warn)).toHaveBeenCalledWith(expect.stringContaining('EBUSY'))
    expect(removeHookFile).toHaveBeenCalled()
  })

  it('does not look for PowerShell off Windows', async () => {
    Object.defineProperty(process, 'platform', { value: 'linux' })
    await makeProgram().parseAsync(['uninstall'], { from: 'user' })

    expect(findPowerShellTargets).not.toHaveBeenCalled()
    expect(removeHookFile).not.toHaveBeenCalled()
  })
})

describe('workscribe uninstall — what is already running', () => {
  it.each([[['uninstall']], [['uninstall', '--hooks-only']]])(
    '%s turns capture off before removing anything',
    async (args) => {
      vi.mocked(isHookInstalled).mockReturnValue(true)
      mockFs.existsSync.mockImplementation((file: unknown) => String(file).endsWith('.zshrc'))
      mockPrompts.mockResolvedValue({ deleteData: false })

      await makeProgram().parseAsync(args, { from: 'user' })

      const marked = vi.mocked(markUninstalled).mock.invocationCallOrder[0]!
      expect(marked).toBeLessThan(vi.mocked(removeHook).mock.invocationCallOrder[0]!)
    }
  )

  it('says so, and carries on, when the marker cannot be written', async () => {
    vi.mocked(markUninstalled).mockImplementationOnce(() => {
      throw new Error('EPERM')
    })
    mockFs.existsSync.mockReturnValue(false)

    await makeProgram().parseAsync(['uninstall'], { from: 'user' })

    expect(log.warn).toHaveBeenCalledWith(expect.stringContaining('close open terminals'))
    expect(process.exitCode).toBe(1)
    process.exitCode = 0
  })

  it.each([true, false])('turns capture off again after the data question (delete: %s)', async (deleteData) => {
    mockFs.existsSync.mockImplementation((file: unknown) => String(file).endsWith('workscribe'))
    mockPrompts.mockResolvedValue({ deleteData })

    await makeProgram().parseAsync(['uninstall'], { from: 'user' })

    expect(markUninstalled).toHaveBeenCalledTimes(2)
  })
})
