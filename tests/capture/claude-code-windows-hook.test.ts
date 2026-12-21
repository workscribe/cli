import fs from 'fs'
import path from 'path'
import { describe, it, expect, vi, beforeEach, afterEach, afterAll } from 'vitest'

// WOR-241: Claude Code's hooks on Windows. The platform is spoofed; the settings file is real, in a temp home.

const home = vi.hoisted(() => ({ dir: '' }))
vi.mock('os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('os')>()
  const realFs = await vi.importActual<typeof import('fs')>('fs')
  home.dir = realFs.mkdtempSync(`${actual.tmpdir()}/workscribe-claude-win-`)
  return { ...actual, default: { ...actual, homedir: () => home.dir } }
})
vi.mock('../../src/capture/shell-hook', () => ({ resolveWorkscribeBinary: vi.fn() }))
vi.mock('../../src/utils/find-executable', () => ({ findExecutable: vi.fn() }))
vi.mock('child_process', () => ({ execFileSync: vi.fn() }))

import { claudeCodeIntegration, claudeHookShell, checkHookHealth } from '../../src/capture/hooks/claude-code'
import { buildHookCommand } from '../../src/capture/hooks/hook-command'
import { resolveWorkscribeBinary } from '../../src/capture/shell-hook'
import { findExecutable } from '../../src/utils/find-executable'

const mockResolveBinary = vi.mocked(resolveWorkscribeBinary)
const mockFindExecutable = vi.mocked(findExecutable)

const SETTINGS_FILE = () => path.join(home.dir, '.claude', 'settings.json')
const readSettings = () => JSON.parse(fs.readFileSync(SETTINGS_FILE(), 'utf8'))
const BINARY = 'C:\\Users\\Dev Name\\AppData\\Roaming\\npm\\node_modules\\@workscribe\\cli\\dist\\index.js'
const ALL_EVENTS = ['PostToolUse', 'PostToolUseFailure', 'UserPromptSubmit', 'Stop', 'PostCompact', 'SessionEnd']

function useWindows(options: { bash: boolean }): void {
  vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
  mockFindExecutable.mockReturnValue(options.bash ? 'C:\\Program Files\\Git\\bin\\bash.exe' : null)
}

