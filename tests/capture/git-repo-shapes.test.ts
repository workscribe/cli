import { describe, it, expect, afterAll, beforeEach, vi } from 'vitest'
import { execFileSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { getRepoContext, probeDirectory } from '../../src/capture/git'
import { pathKey } from '../../src/utils/path-key'
import { createTestConfig } from '../helpers/config'
import { isolatedGitEnv } from '../helpers/git-env'
import { itPosixOnly } from '../helpers/posix-only'

// Real git in temp repos of every shape the capture meets. Each answer is compared with what git itself says, so a
// repo that git reads one way and Workscribe another shows here.
const createdFolders: string[] = []
const config = createTestConfig()

// Git exports its own variables to a hook (`GIT_INDEX_FILE=.git/index` during pre-commit), and the repos below would
// read them as theirs. The code under test and the helper both start git from this process, so none may be inherited.
beforeEach(() => {
  for (const name of Object.keys(process.env)) {
    if (name.startsWith('GIT_')) vi.stubEnv(name, undefined)
  }
})

afterAll(() => {
  for (const folder of createdFolders) fs.rmSync(folder, { recursive: true, force: true })
})

function git(folder: string, ...args: string[]): string {
  return execFileSync('git', ['-C', folder, '-c', 'protocol.file.allow=always', ...args], {
    encoding: 'utf-8',
    env: {
      ...process.env,
      ...isolatedGitEnv(),
      GIT_AUTHOR_NAME: 'Test',
      GIT_AUTHOR_EMAIL: 'test@example.com',
      GIT_COMMITTER_NAME: 'Test',
      GIT_COMMITTER_EMAIL: 'test@example.com',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim()
}

/** Git writes a folder its own way (`C:/Users/…` on Windows), so folders are compared as the product compares paths. */
function expectSameFolder(actual: string | null | undefined, expected: string): void {
  expect(pathKey(actual ?? '')).toBe(pathKey(expected))
}

/** The repo root a probe found, or null when it found none. */
function probedRoot(folder: string): string | null {
  const probe = probeDirectory(folder)
  return probe.outcome === 'repo' ? probe.root : null
}

/** A new temp folder, resolved: on macOS the temp folder is behind a symlink and git reports it resolved. */
function makeFolder(name: string): string {
  const parent = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'workscribe-shapes-')))
  createdFolders.push(parent)
  const folder = path.join(parent, name)
  fs.mkdirSync(folder)
  return folder
}

function makeRepo(name: string, options: { commit?: boolean; branch?: string; initArgs?: string[] } = {}): string {
  const { commit = true, branch = 'main', initArgs = [] } = options
  const folder = makeFolder(name)
  git(folder, 'init', '-q', '-b', branch, ...initArgs)
  if (commit) git(folder, 'commit', '-q', '--allow-empty', '-m', 'init')
  return folder
}

function branchOf(folder: string): string | null {
  return git(folder, 'branch', '--show-current') || null
}

describe('getRepoContext — every repo shape agrees with git', () => {
  it('reads a normal repo, and a subfolder of it', () => {
    const repo = makeRepo('api')
    fs.mkdirSync(path.join(repo, 'src', 'deep'), { recursive: true })

    for (const folder of [repo, path.join(repo, 'src', 'deep')]) {
      const context = getRepoContext(folder, config)
      expectSameFolder(context.root, repo)
      expect(context.branch).toBe(branchOf(folder))
      expect(context.branch).toBe('main')
    }
  })

  it('reads a repo with no commits yet, on its branch', () => {
    const repo = makeRepo('fresh', { commit: false, branch: 'trunk' })

    const context = getRepoContext(repo, config)

    expectSameFolder(context.root, repo)
    expect(context.branch).toBe('trunk')
    expectSameFolder(probedRoot(repo), repo)
  })

  it('reads a detached HEAD as no branch', () => {
    const repo = makeRepo('detached')
    git(repo, 'checkout', '-q', '--detach')

    expect(branchOf(repo)).toBeNull()
    expect(getRepoContext(repo, config).branch).toBeNull()
  })

  it('reads a branch name with slashes', () => {
    const repo = makeRepo('slashes')
    git(repo, 'checkout', '-q', '-b', 'feat/WOR-225-git-calls')

    expect(getRepoContext(repo, config).branch).toBe('feat/WOR-225-git-calls')
  })

  it('reads a linked worktree on its own branch, sharing the main repo project', () => {
    const main = makeRepo('main-repo')
    const worktree = path.join(path.dirname(main), 'linked')
    git(main, 'worktree', 'add', '-q', worktree, '-b', 'wt-branch')

    const mainContext = getRepoContext(main, config)
    const worktreeContext = getRepoContext(worktree, config)

    expectSameFolder(worktreeContext.root, worktree)
    expect(worktreeContext.branch).toBe('wt-branch')
    expect(mainContext.branch).toBe('main')
    // No remote: both are the one shared git folder
    expect(worktreeContext.project).toEqual(mainContext.project)
    expect(mainContext.project?.kind).toBe('local')
    expectSameFolder(mainContext.project?.identity.replace(/^local:/, ''), path.join(main, '.git'))
    expectSameFolder(probedRoot(worktree), worktree)
    const worktreeProbe = probeDirectory(worktree)
    expectSameFolder(worktreeProbe.outcome === 'repo' ? worktreeProbe.commonDir : null, path.join(main, '.git'))
  })

  it('reads a submodule as its own repo', () => {
    const library = makeRepo('library')
    const parent = makeRepo('parent')
    git(parent, 'submodule', 'add', '-q', library, 'vendor/library')
    const submodule = path.join(parent, 'vendor', 'library')

    const context = getRepoContext(submodule, config)

    expectSameFolder(context.root, submodule)
    expect(context.branch).toBe(branchOf(submodule))
  })

  it('names the project from the remote, however the folder is reached', () => {
    const repo = makeRepo('with-remote')
    git(repo, 'remote', 'add', 'origin', 'git@github.com:acme/api.git')
    fs.mkdirSync(path.join(repo, 'src'))

    for (const folder of [repo, path.join(repo, 'src')]) {
      expect(getRepoContext(folder, config)).toMatchObject({
        repoName: 'api',
        project: { identity: 'remote:github.com/acme/api', kind: 'remote' },
      })
    }
  })

  function expectsRepoNamed(folderName: string): void {
    const repo = makeRepo(folderName)
    fs.mkdirSync(path.join(repo, 'src'))

    for (const folder of [repo, path.join(repo, 'src')]) {
      const context = getRepoContext(folder, config)
      expectSameFolder(context.root, repo)
      expect(context.branch).toBe('main')
      expectSameFolder(probedRoot(folder), repo)
    }
  }

  it('reads a repo whose folder name has a space', () => {
    expectsRepoNamed('my repo')
  })

  itPosixOnly(
    'WOR-253: Windows folder names cannot hold a newline',
    'reads a repo whose folder name has a newline',
    () => {
      expectsRepoNamed('line\nbreak')
    }
  )

  it('is not a repo for a bare repo, or a folder outside any repo', () => {
    const bare = makeFolder('bare.git')
    git(bare, 'init', '-q', '--bare')
    const outside = makeFolder('outside')

    for (const folder of [bare, outside]) {
      expect(getRepoContext(folder, config)).toEqual({
        repoName: null,
        branch: null,
        root: null,
        remote: null,
        project: null,
      })
      expect(probeDirectory(folder)).toEqual({ outcome: 'not-a-repo' })
    }
  })
})

describe('getRepoContext — a repo that keeps its refs in reftable', () => {
  function makeReftableRepo(): string | null {
    try {
      return makeRepo('reftable', { initArgs: ['--ref-format=reftable'], branch: 'tables' })
    } catch {
      return null // This git doesn't know reftable
    }
  }

  it('asks git for the branch, because HEAD holds only a placeholder', ({ skip }) => {
    const repo = makeReftableRepo()
    if (repo === null) return skip()
    expect(fs.readFileSync(path.join(repo, '.git', 'HEAD'), 'utf-8')).toContain('.invalid')

    expect(getRepoContext(repo, config).branch).toBe('tables')
  })
})
