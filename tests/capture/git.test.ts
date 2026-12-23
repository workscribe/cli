import { describe, it, expect, vi, beforeEach } from 'vitest'

// Mock child_process and fs before importing the module
vi.mock('child_process', () => ({ execFileSync: vi.fn() }))
vi.mock('fs', () => ({ default: { readFileSync: vi.fn(), existsSync: vi.fn(), realpathSync: vi.fn() } }))

import { execFileSync } from 'child_process'
import fs from 'fs'
import path from 'path'
import { getRepoContext, probeDirectory } from '../../src/capture/git'
import { createTestConfig } from '../helpers/config'
import { hostPath } from '../helpers/host-path'

const mockExecFileSync = execFileSync as ReturnType<typeof vi.fn>
const mockReadFileSync = fs.readFileSync as ReturnType<typeof vi.fn>
const mockExistsSync = fs.existsSync as ReturnType<typeof vi.fn>
const mockRealpathSync = fs.realpathSync as ReturnType<typeof vi.fn>

const REPO_FACTS = 'rev-parse --show-toplevel --git-common-dir --git-dir'

interface FakeRepo {
  root: string
  /** What `--git-common-dir` prints: relative to the folder asked about, from a subfolder */
  commonDir?: string
  gitDir?: string
  branch?: string
  /** The HEAD file's content; null when it can't be read */
  head?: string | null
  remote?: string | null
}

/** Answers git the way a repo would, by its arguments, and serves the repo's HEAD file; package.json is missing. */
function fakeRepo(repo: FakeRepo) {
  const gitDir = repo.gitDir ?? path.join(repo.root, '.git')
  const branch = repo.branch ?? 'main'
  mockExecFileSync.mockImplementation((_file: string, args: string[]) => {
    const command = args.join(' ')
    if (command === REPO_FACTS) return `${repo.root}\n${repo.commonDir ?? '.git'}\n${gitDir}\n`
    if (command === 'branch --show-current') return `${branch}\n`
    if (command === 'remote get-url origin') {
      if (repo.remote) return `${repo.remote}\n`
      throw new Error('no remote')
    }
    throw new Error(`unexpected: ${command}`)
  })
  mockReadFileSync.mockImplementation((file: string) => {
    if (path.resolve(file) !== path.resolve(gitDir, 'HEAD')) throw new Error('no package.json')
    if (repo.head === null) throw new Error('unreadable')
    return repo.head ?? `ref: refs/heads/${branch}\n`
  })
}

function gitCalls(): string[] {
  return mockExecFileSync.mock.calls.map(([, args]: [string, string[]]) => args.join(' '))
}

beforeEach(() => {
  mockReadFileSync.mockImplementation(() => {
    throw new Error('no package.json')
  })
  mockRealpathSync.mockImplementation((target: string) => target)
})

describe('getRepoContext — the projects override', () => {
  it('the projects override always wins over remote and package.json', () => {
    fakeRepo({ root: '/root', remote: 'https://github.com/org/remote-name.git' })
    const { repoName } = getRepoContext('/root', createTestConfig({ projects: { '/root': 'my-override' } }))
    expect(repoName).toBe('my-override')
  })
})

describe('getRepoContext — remote URL', () => {
  it('extracts repo name from HTTPS URL with .git suffix', () => {
    fakeRepo({ root: '/home/user/chronicle', remote: 'https://github.com/org/workscribe.git' })
    const { repoName } = getRepoContext('/home/user/chronicle', createTestConfig())
    expect(repoName).toBe('workscribe')
  })

  it('extracts repo name from HTTPS URL without .git suffix', () => {
    fakeRepo({ root: '/home/user/chronicle', remote: 'https://gitlab.com/org/workscribe' })
    const { repoName } = getRepoContext('/home/user/chronicle', createTestConfig())
    expect(repoName).toBe('workscribe')
  })

  it('extracts repo name from SSH remote URL', () => {
    fakeRepo({ root: '/home/user/chronicle', remote: 'git@github.com:org/workscribe.git' })
    const { repoName } = getRepoContext('/home/user/chronicle', createTestConfig())
    expect(repoName).toBe('workscribe')
  })
})

