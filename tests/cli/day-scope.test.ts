import { describe, it, expect, vi } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { chooseDayScope, summaryScopeSetting } from '../../src/cli/day-scope'
import { addProject, projectsDatabase } from '../helpers/projects-db'

// Migration 006 normalises stored events using the user's config — keep it off the real one
vi.mock('../../src/config', () => ({ readConfig: vi.fn(() => ({ capture: { aiTools: true } })) }))
vi.mock('../../src/profiles/loader', () => ({ getActiveProfileRules: vi.fn(() => []) }))

const HOME = '/Users/dev'

function database(): { db: DatabaseSync; cli: number; site: number } {
  const db = projectsDatabase()
  return {
    db,
    cli: addProject(db, 'workscribe/cli', '/Users/dev/sandbox/workscribe/workscribe-cli'),
    site: addProject(db, 'workscribe/landing-page', '/Users/dev/sandbox/workscribe/workscribe-landing-page'),
  }
}

const ask = (db: DatabaseSync, overrides: Partial<Parameters<typeof chooseDayScope>[1]> = {}) =>
  chooseDayScope(db, {
    setting: 'cwd',
    directory: '/Users/dev/sandbox/workscribe/workscribe-cli/src',
    home: HOME,
    ...overrides,
  })

describe('summaryScopeSetting', () => {
  it.each([
    ['no config at all', {}, 'cwd'],
    ['no scope set', { summary: { format: 'markdown' as const } }, 'cwd'],
    ['`all`', { summary: { format: 'markdown' as const, scope: 'all' as const } }, 'all'],
    ['`cwd`', { summary: { format: 'markdown' as const, scope: 'cwd' as const } }, 'cwd'],
    ['a value no one should have stored', { summary: { format: 'markdown' as const, scope: 'week' as never } }, 'cwd'],
  ])('is %s: %s', (_what, config, expected) => {
    expect(summaryScopeSetting(config)).toBe(expected)
  })
})

describe('chooseDayScope', () => {
  it('scopes to the project the current directory is inside, named for it', () => {
    const { db, cli } = database()

    const choice = ask(db)

    expect(choice).toMatchObject({ ok: true, scope: { kind: 'project', projectId: cli }, label: 'workscribe/cli' })
  })

  it('scopes to the projects under a parent directory, named for its folder', () => {
    const { db, cli, site } = database()

    const choice = ask(db, { directory: '/Users/dev/sandbox/workscribe' })

    expect(choice).toMatchObject({
      ok: true,
      scope: { kind: 'directory', projectIds: [cli, site] },
      label: 'workscribe',
    })
  })

  it.each([
    ['`--all`', { all: true }, 'requested'],
    ['`summary.scope=all`', { setting: 'all' as const }, 'requested'],
    ['`~`', { directory: HOME }, 'home'],
    ['a folder nothing is stored for', { directory: '/Users/dev/Downloads' }, 'unknown'],
  ])('is the whole day for %s', (_what, request, reason) => {
    const { db } = database()

    expect(ask(db, request)).toMatchObject({ ok: true, scope: { kind: 'all', reason } })
  })

  it('lets `--project` pick a project from anywhere, and beats `summary.scope`', () => {
    const { db, site } = database()

    const choice = ask(db, { project: 'landing-page', setting: 'all' })

    expect(choice).toMatchObject({
      ok: true,
      scope: { kind: 'project', projectId: site },
      label: 'workscribe/landing-page',
    })
  })

  it('refuses `--all` together with `--project`', () => {
    const { db } = database()

    expect(ask(db, { all: true, project: 'cli' })).toEqual({ ok: false, message: expect.stringContaining('--all') })
  })

  it('names the known projects when `--project` matches none', () => {
    const { db } = database()

    const choice = ask(db, { project: 'billing' })

    expect(choice).toMatchObject({ ok: false })
    expect(choice.ok === false && choice.message).toContain('billing')
    expect(choice.ok === false && choice.message).toContain('workscribe/cli')
    expect(choice.ok === false && choice.message).toContain('workscribe/landing-page')
  })

  it('says projects that share a full name cannot be told apart by it', () => {
    const { db } = database()
    db.prepare(
      "INSERT INTO project (identity, kind, name) VALUES ('remote:host/other/workscribe/cli', 'remote', 'workscribe/cli')"
    ).run()

    const choice = ask(db, { project: 'workscribe/cli' })

    expect(choice).toMatchObject({ ok: false })
    expect(choice.ok === false && choice.message).toContain('Several projects are named')
    expect(choice.ok === false && choice.message).not.toContain('Give the full name')
  })

  it('names the folder in full when its name is empty: the root', () => {
    const { db } = database()
    db.prepare(
      "INSERT INTO events (captured_at, command, cwd, exit_code, category) VALUES ('2026-11-16T10:00:00.000Z', 'ls', '/srv/x', 0, 'other')"
    ).run()

    const choice = ask(db, { directory: '/', home: '/Users/dev' })

    // `/` holds every project, so it is a scope of its own, named by the path itself
    expect(choice).toMatchObject({ ok: true, label: '/' })
  })

  it('names every project `--project` could mean, by its full name', () => {
    const { db } = database()
    db.prepare("INSERT INTO project (identity, kind, name) VALUES ('remote:host/acme/cli', 'remote', 'acme/cli')").run()

    const choice = ask(db, { project: 'cli' })

    expect(choice).toMatchObject({ ok: false })
    expect(choice.ok === false && choice.message).toContain('workscribe/cli')
    expect(choice.ok === false && choice.message).toContain('acme/cli')
  })
})
