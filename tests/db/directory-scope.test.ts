import { describe, it, expect, vi, onTestFinished } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { findDirectoryScope, findProjectsByName, loadProjectPaths } from '../../src/db/directory-scope'
import { createScopeMatcher } from '../../src/summary/directory-scope'
import { addProject, projectsDatabase as database } from '../helpers/projects-db'

// Migration 006 normalises stored events using the user's config — keep it off the real one
vi.mock('../../src/config', () => ({ readConfig: vi.fn(() => ({ capture: { aiTools: true } })) }))
vi.mock('../../src/profiles/loader', () => ({ getActiveProfileRules: vi.fn(() => []) }))

const HOME = '/Users/dev'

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

describe('findProjectsByName', () => {
  function named(): { db: DatabaseSync; cli: number; site: number } {
    const db = database()
    const cli = addProject(
      db,
      'workscribe/cli',
      '/Users/dev/sandbox/workscribe/workscribe-cli',
      '/Users/dev/worktrees/cli-fix'
    )
    const site = addProject(db, 'workscribe/landing-page', '/Users/dev/sandbox/workscribe/workscribe-landing-page')
    db.prepare("INSERT INTO project_alias (project_id, name) VALUES (?, 'cli-old')").run(cli)
    return { db, cli, site }
  }

  it('matches the full name, the part after the last slash, an alias and the folder name of a path', () => {
    const { db, cli } = named()

    for (const query of ['workscribe/cli', 'cli', 'cli-old', 'workscribe-cli', 'cli-fix']) {
      expect(findProjectsByName(db, query), query).toEqual([{ id: cli, name: 'workscribe/cli' }])
    }
  })

  it('ignores case and the spaces around the name', () => {
    const { db, site } = named()

    expect(findProjectsByName(db, '  Landing-Page ')).toEqual([{ id: site, name: 'workscribe/landing-page' }])
  })

  it('finds nothing for a name that is none of those, and for a part of a name', () => {
    const { db } = named()

    expect(findProjectsByName(db, 'workscribe')).toEqual([])
    expect(findProjectsByName(db, 'land')).toEqual([])
    expect(findProjectsByName(db, '')).toEqual([])
  })

  it('finds every project that answers to the name, for the caller to say it is ambiguous', () => {
    const db = database()
    const first = addProject(db, 'acme/api', '/code/acme-api')
    const second = addProject(db, 'other/api', '/code/other-api')

    expect(findProjectsByName(db, 'api')).toEqual([
      { id: first, name: 'acme/api' },
      { id: second, name: 'other/api' },
    ])
  })

  it('prefers the project whose full name is the query over those that only answer to a part of it', () => {
    const db = database()
    const plain = addProject(db, 'api', '/code/api')
    const acme = addProject(db, 'acme/api', '/code/acme-api')

    expect(findProjectsByName(db, 'api')).toEqual([{ id: plain, name: 'api' }])
    expect(findProjectsByName(db, 'acme/api')).toEqual([{ id: acme, name: 'acme/api' }])
  })

  it('finds projects that share one full name, which only their ids tell apart', () => {
    const db = database()
    const first = addProject(db, 'acme/api', '/code/one')
    // The same name under another identity: a `local:` project made from a folder
    const { id: second } = db
      .prepare(
        "INSERT INTO project (identity, kind, name) VALUES ('local:/code/two', 'local', 'acme/api') RETURNING id"
      )
      .get() as { id: number }

    expect(findProjectsByName(db, 'acme/api').map((project) => project.id)).toEqual([first, second])
  })

  it('finds a project with no path by its name or alias', () => {
    const db = database()
    const gone = addProject(db, 'gone/app')

    expect(findProjectsByName(db, 'app')).toEqual([{ id: gone, name: 'gone/app' }])
  })
})