describe('getRepoContext — qualifyRepoName', () => {
  it('returns bare repo name by default (qualifyRepoName off)', () => {
    fakeRepo({ root: '/home/user/vscode', remote: 'https://github.com/workscribe/vscode.git' })
    const { repoName } = getRepoContext('/home/user/vscode', createTestConfig())
    expect(repoName).toBe('vscode')
  })

  it('returns owner/repo when qualifyRepoName is true (HTTPS remote)', () => {
    fakeRepo({ root: '/home/user/vscode', remote: 'https://github.com/workscribe/vscode.git' })
    const { repoName } = getRepoContext('/home/user/vscode', createTestConfig({ git: { qualifyRepoName: true } }))
    expect(repoName).toBe('workscribe/vscode')
  })

  it('returns owner/repo when qualifyRepoName is true (SSH remote)', () => {
    fakeRepo({ root: '/home/user/vscode', remote: 'git@github.com:workscribe/vscode.git' })
    const { repoName } = getRepoContext('/home/user/vscode', createTestConfig({ git: { qualifyRepoName: true } }))
    expect(repoName).toBe('workscribe/vscode')
  })

  it('the projects override still wins over qualifyRepoName', () => {
    fakeRepo({ root: '/home/user/vscode', remote: 'https://github.com/workscribe/vscode.git' })
    const { repoName } = getRepoContext(
      '/home/user/vscode',
      createTestConfig({ git: { qualifyRepoName: true }, projects: { '/home/user/vscode': 'my-override' } })
    )
    expect(repoName).toBe('my-override')
  })
})

describe('getRepoContext — package.json fallback', () => {
  it('uses package.json name when remote fails', () => {
    fakeRepo({ root: '/home/user/chronicle' })
    mockReadFileSync.mockReturnValue(JSON.stringify({ name: 'workscribe' }))
    const { repoName } = getRepoContext('/home/user/chronicle', createTestConfig())
    expect(repoName).toBe('workscribe')
  })

  it('strips @scope/ prefix from scoped package name', () => {
    fakeRepo({ root: '/home/user/chronicle' })
    mockReadFileSync.mockReturnValue(JSON.stringify({ name: '@workscribe/cli' }))
    const { repoName } = getRepoContext('/home/user/chronicle', createTestConfig())
    expect(repoName).toBe('cli')
  })

  it('falls back to folder name when package.json has no name field', () => {
    fakeRepo({ root: '/home/user/chronicle' })
    mockReadFileSync.mockReturnValue(JSON.stringify({}))
    const { repoName } = getRepoContext('/home/user/chronicle', createTestConfig())
    expect(repoName).toBe('chronicle')
  })
})

describe('getRepoContext — folder name fallback', () => {
  it('uses folder name when remote and package.json both fail', () => {
    fakeRepo({ root: '/home/user/chronicle' })
    // readFileSync already throws by default from beforeEach
    const { repoName } = getRepoContext('/home/user/chronicle', createTestConfig())
    expect(repoName).toBe('chronicle')
  })
})

describe('getRepoContext — one name for every caller (WOR-118)', () => {
  const ROOT = '/home/user/vscode'

  function setupRemote(url: string | null) {
    fakeRepo({ root: ROOT, remote: url })
  }

  it('applies git.qualifyRepoName, and reports the root and the remote it named the repo from', () => {
    setupRemote('git@github.com:workscribe/vscode.git')
    const config = createTestConfig({ git: { qualifyRepoName: true } })

    expect(getRepoContext(ROOT, config)).toEqual({
      repoName: 'workscribe/vscode',
      branch: 'main',
      root: ROOT,
      remote: { owner: 'workscribe', repo: 'vscode' },
      project: { identity: 'remote:github.com/workscribe/vscode', kind: 'remote' },
    })
  })

  it('uses the bare name when git.qualifyRepoName is off', () => {
    setupRemote('git@github.com:workscribe/vscode.git')
    expect(getRepoContext(ROOT, createTestConfig()).repoName).toBe('vscode')
  })

  it('applies the projects override for the folder, with no remote to match against', () => {
    setupRemote('git@github.com:workscribe/vscode.git')
    const config = createTestConfig({ git: { qualifyRepoName: true }, projects: { [ROOT]: 'my-name' } })

    expect(getRepoContext(ROOT, config)).toMatchObject({ repoName: 'my-name', root: ROOT, remote: null })
  })

  it('keeps an empty-string override as the name, as before', () => {
    setupRemote('git@github.com:workscribe/vscode.git')
    expect(getRepoContext(ROOT, createTestConfig({ projects: { [ROOT]: '' } })).repoName).toBe('')
  })

  it('has no remote when the name came from the folder', () => {
    setupRemote(null)
    expect(getRepoContext(ROOT, createTestConfig())).toMatchObject({ repoName: 'vscode', remote: null })
  })

  it('is all null outside a git repository', () => {
    mockExecFileSync.mockImplementation(() => {
      throw new Error('not a git repository')
    })
    expect(getRepoContext('/tmp', createTestConfig())).toEqual({
      repoName: null,
      branch: null,
      root: null,
      remote: null,
      project: null,
    })
  })
})

