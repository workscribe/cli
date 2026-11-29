import { afterAll, beforeAll, describe, it, expect } from 'vitest'
import { execFileSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { findCommitsInWindow } from '../../src/summary/git-commits'

// Real git in a real temporary repository: which commits git hands the story with a hash. The day path asks for every
// local branch, so a commit made on another branch has one; HEAD alone would not see it.
const AUTHOR_EMAIL = 'test@example.com'
const WINDOW_MS = 60 * 60_000
let repository = ''
const hashes: Record<string, string> = {}

/** The environment of a git call that sees only the test repository: nothing from the developer's own git setup. */
function isolatedEnvironment(): NodeJS.ProcessEnv {
  const inherited = { ...process.env }
  for (const name of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']) delete inherited[name]
  return {
    ...inherited,
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_SYSTEM: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 'test',
    GIT_AUTHOR_EMAIL: AUTHOR_EMAIL,
    GIT_COMMITTER_NAME: 'test',
    GIT_COMMITTER_EMAIL: AUTHOR_EMAIL,
  }
}

function git(...gitArguments: string[]): string {
  return execFileSync('git', gitArguments, { cwd: repository, encoding: 'utf8', env: isolatedEnvironment() }).trim()
}

function commitOn(name: string, message: string): void {
  git('-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', message)
  hashes[name] = git('log', '-1', '--format=%h')
}

const lookup = (allBranches: boolean) => {
  const now = Date.now()
  return findCommitsInWindow({
    repoRoot: repository,
    since: new Date(now - WINDOW_MS).toISOString(),
    until: new Date(now + WINDOW_MS).toISOString(),
    author: AUTHOR_EMAIL,
    allBranches,
  })
}

beforeAll(() => {
  repository = fs.mkdtempSync(path.join(os.tmpdir(), 'workscribe-hashes-'))
  git('init', '-q', '-b', 'main')
  commitOn('main', 'feat: on main')
  git('switch', '-q', '-c', 'side')
  commitOn('side', 'fix: on side')
  git('switch', '-q', 'main')
})

afterAll(() => fs.rmSync(repository, { recursive: true, force: true }))

describe('the hash of a commit the day lookup returns', () => {
  it("is git's short hash, for a commit made on another local branch too", () => {
    const commits = lookup(true) ?? []

    // Commits made in the same second may come in either order
    expect(
      commits.map(({ subject, hash }) => [subject, hash]).sort(([first], [second]) => first.localeCompare(second))
    ).toEqual([
      ['feat: on main', hashes.main],
      ['fix: on side', hashes.side],
    ])
  })

  it('would be missing for the other branch if only HEAD were read', () => {
    expect((lookup(false) ?? []).map(({ subject }) => subject)).toEqual(['feat: on main'])
  })
})
