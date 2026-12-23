import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('fs', () => ({ default: { accessSync: vi.fn(), statSync: vi.fn(), constants: { X_OK: 1 } } }))
vi.mock('child_process', () => ({ execFileSync: vi.fn() }))
vi.mock('../../src/utils/find-executable', () => ({ findExecutable: vi.fn() }))

import fs from 'fs'
import { execFileSync } from 'child_process'
import { healthOfCommands, isCommandCurrent, isExecutable } from '../../src/capture/hooks/hook-health'
import { buildHookCommand } from '../../src/capture/hooks/hook-command'
import { findExecutable } from '../../src/utils/find-executable'

const mockAccess = vi.mocked(fs.accessSync)
const mockStat = vi.mocked(fs.statSync)
const mockExec = vi.mocked(execFileSync)
const mockFind = vi.mocked(findExecutable)

const GUARDED = buildHookCommand({
  nodePath: '/opt/node/bin/node',
  binaryPath: '/opt/bin/workscribe',
  args: '_hook --source claude-code',
})
const BARE = buildHookCommand({ nodePath: '/opt/node/bin/node', binaryPath: null, args: '_hook --source claude-code' })
const UNGUARDED = '"/opt/node/bin/node" "/opt/bin/workscribe" _hook --source claude-code'

beforeEach(() => {
  mockAccess.mockImplementation(() => undefined)
  mockStat.mockReturnValue({ isFile: () => true } as fs.Stats)
  mockFind.mockReturnValue('/usr/local/bin/workscribe')
})

describe('healthOfCommands', () => {
  it('is not installed with no commands, and probes nothing', () => {
    expect(healthOfCommands([])).toEqual({
      installed: false,
      pinned: true,
      guarded: true,
      nodeMissing: false,
      binaryMissing: false,
      confirmedBroken: null,
    })
    expect(mockExec).not.toHaveBeenCalled()
  })

  it('is healthy when every command is pinned and guarded and Node is there, with no live probe', () => {
    expect(healthOfCommands([GUARDED])).toEqual({
      installed: true,
      pinned: true,
      guarded: true,
      nodeMissing: false,
      binaryMissing: false,
      confirmedBroken: null,
    })
    expect(mockExec).not.toHaveBeenCalled()
  })

  it('says the Node.js a pinned hook runs is gone', () => {
    // POSIX asks whether it may run (access), Windows whether it is a file (stat)
    mockAccess.mockImplementation(() => {
      throw new Error('ENOENT')
    })
    mockStat.mockImplementation(() => {
      throw new Error('ENOENT')
    })

    expect(healthOfCommands([GUARDED])).toMatchObject({ pinned: true, nodeMissing: true })
  })

  it('says the Workscribe script a pinned hook runs is gone, with Node still there', () => {
    mockStat.mockImplementation((file) => {
      if (file === '/opt/bin/workscribe') throw new Error('ENOENT')
      return { isFile: () => true } as fs.Stats
    })

    expect(healthOfCommands([GUARDED])).toMatchObject({ pinned: true, nodeMissing: false, binaryMissing: true })
  })

  it('says a hook from before the guard was added is unguarded', () => {
    expect(healthOfCommands([UNGUARDED])).toMatchObject({ pinned: true, guarded: false })
  })

  it('probes a bare command, and says whether it is broken right now', () => {
    expect(healthOfCommands([BARE])).toMatchObject({ pinned: false, confirmedBroken: false })

    mockExec.mockImplementation(() => {
      throw new Error('not found')
    })
    expect(healthOfCommands([BARE])).toMatchObject({ pinned: false, confirmedBroken: true })
  })

  it('says a bare command is broken without running it when workscribe is not on PATH', () => {
    mockFind.mockReturnValue(null)

    expect(healthOfCommands([BARE])).toMatchObject({ pinned: false, confirmedBroken: true })
    expect(mockExec).not.toHaveBeenCalled()
  })
})

