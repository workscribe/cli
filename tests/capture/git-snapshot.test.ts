import { describe, it, expect, vi } from 'vitest'

vi.mock('child_process', () => ({ execFileSync: vi.fn(), spawnSync: vi.fn() }))

import { execFileSync, spawnSync } from 'child_process'
import { getCommitsDuring, getCommitsSince, latestCommitSubject } from '../../src/capture/git-snapshot'

const mockExecFileSync = execFileSync as ReturnType<typeof vi.fn>
const mockSpawnSync = spawnSync as ReturnType<typeof vi.fn>

describe('getCommitsSince', () => {
  it('returns empty array when sha is empty', () => {
    expect(getCommitsSince('', '/some/path')).toEqual([])
    expect(mockExecFileSync).not.toHaveBeenCalled()
  })

  it('returns empty array when no commits have been made since sha', () => {
    mockExecFileSync.mockReturnValue('')
    expect(getCommitsSince('abc123', '/some/path')).toEqual([])
  })

  it('returns commit subject lines since the given sha', () => {
    mockExecFileSync.mockReturnValue('feat: add OAuth2\nfix: token expiry\n')
    expect(getCommitsSince('abc123', '/some/path')).toEqual(['feat: add OAuth2', 'fix: token expiry'])
  })

  it('returns a single commit correctly', () => {
    mockExecFileSync.mockReturnValue('chore: update deps\n')
    expect(getCommitsSince('abc123', '/some/path')).toEqual(['chore: update deps'])
  })

  it('filters out blank lines from git output', () => {
    mockExecFileSync.mockReturnValue('feat: add login\n\nfix: edge case\n')
    const result = getCommitsSince('abc123', '/some/path')
    expect(result).toEqual(['feat: add login', 'fix: edge case'])
  })

  it('returns empty array when git command fails', () => {
    mockExecFileSync.mockImplementation(() => {
      throw new Error('not a git repo')
    })
    expect(getCommitsSince('abc123', '/some/path')).toEqual([])
  })

  it('starts git itself with the range as one argument, in the given folder', () => {
    mockExecFileSync.mockReturnValue('')
    getCommitsSince('abc123', '/my/project')
    expect(mockExecFileSync).toHaveBeenCalledWith(
      'git',
      ['log', 'abc123..HEAD', '--format=%s'],
      expect.objectContaining({ cwd: '/my/project' })
    )
  })

  it('accepts a full SHA-1 and SHA-256 object name', () => {
    mockExecFileSync.mockReturnValue('')
    getCommitsSince('8cb853d1f0e3c6b9a7d2e4f5a6b7c8d9e0f1a2b3', '/my/project')
    getCommitsSince('8cb853d1f0e3c6b9a7d2e4f5a6b7c8d9e0f1a2b30123456789abcdef01234567', '/my/project')
    expect(mockExecFileSync).toHaveBeenCalledTimes(2)
  })

  it.each(['--output=/tmp/x', 'abc; rm -rf /', 'main', 'HEAD~1', 'abc 123', 'xyz123'])(
    'runs nothing for %s, which is not an object name',
    (sha) => {
      expect(getCommitsSince(sha, '/my/project')).toEqual([])
      expect(mockExecFileSync).not.toHaveBeenCalled()
    }
  )

  it('uses a timeout to prevent hanging', () => {
    mockExecFileSync.mockReturnValue('')
    getCommitsSince('abc123', '/my/project')
    expect(mockExecFileSync).toHaveBeenCalledWith('git', expect.any(Array), expect.objectContaining({ timeout: 3000 }))
  })
})

describe('latestCommitSubject', () => {
  it("returns the subject of HEAD's commit, asking git directly", () => {
    mockExecFileSync.mockReturnValue('fix: bug\n')

    expect(latestCommitSubject('/my/project')).toBe('fix: bug')
    expect(mockExecFileSync).toHaveBeenCalledWith(
      'git',
      ['log', '-1', '--format=%s'],
      expect.objectContaining({ cwd: '/my/project', timeout: 3000 })
    )
  })

  it('returns null when git has nothing to say or fails', () => {
    mockExecFileSync.mockReturnValueOnce('')
    mockExecFileSync.mockImplementationOnce(() => {
      throw new Error('not a git repo')
    })

    expect(latestCommitSubject('/my/project')).toBeNull()
    expect(latestCommitSubject('/my/project')).toBeNull()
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

describe('git output with Windows line endings from the reflog', () => {
  it('has no carriage return left on a commit made during a session', () => {
    mockSpawnSync.mockReturnValue({ status: 0, stderr: '', stdout: 'during\r\nearlier\r\n' })

    expect(
      getCommitsDuring({ start: new Date('2026-10-25T09:00:00Z'), end: new Date('2026-10-25T10:00:00Z') }, '/p')
    ).toEqual(['during', 'earlier'])
  })
})

describe('git output with Windows line endings', () => {
  it('has no carriage return left on a commit subject', () => {
    mockExecFileSync.mockReturnValue('feat: add OAuth2\r\nfix: token expiry\r\n')

    expect(getCommitsSince('abc123', '/some/path')).toEqual(['feat: add OAuth2', 'fix: token expiry'])
  })
})
