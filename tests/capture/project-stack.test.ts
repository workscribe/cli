import { describe, it, expect, vi } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { applyMigrations } from '../../src/db/migrate'
import { MIGRATIONS } from '../../src/db/migrations'
import { markProjectStackChecked, readProjectStack, saveProjectStack } from '../../src/db/project-stack'
import { refreshProjectStack, type StackRefreshDependencies } from '../../src/capture/project-stack'
import type { ProjectRecord } from '../../src/db/dimensions'
import type { ProjectFiles } from '../../src/stack/types'
import { MS_PER_DAY } from '../../src/utils/format'

// Migration 006 normalises stored events using the user's config — keep it off the real one
vi.mock('../../src/config', () => ({ readConfig: vi.fn(() => ({ capture: { aiTools: true } })) }))

const NOW = Date.parse('2026-12-04T12:00:00.000Z')
const PROJECT: ProjectRecord = { identity: 'remote:host/app', kind: 'remote', name: 'app', root: '/code/app' }
const GO_PROJECT: ProjectFiles = { names: ['go.mod'], has: () => false, read: () => '' }
const GO_STACK = { languages: ['Go'], frameworks: [], tools: [] }
const EMPTY_STACK = { languages: [], frameworks: [], tools: [] }

function database(): DatabaseSync {
  const db = new DatabaseSync(':memory:')
  applyMigrations(db, MIGRATIONS)
  db.prepare("INSERT INTO project (identity, kind, name) VALUES ('remote:host/app', 'remote', 'app')").run()
  return db
}

function dependencies(db: DatabaseSync, overrides: Partial<StackRefreshDependencies> = {}): StackRefreshDependencies {
  return {
    store: {
      read: (identity) => readProjectStack(db, identity),
      save: (projectId, stack, checkedAt) => saveProjectStack(db, projectId, stack, checkedAt),
      touch: (projectId, checkedAt) => markProjectStackChecked(db, projectId, checkedAt),
    },
    readFiles: vi.fn(() => GO_PROJECT),
    isExcludedRoot: () => false,
    now: () => NOW,
    ...overrides,
  }
}

describe('refreshProjectStack', () => {
  it('detects and saves the stack of a project that never had one read', () => {
    const db = database()

    refreshProjectStack(PROJECT, dependencies(db))

    expect(readProjectStack(db, PROJECT.identity)).toMatchObject({
      stack: GO_STACK,
      checkedAt: '2026-12-04T12:00:00.000Z',
    })
  })

  it('stores an empty stack for a root with no markers, which is not the same as never read', () => {
    const db = database()

    refreshProjectStack(
      PROJECT,
      dependencies(db, { readFiles: () => ({ names: [], has: () => false, read: () => null }) })
    )

    expect(readProjectStack(db, PROJECT.identity)?.stack).toEqual(EMPTY_STACK)
  })

  it('does not read the root again within the week', () => {
    const db = database()
    refreshProjectStack(PROJECT, dependencies(db))
    const readFiles = vi.fn(() => GO_PROJECT)

    refreshProjectStack(PROJECT, dependencies(db, { readFiles, now: () => NOW + 6 * MS_PER_DAY }))

    expect(readFiles).not.toHaveBeenCalled()
  })

  it('reads the root again once the stack is a week old, and keeps the new answer', () => {
    const db = database()
    refreshProjectStack(PROJECT, dependencies(db))
    const rust: ProjectFiles = { names: ['Cargo.toml'], has: () => false, read: () => '' }

    refreshProjectStack(PROJECT, dependencies(db, { readFiles: () => rust, now: () => NOW + 7 * MS_PER_DAY }))

    expect(readProjectStack(db, PROJECT.identity)?.stack?.languages).toEqual(['Rust'])
  })

  it('keeps the last stack, and tries again at the next event, when the root can no longer be listed', () => {
    const db = database()
    refreshProjectStack(PROJECT, dependencies(db))

    refreshProjectStack(PROJECT, dependencies(db, { readFiles: () => null, now: () => NOW + 30 * MS_PER_DAY }))

    expect(readProjectStack(db, PROJECT.identity)).toMatchObject({
      stack: GO_STACK,
      checkedAt: '2026-12-04T12:00:00.000Z',
    })
  })

  describe('a marker file that could not be read', () => {
    const REFUSED_PROJECT: ProjectFiles = { ...GO_PROJECT, refusedNames: () => ['package.json'] }

    it('does not save the partial stack of a project that had none', () => {
      const db = database()

      refreshProjectStack(PROJECT, dependencies(db, { readFiles: () => REFUSED_PROJECT }))

      expect(readProjectStack(db, PROJECT.identity)?.stack).toBeNull()
    })

    it('keeps the stack the project had', () => {
      const db = database()
      refreshProjectStack(PROJECT, dependencies(db))

      refreshProjectStack(
        PROJECT,
        dependencies(db, { readFiles: () => REFUSED_PROJECT, now: () => NOW + 8 * MS_PER_DAY })
      )

      expect(readProjectStack(db, PROJECT.identity)?.stack).toEqual(GO_STACK)
    })

    it('records the read, so the next try is a week away and not the next event', () => {
      const db = database()
      refreshProjectStack(PROJECT, dependencies(db, { readFiles: () => REFUSED_PROJECT }))
      const readFiles = vi.fn(() => GO_PROJECT)

      refreshProjectStack(PROJECT, dependencies(db, { readFiles, now: () => NOW + MS_PER_DAY }))

      expect(readFiles).not.toHaveBeenCalled()
      expect(readProjectStack(db, PROJECT.identity)?.checkedAt).toBe('2026-12-04T12:00:00.000Z')
    })
  })

  it('never reads a root capture.excludePaths excludes', () => {
    const readFiles = vi.fn(() => GO_PROJECT)

    refreshProjectStack(
      PROJECT,
      dependencies(database(), { readFiles, isExcludedRoot: (root) => root === '/code/app' })
    )

    expect(readFiles).not.toHaveBeenCalled()
  })

  it.each([
    ['no project', null],
    ['an undefined project', undefined],
    ['a project with no root', { ...PROJECT, root: null }],
  ])('reads nothing for %s', (_name, project) => {
    const readFiles = vi.fn(() => GO_PROJECT)

    refreshProjectStack(project, dependencies(database(), { readFiles }))

    expect(readFiles).not.toHaveBeenCalled()
  })

  it('reads nothing for a project the database does not hold', () => {
    const readFiles = vi.fn(() => GO_PROJECT)

    refreshProjectStack({ ...PROJECT, identity: 'remote:host/other' }, dependencies(database(), { readFiles }))

    expect(readFiles).not.toHaveBeenCalled()
  })

  it.each([
    [
      'the store fails',
      {
        store: {
          read: () => {
            throw new Error('database is locked')
          },
          save: () => undefined,
          touch: () => undefined,
        },
      },
    ],
    [
      'the read of the files fails',
      {
        readFiles: () => {
          throw new Error('EACCES')
        },
      },
    ],
    [
      'the save fails',
      {
        store: {
          read: () => ({ projectId: 1, stack: null, checkedAt: null }),
          save: () => {
            throw new Error('disk full')
          },
          touch: () => undefined,
        },
      },
    ],
  ])('never throws when %s', (_name, overrides) => {
    expect(() => refreshProjectStack(PROJECT, dependencies(database(), overrides))).not.toThrow()
  })
})
