import { describe, it, expect, vi } from 'vitest'

vi.mock('fs', () => ({ default: { rmSync: vi.fn(), renameSync: vi.fn() } }))

import fs from 'fs'
import { removeFolder, renameWithRetry, removalCommand } from '../../src/utils/locked-files'

const mockRm = vi.mocked(fs.rmSync)
const mockRename = vi.mocked(fs.renameSync)

function lockedError(code: string): NodeJS.ErrnoException {
  return Object.assign(new Error(code), { code })
}

describe('removeFolder', () => {
  it('deletes recursively and lets Node retry a locked folder', () => {
    removeFolder('/data/workscribe')

    expect(mockRm).toHaveBeenCalledWith('/data/workscribe', {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 200,
    })
  })
})

describe('renameWithRetry', () => {
  it('on Windows waits out a lock and then renames', () => {
    const sleep = vi.fn()
    mockRename.mockImplementationOnce(() => {
      throw lockedError('EBUSY')
    })
    mockRename.mockImplementationOnce(() => {
      throw lockedError('EPERM')
    })

    renameWithRetry('a', 'b', { platform: 'win32', sleep })

    expect(mockRename).toHaveBeenCalledTimes(3)
    expect(sleep).toHaveBeenCalledTimes(2)
  })

  it('on Windows gives up after five retries and throws the last error', () => {
    const sleep = vi.fn()
    mockRename.mockImplementation(() => {
      throw lockedError('EACCES')
    })

    expect(() => renameWithRetry('a', 'b', { platform: 'win32', sleep })).toThrow('EACCES')

    expect(mockRename).toHaveBeenCalledTimes(6)
    mockRename.mockReset()
  })

  it('does not retry an error that is not a lock', () => {
    const sleep = vi.fn()
    mockRename.mockImplementationOnce(() => {
      throw lockedError('ENOENT')
    })

    expect(() => renameWithRetry('a', 'b', { platform: 'win32', sleep })).toThrow('ENOENT')

    expect(sleep).not.toHaveBeenCalled()
  })

  it('elsewhere renames once: those errors are permanent', () => {
    const sleep = vi.fn()
    mockRename.mockImplementationOnce(() => {
      throw lockedError('EPERM')
    })

    expect(() => renameWithRetry('a', 'b', { platform: 'linux', sleep })).toThrow('EPERM')

    expect(mockRename).toHaveBeenCalledTimes(1)
    expect(sleep).not.toHaveBeenCalled()
  })

  it('renames without waiting when nothing is locked', () => {
    const sleep = vi.fn()

    renameWithRetry('a', 'b', { platform: 'win32', sleep })

    expect(mockRename).toHaveBeenCalledWith('a', 'b')
    expect(sleep).not.toHaveBeenCalled()
  })
})

describe('removalCommand', () => {
  it('is rm -rf on POSIX and Remove-Item on Windows', () => {
    expect(removalCommand('/home/dev/.workscribe', 'linux')).toBe("rm -rf '/home/dev/.workscribe'")
    expect(removalCommand('C:\\Users\\dev\\AppData\\Local\\workscribe', 'win32')).toBe(
      "Remove-Item -LiteralPath 'C:\\Users\\dev\\AppData\\Local\\workscribe' -Recurse -Force"
    )
  })

  it('keeps a path with spaces, $, backticks and double quotes literal', () => {
    expect(removalCommand('/a b/$HOME/`x`/"y"', 'darwin')).toBe('rm -rf \'/a b/$HOME/`x`/"y"\'')
  })

  it('escapes a single quote for each shell', () => {
    expect(removalCommand("/it's", 'linux')).toBe("rm -rf '/it'\\''s'")
    expect(removalCommand("C:\\it's", 'win32')).toBe("Remove-Item -LiteralPath 'C:\\it''s' -Recurse -Force")
  })

  it('doubles the typographic quotes PowerShell also reads as quotes', () => {
    expect(removalCommand('C:\\Users\\O\u2019Brien', 'win32')).toBe(
      "Remove-Item -LiteralPath 'C:\\Users\\O\u2019\u2019Brien' -Recurse -Force"
    )
  })

  it('leaves the ~ of a shown path where the shell expands it', () => {
    expect(removalCommand('~/.claude/skills/workscribe', 'darwin')).toBe("rm -rf ~/'.claude/skills/workscribe'")
    expect(removalCommand('~/.claude/skills/workscribe', 'win32')).toBe(
      "Remove-Item -LiteralPath (Join-Path $HOME '.claude/skills/workscribe') -Recurse -Force"
    )
  })
})
