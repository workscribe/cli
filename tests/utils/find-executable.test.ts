import { describe, it, expect, afterAll } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import {
  findExecutable,
  defaultExecutableEnvironment,
  type ExecutableEnvironment,
} from '../../src/utils/find-executable'

/** A machine described by the files on it: what exists, and which of those can run. */
function machine(options: {
  platform: NodeJS.Platform
  pathVariable: string
  pathExtVariable?: string
  files: string[]
  notRunnable?: string[]
}): ExecutableEnvironment {
  const files = new Set(options.files)
  const notRunnable = new Set(options.notRunnable ?? [])
  return {
    platform: options.platform,
    pathVariable: options.pathVariable,
    pathExtVariable: options.pathExtVariable,
    isFile: (filePath) => files.has(filePath),
    isExecutable: (filePath) => files.has(filePath) && !notRunnable.has(filePath),
  }
}

describe('findExecutable on POSIX', () => {
  const posix = (files: string[], notRunnable: string[] = [], pathVariable = '/opt/bin:/usr/local/bin:/usr/bin') =>
    machine({ platform: 'linux', pathVariable, files, notRunnable })

  it('finds the first runnable file on PATH, in PATH order', () => {
    const environment = posix(['/usr/local/bin/claude', '/usr/bin/claude'])

    expect(findExecutable('claude', environment)).toBe('/usr/local/bin/claude')
  })

  it('skips a file that cannot run, and a folder with the same name', () => {
    const environment = posix(['/opt/bin/claude', '/usr/bin/claude'], ['/opt/bin/claude'])

    expect(findExecutable('claude', environment)).toBe('/usr/bin/claude')
  })

  it('is null when nothing on PATH has the name', () => {
    expect(findExecutable('claude', posix(['/usr/bin/git']))).toBeNull()
  })

  it('skips empty PATH entries', () => {
    const environment = posix(['/usr/bin/claude'], [], '::/usr/bin:')

    expect(findExecutable('claude', environment)).toBe('/usr/bin/claude')
  })

  it('does not add extensions, whatever PATHEXT holds', () => {
    const environment = machine({
      platform: 'linux',
      pathVariable: '/usr/bin',
      pathExtVariable: '.EXE;.CMD',
      files: ['/usr/bin/claude.cmd'],
    })

    expect(findExecutable('claude', environment)).toBeNull()
  })

  it('is null for an empty PATH', () => {
    expect(findExecutable('claude', posix(['/usr/bin/claude'], [], ''))).toBeNull()
  })
})

describe('findExecutable on Windows', () => {
  const windows = (files: string[], pathExtVariable?: string, pathVariable = 'C:\\tools;C:\\Users\\dev\\npm') =>
    machine({ platform: 'win32', pathVariable, pathExtVariable, files })

  const toolsClaudeExe = path.win32.join('C:\\tools', 'claude.exe')
  const npmClaudeCmd = path.win32.join('C:\\Users\\dev\\npm', 'claude.cmd')
  const npmCodexCmd = path.win32.join('C:\\Users\\dev\\npm', 'codex.cmd')

  it('finds a native claude.exe', () => {
    expect(findExecutable('claude', windows([toolsClaudeExe]))).toBe(toolsClaudeExe)
  })

  it('finds the claude.cmd and codex.cmd shims npm leaves', () => {
    const environment = windows([npmClaudeCmd, npmCodexCmd])

    expect(findExecutable('claude', environment)).toBe(npmClaudeCmd)
    expect(findExecutable('codex', environment)).toBe(npmCodexCmd)
  })

  it('finds a command asked for with its extension', () => {
    expect(findExecutable('claude.exe', windows([toolsClaudeExe]))).toBe(toolsClaudeExe)
    // The extension is recognized in any case, so `.exe` isn't added a second time
    const upper = path.win32.join('C:\\tools', 'CLAUDE.EXE')
    expect(findExecutable('CLAUDE.EXE', windows([upper]))).toBe(upper)
  })

  it('tries PATHEXT in its order, inside the first folder that has one', () => {
    const cmd = path.win32.join('C:\\tools', 'claude.cmd')
    const environment = windows([cmd, toolsClaudeExe], '.CMD;.EXE')

    expect(findExecutable('claude', environment)).toBe(cmd)
  })

  it('takes a folder earlier on PATH before an extension earlier in PATHEXT', () => {
    const environment = windows([toolsClaudeExe, npmClaudeCmd], '.CMD;.EXE')

    expect(findExecutable('claude', environment)).toBe(toolsClaudeExe)
  })

  it('uses .COM;.EXE;.BAT;.CMD when PATHEXT is not set', () => {
    const bat = path.win32.join('C:\\tools', 'claude.bat')

    expect(findExecutable('claude', windows([bat]))).toBe(bat)
  })

  it('does not count an extensionless file, which Windows cannot run', () => {
    expect(findExecutable('claude', windows([path.win32.join('C:\\tools', 'claude')]))).toBeNull()
  })

  it('does not count a .ps1 script that PATHEXT leaves out', () => {
    expect(findExecutable('claude', windows([path.win32.join('C:\\tools', 'claude.ps1')]))).toBeNull()
  })

  it('reads PATH entries in quotes', () => {
    const environment = windows([toolsClaudeExe], undefined, '"C:\\tools";C:\\other')

    expect(findExecutable('claude', environment)).toBe(toolsClaudeExe)
  })
})