describe('getRepoContext — the project identity', () => {
  const ROOT = '/home/user/api'

  function setupRepo(options: { remote: string | null; commonDir?: string }) {
    fakeRepo({ root: ROOT, remote: options.remote, commonDir: options.commonDir })
  }

  it('is the same for both name forms, so qualifyRepoName never changes it', () => {
    setupRepo({ remote: 'git@github.com:acme/api.git' })

    const bare = getRepoContext(ROOT, createTestConfig())
    const qualified = getRepoContext(ROOT, createTestConfig({ git: { qualifyRepoName: true } }))

    expect(bare.repoName).not.toBe(qualified.repoName)
    expect(bare.project).toEqual(qualified.project)
  })

  it('still comes from the remote when a projects override names the repo', () => {
    setupRepo({ remote: 'https://github.com/acme/api.git' })

    const context = getRepoContext(ROOT, createTestConfig({ projects: { [ROOT]: 'my-name' } }))

    expect(context).toMatchObject({
      repoName: 'my-name',
      remote: null,
      project: { identity: 'remote:github.com/acme/api', kind: 'remote' },
    })
  })

  it('is the resolved git folder when there is no remote, so every worktree shares it', () => {
    setupRepo({ remote: null, commonDir: '../main/.git' })
    mockRealpathSync.mockImplementation((target: string) => target)

    expect(getRepoContext(ROOT, createTestConfig()).project).toEqual({
      identity: `local:${hostPath('/home/user/main/.git')}`,
      kind: 'local',
    })
  })
})

describe('probeDirectory', () => {
  it('reports a folder that is gone without asking git', () => {
    mockExistsSync.mockReturnValue(false)

    expect(probeDirectory('/gone')).toEqual({ outcome: 'missing' })
    expect(mockExecFileSync).not.toHaveBeenCalled()
  })

  it('reports a folder outside any repo', () => {
    mockExistsSync.mockReturnValue(true)
    mockExecFileSync.mockImplementation(() => {
      throw new Error('not a git repository')
    })

    expect(probeDirectory('/tmp')).toEqual({ outcome: 'not-a-repo' })
  })

  it("reports a repo's root, git folder and remote", () => {
    mockExistsSync.mockReturnValue(true)
    fakeRepo({ root: '/repo', commonDir: '../.git', remote: 'git@github.com:acme/api.git' })

    expect(probeDirectory('/repo/src')).toEqual({
      outcome: 'repo',
      root: '/repo',
      commonDir: hostPath('/repo/.git'),
      remoteUrl: 'git@github.com:acme/api.git',
    })
  })

  it('never returns a credential from the remote', () => {
    mockExistsSync.mockReturnValue(true)
    fakeRepo({ root: '/repo', remote: 'https://me:ghp_secret@github.com/acme/api.git' })

    expect(probeDirectory('/repo')).toMatchObject({ remoteUrl: 'https://github.com/acme/api.git' })
  })
})

