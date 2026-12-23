import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { execFileSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { getCommitsDuring } from '../../src/capture/git-snapshot'
import { isolatedGitEnv } from '../helpers/git-env'

// Real git in a temp repo. A reflog entry takes its time from GIT_COMMITTER_DATE, so each commit is dated and the
// timeline the lookup reads is the same on every machine.
const DAY = '2026-01-01'

function at(time: string): Date {
  return new Date(`${DAY}T${time}Z`)
}

function runGit(repo: string, args: string[], time?: string): string {
  const date = time ? `${DAY} ${time} +0000` : undefined
  return execFileSync('git', ['-C', repo, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], {
    encoding: 'utf-8',
    env: {
      ...process.env,
      ...isolatedGitEnv(),
      ...(date ? { GIT_COMMITTER_DATE: date, GIT_AUTHOR_DATE: date } : {}),
    },
  }).trim()
}

const createdFolders: string[] = []

function makeFolder(prefix: string): string {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  createdFolders.push(folder)
  return folder
}

afterAll(() => {
  for (const folder of createdFolders) fs.rmSync(folder, { recursive: true, force: true })
})

function makeRepo(configure: string[][] = []): string {
  const repo = makeFolder('workscribe-reflog-')
  runGit(repo, ['init', '-q', '-b', 'main'])
  for (const args of configure) runGit(repo, args)
  return repo
}

function commit(repo: string, subject: string, time: string): void {
  runGit(repo, ['commit', '-q', '--allow-empty', '-m', subject], time)
}

describe('getCommitsDuring', () => {
  let repo: string
  beforeAll(() => {
    repo = makeRepo()
    commit(repo, 'init', '10:00:00')
    commit(repo, 'older', '10:00:10')
    commit(repo, 'two seconds before', '10:00:18')
    commit(repo, 'at the start', '10:00:20')
    commit(repo, 'during', '10:00:30')
    commit(repo, 'after', '10:00:50')
  })

  it('lists the commits made inside the window, and none before the start or after the end', () => {
    expect(getCommitsDuring({ start: at('10:00:25'), end: at('10:00:40') }, repo)).toEqual(['during'])
  })

  it('lists them newest first, as git log does', () => {
    expect(getCommitsDuring({ start: at('10:00:25'), end: at('10:00:55') }, repo)).toEqual(['after', 'during'])
  })

  it('lists a commit made in the same second the session started', () => {
    const start = new Date(at('10:00:20').getTime() + 400)

    expect(getCommitsDuring({ start, end: at('10:00:40') }, repo)).toEqual(['during', 'at the start'])
  })

  it('leaves out a commit made two seconds before the start', () => {
    const commits = getCommitsDuring({ start: at('10:00:20'), end: at('10:00:40') }, repo)

    expect(commits).not.toContain('two seconds before')
  })

  it('lists nothing for a window that starts before the reflog does, rather than every commit', () => {
    expect(getCommitsDuring({ start: at('09:00:00'), end: at('10:00:40') }, repo)).toEqual([])
  })

  it('lists nothing for that window in a non-English locale, where git would translate its warning', () => {
    vi.stubEnv('LC_ALL', 'de_DE.UTF-8')
    vi.stubEnv('LANG', 'de_DE.UTF-8')
    vi.stubEnv('LANGUAGE', 'de')

    expect(getCommitsDuring({ start: at('09:00:00'), end: at('10:00:40') }, repo)).toEqual([])
  })

  it('lists nothing for a folder that is not a repo', () => {
    const folder = makeFolder('workscribe-not-a-repo-')

    expect(getCommitsDuring({ start: at('10:00:00'), end: at('10:00:40') }, folder)).toEqual([])
  })
})

describe('getCommitsDuring — other histories', () => {
  it('lists nothing in a repo that keeps no reflog', () => {
    const repo = makeRepo([['config', 'core.logAllRefUpdates', 'false']])
    commit(repo, 'init', '10:00:00')
    commit(repo, 'during', '10:00:30')

    expect(getCommitsDuring({ start: at('10:00:10'), end: at('10:00:40') }, repo)).toEqual([])
  })

  it('lists the commits made on a branch created inside the window', () => {
    const repo = makeRepo()
    commit(repo, 'init', '10:00:00')
    runGit(repo, ['checkout', '-q', '-b', 'feature'], '10:00:05')
    commit(repo, 'first on the branch', '10:00:20')
    commit(repo, 'second on the branch', '10:00:30')

    const commits = getCommitsDuring({ start: at('10:00:10'), end: at('10:00:40') }, repo)

    expect(commits).toEqual(['second on the branch', 'first on the branch'])
  })
})