beforeEach(() => {
  fs.rmSync(path.join(home.dir, '.claude'), { recursive: true, force: true })
  mockResolveBinary.mockReturnValue(BINARY)
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

afterAll(() => {
  fs.rmSync(home.dir, { recursive: true, force: true })
})

describe('claudeHookShell', () => {
  const none = () => false

  it('is sh off Windows', () => {
    expect(claudeHookShell({ platform: 'darwin' })).toBe('posix')
    expect(claudeHookShell({ platform: 'linux' })).toBe('posix')
  })

  it('is bash on Windows when CLAUDE_CODE_GIT_BASH_PATH names a file', () => {
    const environment = { CLAUDE_CODE_GIT_BASH_PATH: 'D:\\Tools\\Git\\bin\\bash.exe' }
    const fileExists = (filePath: string) => filePath === environment.CLAUDE_CODE_GIT_BASH_PATH
    expect(claudeHookShell({ platform: 'win32', environment, fileExists, findBash: () => null })).toBe('bash')
  })

  it('is bash on Windows when bash is on PATH', () => {
    expect(claudeHookShell({ platform: 'win32', environment: {}, fileExists: none, findBash: () => 'bash.exe' })).toBe(
      'bash'
    )
  })

  it.each(['C:\\Program Files\\Git\\bin\\bash.exe', 'C:\\Program Files (x86)\\Git\\bin\\bash.exe'])(
    'is bash on Windows when Git is at its usual place (%s)',
    (location) => {
      const fileExists = (filePath: string) => filePath === location
      expect(claudeHookShell({ platform: 'win32', environment: {}, fileExists, findBash: () => null })).toBe('bash')
    }
  )

  it('is PowerShell on Windows when no Git Bash is found, and ignores a configured path that is not a file', () => {
    const environment = { CLAUDE_CODE_GIT_BASH_PATH: 'D:\\gone\\bash.exe' }
    expect(claudeHookShell({ platform: 'win32', environment, fileExists: none, findBash: () => null })).toBe(
      'powershell'
    )
  })
})

describe('claudeCodeIntegration on Windows with Git Bash', () => {
  beforeEach(() => useWindows({ bash: true }))

  it('writes the bash form and shell "bash" on every Workscribe hook, with forward slashes', () => {
    expect(claudeCodeIntegration.install()).toBe('installed')

    const settings = readSettings()
    expect(Object.keys(settings.hooks)).toEqual(ALL_EVENTS)
    const expectedPrefix = `"${process.execPath.replace(/\\/g, '/')}" "${BINARY.replace(/\\/g, '/')}" _hook --source claude-code`
    for (const event of ALL_EVENTS) {
      const [hook] = settings.hooks[event][0].hooks
      expect(hook.shell).toBe('bash')
      expect(hook.command.startsWith(expectedPrefix)).toBe(true)
      expect(hook.command).not.toContain('test -x')
      expect(hook.command).not.toContain('|| true')
    }
  })

  it('reads what it wrote as current, installed and healthy; a missing script is named', () => {
    claudeCodeIntegration.install()

    expect(claudeCodeIntegration.isHookInstalled()).toBe(true)
    expect(claudeCodeIntegration.isHookOutdated?.()).toBe(false)
    expect(checkHookHealth()).toMatchObject({ installed: true, pinned: true, guarded: true, nodeMissing: false })
    // The spoofed Windows script path is a file nowhere on this machine
    expect(checkHookHealth().binaryMissing).toBe(true)
  })

  it('is outdated when Git Bash goes away (the hooks must now be PowerShell) and installing again fixes it', () => {
    claudeCodeIntegration.install()
    mockFindExecutable.mockReturnValue(null)

    expect(claudeCodeIntegration.isHookInstalled()).toBe(false)
    expect(claudeCodeIntegration.isHookOutdated?.()).toBe(true)

    claudeCodeIntegration.install()
    expect(readSettings().hooks.PostToolUse[0].hooks[0].shell).toBe('powershell')
    expect(claudeCodeIntegration.isHookInstalled()).toBe(true)
  })

  it('uninstalls its hooks', () => {
    claudeCodeIntegration.install()

    expect(claudeCodeIntegration.uninstall()).toBe('removed')
    expect(readSettings().hooks).toBeUndefined()
  })

  it('offers the update for a hook from before Windows support (a POSIX-form command, no shell)', () => {
    const legacy = buildHookCommand({
      nodePath: process.execPath,
      binaryPath: BINARY,
      args: '_hook --source claude-code',
    })
    fs.mkdirSync(path.dirname(SETTINGS_FILE()), { recursive: true })
    fs.writeFileSync(
      SETTINGS_FILE(),
      JSON.stringify({ hooks: { PostToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: legacy }] }] } })
    )

    expect(claudeCodeIntegration.isHookInstalled()).toBe(false)
    expect(claudeCodeIntegration.isHookOutdated?.()).toBe(true)
  })
})

describe('claudeCodeIntegration on Windows without Git Bash', () => {
  beforeEach(() => useWindows({ bash: false }))

  it('writes the PowerShell form and shell "powershell" on every Workscribe hook', () => {
    claudeCodeIntegration.install()

    for (const event of ALL_EVENTS) {
      const [hook] = readSettings().hooks[event][0].hooks
      expect(hook.shell).toBe('powershell')
      expect(hook.command.startsWith(`& '${process.execPath}' '${BINARY}' _hook --source claude-code`)).toBe(true)
    }
    expect(claudeCodeIntegration.isHookInstalled()).toBe(true)
  })

  it("keeps other tools' hooks and removes only its own", () => {
    fs.mkdirSync(path.dirname(SETTINGS_FILE()), { recursive: true })
    fs.writeFileSync(
      SETTINGS_FILE(),
      JSON.stringify({ hooks: { PostToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'other' }] }] } })
    )

    claudeCodeIntegration.install()
    claudeCodeIntegration.uninstall()

    expect(readSettings().hooks.PostToolUse[0].hooks).toEqual([{ type: 'command', command: 'other' }])
  })
})

describe('claudeCodeIntegration off Windows', () => {
  it('writes no shell field and the same guarded command as ever', () => {
    claudeCodeIntegration.install()

    const [hook] = readSettings().hooks.PostToolUse[0].hooks
    expect(hook).not.toHaveProperty('shell')
    expect(hook.command).toBe(
      buildHookCommand({ nodePath: process.execPath, binaryPath: BINARY, args: '_hook --source claude-code' })
    )
  })
})
