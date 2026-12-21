import fs from 'fs'
import path from 'path'
import { describe, it, expect, vi, beforeEach, afterEach, afterAll } from 'vitest'

// WOR-241: Antigravity's hooks on Windows, where it starts a command through cmd.exe. The platform is spoofed; the
// hooks file is real, in a temp home.

const home = vi.hoisted(() => ({ dir: '' }))
vi.mock('os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('os')>()
  const realFs = await vi.importActual<typeof import('fs')>('fs')
  home.dir = realFs.mkdtempSync(`${actual.tmpdir()}/workscribe-agy-win-`)
  return { ...actual, default: { ...actual, homedir: () => home.dir } }
})
const { BINARY } = vi.hoisted(() => ({
  BINARY: 'C:\\Users\\Dev Name\\AppData\\Roaming\\npm\\node_modules\\@workscribe\\cli\\dist\\index.js',
}))
vi.mock('../../src/capture/shell-hook', () => ({ resolveWorkscribeBinary: () => BINARY }))
vi.mock('child_process', () => ({ execFileSync: vi.fn() }))

import { antigravityIntegration, checkHookHealth } from '../../src/capture/hooks/antigravity'
import { buildHookCommand } from '../../src/capture/hooks/hook-command'

const HOOKS_FILE = () => path.join(home.dir, '.gemini', 'config', 'hooks.json')
const readHooks = () => JSON.parse(fs.readFileSync(HOOKS_FILE(), 'utf8'))
const WATCHED = ['run_command', 'edit_file', 'write_file']

beforeEach(() => {
  fs.rmSync(path.join(home.dir, '.gemini'), { recursive: true, force: true })
})

afterEach(() => {
  vi.restoreAllMocks()
})

afterAll(() => {
  fs.rmSync(home.dir, { recursive: true, force: true })
})

describe('antigravityIntegration on Windows', () => {
  beforeEach(() => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
  })

  it('writes the cmd.exe form for each watched tool: quoted paths, no POSIX guard', () => {
    expect(antigravityIntegration.install()).toBe('installed')

    const groups = readHooks().workscribe.PostToolUse
    expect(groups.map((group: { matcher: string }) => group.matcher)).toEqual(WATCHED)
    for (const group of groups) {
      expect(group.hooks[0]).toEqual({
        type: 'command',
        timeout: 10,
        command: `"${process.execPath}" "${BINARY}" _hook --source antigravity`,
      })
    }
  })

  it('reads what it wrote as current and installed, and a missing script is named', () => {
    antigravityIntegration.install()

    expect(antigravityIntegration.isHookInstalled()).toBe(true)
    expect(antigravityIntegration.isHookOutdated?.()).toBe(false)
    expect(checkHookHealth()).toMatchObject({ installed: true, pinned: true, guarded: true, nodeMissing: false })
    expect(checkHookHealth().binaryMissing).toBe(true)
  })

  it('offers the update for a POSIX-form hook on Windows, and for a bare one', () => {
    for (const command of [
      buildHookCommand({ nodePath: process.execPath, binaryPath: BINARY, args: '_hook --source antigravity' }),
      'workscribe _hook --source antigravity',
    ]) {
      const handler = { type: 'command', command, timeout: 10 }
      fs.mkdirSync(path.dirname(HOOKS_FILE()), { recursive: true })
      fs.writeFileSync(
        HOOKS_FILE(),
        JSON.stringify({ workscribe: { PostToolUse: WATCHED.map((tool) => ({ matcher: tool, hooks: [handler] })) } })
      )

      expect(antigravityIntegration.isHookInstalled()).toBe(false)
      expect(antigravityIntegration.isHookOutdated?.()).toBe(true)
    }
  })

  it('uninstalls its hooks', () => {
    antigravityIntegration.install()

    expect(antigravityIntegration.uninstall()).toBe('removed')
    expect(fs.readFileSync(HOOKS_FILE(), 'utf8')).toBe('{}')
  })
})

describe('antigravityIntegration off Windows', () => {
  it('keeps the guarded POSIX command', () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('linux')
    antigravityIntegration.install()

    const [handler] = readHooks().workscribe.PostToolUse[0].hooks
    expect(handler.command).toBe(
      buildHookCommand({ nodePath: process.execPath, binaryPath: BINARY, args: '_hook --source antigravity' })
    )
  })
})
