import { describe, it, expect, vi, onTestFinished } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { applyMigrations } from '../../src/db/migrate'
import { MIGRATIONS } from '../../src/db/migrations'
import { findDirectoryScope, loadProjectPaths } from '../../src/db/directory-scope'
import { createScopeMatcher } from '../../src/summary/directory-scope'

// Migration 006 normalises stored events using the user's config — keep it off the real one
vi.mock('../../src/config', () => ({ readConfig: vi.fn(() => ({ capture: { aiTools: true } })) }))
vi.mock('../../src/profiles/loader', () => ({ getActiveProfileRules: vi.fn(() => []) }))

const HOME = '/Users/dev'

function database(): DatabaseSync {
  const db = new DatabaseSync(':memory:')
  db.exec('PRAGMA foreign_keys = ON')
  applyMigrations(db, MIGRATIONS)
  return db
}

function addProject(db: DatabaseSync, name: string, ...paths: string[]): number {
  const { id } = db
    .prepare("INSERT INTO project (identity, kind, name) VALUES (?, 'remote', ?) RETURNING id")
    .get(`remote:host/${name}`, name) as { id: number }
  for (const projectPath of paths)
    db.prepare('INSERT INTO project_path (project_id, path) VALUES (?, ?)').run(id, projectPath)
  return id
}

function addEvent(db: DatabaseSync, cwd: string, projectId: number | null = null): void {
  db.prepare(
    `INSERT INTO events (captured_at, command, cwd, exit_code, category, project_id) VALUES ('2026-11-16T10:00:00.000Z', 'ls', ?, 0, 'other', ?)`
  ).run(cwd, projectId)
}

/** Folders on a real disk, so a symlinked path is a real one. */
function folders(): { base: string; repo: string; link: string } {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'workscribe-dir-scope-')))
  onTestFinished(() => fs.rmSync(base, { recursive: true, force: true }))
  const repo = path.join(base, 'code', 'cli')
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true })
  const link = path.join(base, 'linked')
  fs.symlinkSync(path.join(base, 'code'), link)
  return { base, repo, link }
}

describe('loadProjectPaths', () => {
  it('gathers every path of each project, and lists a project once', () => {
    const db = database()
    const cli = addProject(db, 'workscribe/cli', '/code/cli', '/code/cli-fix')
    const site = addProject(db, 'workscribe/site', '/code/site')

    expect(loadProjectPaths(db)).toEqual([
      { id: cli, paths: ['/code/cli', '/code/cli-fix'] },
      { id: site, paths: ['/code/site'] },
    ])
  })

  it('has nothing for a project with no path: one whose folder is gone', () => {
    const db = database()
    addProject(db, 'gone')

    expect(loadProjectPaths(db)).toEqual([])
  })
})

describe('findDirectoryScope', () => {
  it('finds the project a directory is inside, through a symlink', () => {
    const { repo, link } = folders()
    const db = database()
    const cli = addProject(db, 'workscribe/cli', repo)

    const { scope } = findDirectoryScope(db, path.join(link, 'cli', 'src'), { home: HOME })

    expect(scope).toMatchObject({ kind: 'project', projectId: cli })
  })

  it('finds the projects under a directory', () => {
    const { base } = folders()
    const db = database()
    const first = addProject(db, 'a', path.join(base, 'code', 'cli'))
    const second = addProject(db, 'b', path.join(base, 'code', 'site'))

    const { scope } = findDirectoryScope(db, path.join(base, 'code'), { home: HOME })

    expect(scope).toMatchObject({ kind: 'directory', projectIds: [first, second] })
  })

  it('finds a folder with no project by the events stored under it, on any day', () => {
    const { base } = folders()
    const db = database()
    addEvent(db, path.join(base, 'scratch', 'deep'))

    expect(findDirectoryScope(db, path.join(base, 'scratch'), { home: HOME }).scope).toMatchObject({
      kind: 'directory',
      projectIds: [],
    })
  })

  it('is the whole day for `~` and for a folder nothing is stored for', () => {
    const { base } = folders()
    const db = database()
    addEvent(db, path.join(base, 'scratch'))

    expect(findDirectoryScope(db, os.homedir(), { home: os.homedir() }).scope).toEqual({ kind: 'all', reason: 'home' })
    expect(findDirectoryScope(db, path.join(base, 'elsewhere'), { home: HOME }).scope).toEqual({
      kind: 'all',
      reason: 'unknown',
    })
  })

  it('hands back the projects, ready for a matcher that holds the events with no project inside a repo', () => {
    const { repo } = folders()
    const db = database()
    const cli = addProject(db, 'workscribe/cli', repo)

    const { scope, projects } = findDirectoryScope(db, repo, { home: HOME })
    const matcher = createScopeMatcher(scope, projects)

    expect(matcher.isInScope({ project_id: null, cwd: path.join(repo, 'src') })).toBe(true)
    expect(matcher.isInScope({ project_id: cli, cwd: '/anywhere' })).toBe(true)
    expect(matcher.isInScope({ project_id: cli + 1, cwd: path.join(repo, 'src') })).toBe(false)
  })
})