describe('findExecutable on this machine', () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'workscribe-find-'))
  afterAll(() => {
    fs.rmSync(folder, { recursive: true, force: true })
  })

  it.skipIf(process.platform === 'win32')(
    'finds an executable, and skips a plain file and a folder of the same name',
    () => {
      const first = path.join(folder, 'first')
      const second = path.join(folder, 'second')
      fs.mkdirSync(first)
      fs.mkdirSync(path.join(first, 'agent'))
      fs.mkdirSync(second)
      fs.writeFileSync(path.join(second, 'agent'), '#!/bin/sh\n', { mode: 0o755 })
      fs.writeFileSync(path.join(second, 'plain'), 'x', { mode: 0o644 })
      const environment: ExecutableEnvironment = {
        ...defaultExecutableEnvironment(),
        pathVariable: [first, second].join(path.delimiter),
      }

      expect(findExecutable('agent', environment)).toBe(path.join(second, 'agent'))
      expect(findExecutable('plain', environment)).toBeNull()
    }
  )

  it('finds node, which is running this test, on this machine PATH', () => {
    expect(findExecutable('node')).not.toBeNull()
  })
})

// A Store install of PowerShell 7 puts an app execution alias on PATH: Windows runs it, but `stat` refuses to follow it
describe('a Windows app execution alias', () => {
  const failing = (code: string) => (): never => {
    throw Object.assign(new Error(code), { code })
  }
  const fileSystem = (statCode: string, isLink: boolean) => ({
    statSync: failing(statCode),
    lstatSync: () => ({ isSymbolicLink: () => isLink }),
    accessSync: () => undefined,
  })
  const isFile = (platform: NodeJS.Platform, statCode: string, isLink: boolean, countsStoreAliases = true): boolean =>
    defaultExecutableEnvironment(
      platform,
      fileSystem(statCode, isLink) as never,
      countsStoreAliases ? { countsStoreAliases } : undefined
    ).isFile('pwsh.exe')

  it('counts as a file on Windows when asked to', () => {
    expect(isFile('win32', 'EACCES', true)).toBe(true)
  })

  it('does not count by default, so a Store stub for an app that is not installed is not a command', () => {
    expect(isFile('win32', 'EACCES', true, false)).toBe(false)
  })

  it.each([
    ['a link whose target is gone', 'win32', 'ENOENT', true],
    ['a file that may not be looked at and is no link', 'win32', 'EACCES', false],
    ['the same answer on another system', 'linux', 'EACCES', true],
  ] as const)('is not %s', (_name, platform, statCode, isLink) => {
    expect(isFile(platform, statCode, isLink)).toBe(false)
  })
})