describe('healthOfCommands — running the bare command on each platform', () => {
  const platform = process.platform
  afterEach(() => {
    Object.defineProperty(process, 'platform', { value: platform })
  })

  it.each([
    ['win32', true],
    ['linux', false],
    ['darwin', false],
  ])('%s: runs `workscribe --version` with shell %s', (name, shell) => {
    Object.defineProperty(process, 'platform', { value: name })

    healthOfCommands([BARE])

    expect(mockExec).toHaveBeenCalledWith(
      'workscribe',
      ['--version'],
      expect.objectContaining({ shell, timeout: 2000 })
    )
  })
})

describe('a pinned script without the execute bit', () => {
  it('still counts as there: an agent hook runs it through node', () => {
    mockStat.mockReturnValue({ isFile: () => true } as fs.Stats)
    mockAccess.mockImplementation(() => {
      throw new Error('EACCES')
    })

    expect(healthOfCommands([GUARDED])).toMatchObject({ binaryMissing: false })
  })
})

describe('isExecutable', () => {
  it('on Windows is any regular file: there is no execute bit', () => {
    mockStat.mockReturnValue({ isFile: () => true } as fs.Stats)

    expect(isExecutable('C:\\node\\node.exe', 'win32')).toBe(true)
    expect(mockAccess).not.toHaveBeenCalled()
  })

  it('on Windows is not a folder, or a file that is not there', () => {
    mockStat.mockReturnValueOnce({ isFile: () => false } as fs.Stats)
    mockStat.mockImplementationOnce(() => {
      throw new Error('ENOENT')
    })

    expect(isExecutable('C:\\folder', 'win32')).toBe(false)
    expect(isExecutable('C:\\gone.exe', 'win32')).toBe(false)
  })

  it('elsewhere asks for the execute bit', () => {
    expect(isExecutable('/usr/bin/node', 'linux')).toBe(true)
    expect(mockAccess).toHaveBeenCalledWith('/usr/bin/node', 1)

    mockAccess.mockImplementation(() => {
      throw new Error('EACCES')
    })
    expect(isExecutable('/usr/bin/node', 'linux')).toBe(false)
  })
})

// ─── Windows (WOR-241) ────────────────────────────────────────────────────────

describe('healthOfCommands for a Windows shell', () => {
  const WINDOWS_CMD = buildHookCommand({
    nodePath: 'C:\\Program Files\\nodejs\\node.exe',
    binaryPath: 'C:\\npm\\workscribe\\index.js',
    args: '_hook --source claude-code',
    shell: 'cmd',
  })

  it('counts a plain pinned command as guarded and healthy', () => {
    expect(healthOfCommands([WINDOWS_CMD], 'cmd')).toEqual({
      installed: true,
      pinned: true,
      guarded: true,
      nodeMissing: false,
      binaryMissing: false,
      confirmedBroken: null,
    })
    expect(mockExec).not.toHaveBeenCalled()
  })

  it('names a missing Node or script', () => {
    mockAccess.mockImplementation(() => {
      throw new Error('ENOENT')
    })
    mockStat.mockImplementation(() => {
      throw new Error('ENOENT')
    })
    expect(healthOfCommands([WINDOWS_CMD], 'cmd')).toMatchObject({ nodeMissing: true, binaryMissing: true })
  })

  it('still reads a bare POSIX command as unguarded when the machine writes posix', () => {
    expect(healthOfCommands(['workscribe _hook --source claude-code'], 'posix').guarded).toBe(false)
  })
})

describe('isCommandCurrent by shell', () => {
  it('accepts a plain Windows command for a Windows shell, and rejects a POSIX guard there', () => {
    const plain = '"/opt/node/bin/node" "/opt/bin/workscribe" _hook --source claude-code'
    expect(isCommandCurrent(plain, 'cmd')).toBe(true)
    expect(isCommandCurrent(GUARDED, 'cmd')).toBe(false)
    expect(isCommandCurrent(GUARDED, 'posix')).toBe(true)
    expect(isCommandCurrent(plain, 'posix')).toBe(false)
  })
})