describe('getRepoContext — how many times git is asked (WOR-225)', () => {
  const ROOT = '/home/user/api'
  const DETACHED_HEAD = '8cb853d1f0e3c6b9a7d2e4f5a6b7c8d9e0f1a2b3\n'

  it('asks git twice for a repo with an origin: the facts, and the remote', () => {
    fakeRepo({ root: ROOT, remote: 'git@github.com:acme/api.git' })

    getRepoContext(ROOT, createTestConfig())

    expect(gitCalls()).toEqual([REPO_FACTS, 'remote get-url origin'])
  })

  it('asks git twice for a repo with no origin too, and still finds its identity', () => {
    fakeRepo({ root: ROOT, remote: null, commonDir: '../main/.git' })

    const { project } = getRepoContext(ROOT, createTestConfig())

    expect(gitCalls()).toEqual([REPO_FACTS, 'remote get-url origin'])
    expect(project).toEqual({ identity: `local:${hostPath('/home/user/main/.git')}`, kind: 'local' })
  })

  it('starts git itself, never through a shell', () => {
    fakeRepo({ root: ROOT, remote: 'git@github.com:acme/api.git' })

    getRepoContext(ROOT, createTestConfig())

    for (const [file, args] of mockExecFileSync.mock.calls) {
      expect(file).toBe('git')
      expect(Array.isArray(args)).toBe(true)
    }
  })

  it('reads the branch from the HEAD file of the git folder git named, such as a linked worktree', () => {
    fakeRepo({
      root: '/home/user/wt',
      gitDir: '/home/user/main/.git/worktrees/wt',
      commonDir: '/home/user/main/.git',
      head: 'ref: refs/heads/feat/WOR-225-x\n',
      branch: 'not what git would say',
    })

    expect(getRepoContext('/home/user/wt', createTestConfig()).branch).toBe('feat/WOR-225-x')
    expect(gitCalls()).not.toContain('branch --show-current')
  })

  it('reads a detached HEAD as no branch, without asking git', () => {
    fakeRepo({ root: ROOT, head: DETACHED_HEAD })

    expect(getRepoContext(ROOT, createTestConfig()).branch).toBeNull()
    expect(gitCalls()).not.toContain('branch --show-current')
  })

  it('asks git for the branch when the HEAD file cannot be read', () => {
    fakeRepo({ root: ROOT, head: null, branch: 'main' })

    expect(getRepoContext(ROOT, createTestConfig()).branch).toBe('main')
    expect(gitCalls()).toContain('branch --show-current')
  })

  it("asks git for the branch when HEAD holds a reftable repo's placeholder", () => {
    fakeRepo({ root: ROOT, head: 'ref: refs/heads/.invalid\n', branch: 'feat/real' })

    expect(getRepoContext(ROOT, createTestConfig()).branch).toBe('feat/real')
  })

  it('asks for the facts one by one when a path has a newline, so the lines can be told apart', () => {
    const odd = '/home/user/odd\nname'
    mockExecFileSync.mockImplementation((_file: string, args: string[]) => {
      const command = args.join(' ')
      if (command === REPO_FACTS) return `${odd}\n../.git\n${odd}/.git\n`
      if (command === 'rev-parse --show-toplevel') return `${odd}\n`
      if (command === 'rev-parse --git-common-dir') return '../.git\n'
      if (command === 'rev-parse --git-dir') return `${odd}/.git\n`
      if (command === 'branch --show-current') return 'main\n'
      throw new Error('no remote')
    })

    const context = getRepoContext(`${odd}/src`, createTestConfig())

    expect(context.root).toBe(odd)
    expect(context.branch).toBe('main')
  })

  it('does not ask one by one outside a repo', () => {
    mockExecFileSync.mockImplementation(() => {
      throw new Error('not a git repository')
    })

    getRepoContext('/tmp', createTestConfig())

    expect(mockExecFileSync).toHaveBeenCalledTimes(1)
  })

  it('is not a repo when the facts, asked one by one, are not all there', () => {
    mockExecFileSync.mockImplementation((_file: string, args: string[]) => {
      if (args.join(' ') === REPO_FACTS) return '/home/user/api\n'
      throw new Error('fatal: this operation must be run in a work tree')
    })

    expect(getRepoContext(ROOT, createTestConfig()).root).toBeNull()
  })
})
