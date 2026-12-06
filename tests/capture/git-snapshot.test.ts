import { describe, it, expect, vi } from 'vitest'

vi.mock('child_process', () => ({ execSync: vi.fn(), spawnSync: vi.fn() }))

import { execSync, spawnSync } from 'child_process'
import { getCommitsDuring, getCommitsSince } from '../../src/capture/git-snapshot'

const mockExecSync = execSync as ReturnType<typeof vi.fn>
const mockSpawnSync = spawnSync as ReturnType<typeof vi.fn>

describe('getCommitsSince', () => {
  it('returns empty array when sha is empty', () => {
    expect(getCommitsSince('', '/some/path')).toEqual([])
    expect(mockExecSync).not.toHaveBeenCalled()
  })

  it('returns empty array when no commits have been made since sha', () => {
    mockExecSync.mockReturnValue(Buffer.from(''))
    expect(getCommitsSince('abc123', '/some/path')).toEqual([])
  })

  it('returns commit subject lines since the given sha', () => {
    mockExecSync.mockReturnValue(Buffer.from('feat: add OAuth2\nfix: token expiry\n'))
    expect(getCommitsSince('abc123', '/some/path')).toEqual(['feat: add OAuth2', 'fix: token expiry'])
  })

  it('returns a single commit correctly', () => {
    mockExecSync.mockReturnValue(Buffer.from('chore: update deps\n'))
    expect(getCommitsSince('abc123', '/some/path')).toEqual(['chore: update deps'])
  })

  it('filters out blank lines from git output', () => {
    mockExecSync.mockReturnValue(Buffer.from('feat: add login\n\nfix: edge case\n'))
    const result = getCommitsSince('abc123', '/some/path')
    expect(result).toEqual(['feat: add login', 'fix: edge case'])
  })

  it('returns empty array when git command fails', () => {
    mockExecSync.mockImplementation(() => {
      throw new Error('not a git repo')
    })
    expect(getCommitsSince('abc123', '/some/path')).toEqual([])
  })

  it('passes cwd to execSync', () => {
    mockExecSync.mockReturnValue(Buffer.from(''))
    getCommitsSince('abc123', '/my/project')
    expect(mockExecSync).toHaveBeenCalledWith(
      expect.stringContaining('git log abc123..HEAD'),
      expect.objectContaining({ cwd: '/my/project' })
    )
  })

  it('uses a timeout to prevent hanging', () => {
    mockExecSync.mockReturnValue(Buffer.from(''))
    getCommitsSince('abc123', '/my/project')
    expect(mockExecSync).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ timeout: 3000 }))
  })
})

describe('getCommitsDuring — how git is asked', () => {
  const sessionWindow = { start: new Date('2026-01-01T10:00:20.400Z'), end: new Date('2026-01-01T10:00:40.100Z') }
  const gitAnswer = (overrides: object = {}) => ({ status: 0, stdout: '', stderr: '', ...overrides })

  it('asks the reflog for the sessionWindow, a second before the start and to the end second, without a shell', () => {
    mockSpawnSync.mockReturnValue(gitAnswer())

    getCommitsDuring(sessionWindow, '/my/project')

    expect(mockSpawnSync).toHaveBeenCalledWith(
      'git',
      ['log', '--format=%s', 'HEAD@{2026-01-01 10:00:19 +0000}..HEAD@{2026-01-01 10:00:41 +0000}'],
      expect.objectContaining({ cwd: '/my/project', timeout: 3000 })
    )
  })

  it('runs git in the C locale, so its warning about a short reflog is in English', () => {
    mockSpawnSync.mockReturnValue(gitAnswer())

    getCommitsDuring(sessionWindow, '/my/project')

    const options = mockSpawnSync.mock.calls[0][2] as { env: Record<string, string> }
    expect(options.env).toMatchObject({ LC_ALL: 'C', LANGUAGE: 'C' })
  })

  it('returns the subjects, without blank lines', () => {
    mockSpawnSync.mockReturnValue(gitAnswer({ stdout: 'feat: two\n\nfeat: one\n' }))

    expect(getCommitsDuring(sessionWindow, '/my/project')).toEqual(['feat: two', 'feat: one'])
  })

  it('returns nothing when git warns the reflog is too short', () => {
    mockSpawnSync.mockReturnValue(
      gitAnswer({ stdout: 'feat: two\n', stderr: "warning: log for 'HEAD' only goes back to Thu, 1 Jan 2026" })
    )

    expect(getCommitsDuring(sessionWindow, '/my/project')).toEqual([])
  })

  it('reads the subjects when git sends nothing on stderr', () => {
    mockSpawnSync.mockReturnValue({ status: 0, stdout: 'feat: one\n', stderr: null })

    expect(getCommitsDuring(sessionWindow, '/my/project')).toEqual(['feat: one'])
  })

  it('returns nothing when git fails, times out or cannot start', () => {
    mockSpawnSync.mockReturnValueOnce(gitAnswer({ status: 128, stdout: 'x\n' }))
    mockSpawnSync.mockReturnValueOnce(gitAnswer({ status: null, error: new Error('ETIMEDOUT') }))

    expect(getCommitsDuring(sessionWindow, '/my/project')).toEqual([])
    expect(getCommitsDuring(sessionWindow, '/my/project')).toEqual([])
  })
})
