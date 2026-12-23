import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { canonicalPath } from '../../src/capture/excluded-paths'
import {
  attributableProject,
  createScopeMatcher,
  projectHolding,
  scopeOf,
  type ProjectPaths,
} from '../../src/summary/directory-scope'

const HOME = '/Users/dev'
const CLI = { id: 1, paths: ['/Users/dev/sandbox/workscribe/workscribe-cli'] }
const SITE = { id: 2, paths: ['/Users/dev/sandbox/workscribe/workscribe-landing-page'] }
const OLD = { id: 3, paths: ['/Users/dev/sandbox/workscribe-old/app'] }
const PROJECTS = [CLI, SITE, OLD]
// The string cases name paths that don't exist, so nothing is resolved: `canonicalPath` is covered below with real folders.
// A relative path is read from inside a project, as `canonicalPath` reads it from wherever the CLI happens to run.
const asWritten = (target: string) => path.resolve(CLI.paths[0], target)

const resolve = (directory: string, projects: ProjectPaths[] = PROJECTS, eventFolders: string[] = []) =>
  scopeOf({ directory, home: HOME, projects, eventFolders: () => eventFolders }, asWritten)

describe('scopeOf: inside a project', () => {
  it('is that project at the root of its path and at any depth below it', () => {
    expect(resolve('/Users/dev/sandbox/workscribe/workscribe-cli')).toMatchObject({ kind: 'project', projectId: 1 })
    expect(resolve('/Users/dev/sandbox/workscribe/workscribe-cli/src/db/deep')).toMatchObject({
      kind: 'project',
      projectId: 1,
    })
  })

  it('ignores a trailing slash', () => {
    expect(resolve('/Users/dev/sandbox/workscribe/workscribe-cli/')).toMatchObject({ kind: 'project', projectId: 1 })
  })

  it('takes the innermost of two projects whose paths hold the directory', () => {
    const inner = { id: 9, paths: ['/Users/dev/sandbox/workscribe/workscribe-cli/vendor/lib'] }

    expect(resolve('/Users/dev/sandbox/workscribe/workscribe-cli/vendor/lib/src', [CLI, inner])).toMatchObject({
      projectId: 9,
    })
  })

  it('uses every path of a project: a moved repo and a worktree', () => {
    const moved = { id: 1, paths: ['/Users/dev/old/cli', '/Users/dev/sandbox/cli-worktree'] }

    expect(resolve('/Users/dev/sandbox/cli-worktree/src', [moved])).toMatchObject({ kind: 'project', projectId: 1 })
    expect(resolve('/Users/dev/old/cli', [moved])).toMatchObject({ kind: 'project', projectId: 1 })
  })

  it("wins over a project below it: the table's first row", () => {
    const outer = { id: 8, paths: ['/Users/dev/sandbox/workscribe'] }

    expect(resolve('/Users/dev/sandbox/workscribe/workscribe-cli', [outer, CLI])).toMatchObject({ projectId: 1 })
    expect(resolve('/Users/dev/sandbox/workscribe/docs', [outer, CLI])).toMatchObject({ projectId: 8 })
  })
})

describe('scopeOf: above projects', () => {
  it('is every project with a path under the directory', () => {
    expect(resolve('/Users/dev/sandbox/workscribe')).toEqual({
      kind: 'directory',
      directory: asWritten('/Users/dev/sandbox/workscribe'),
      projectIds: [1, 2],
    })
  })

  it('never reads `workscribe/` as `workscribe-old/`: whole path segments only', () => {
    expect(resolve('/Users/dev/sandbox/workscribe')).toMatchObject({ projectIds: [1, 2] })
    expect(resolve('/Users/dev/sandbox/workscribe-old')).toMatchObject({ projectIds: [3] })
    expect(resolve('/Users/dev/sandbox/workscribe-ol', [OLD])).toMatchObject({ kind: 'all', reason: 'unknown' })
  })

  it('counts a project once however many of its paths are under the directory', () => {
    const twice = { id: 4, paths: ['/Users/dev/code/a', '/Users/dev/code/b'] }

    expect(resolve('/Users/dev/code', [twice])).toMatchObject({ projectIds: [4] })
  })
})

describe('scopeOf: with no project', () => {
  it('is the directory, for a folder with events under it', () => {
    expect(resolve('/Users/dev/scratch', PROJECTS, ['/Users/dev/scratch/deep'])).toEqual({
      kind: 'directory',
      directory: asWritten('/Users/dev/scratch'),
      projectIds: [],
    })
  })

  it('is not fooled by a sibling that shares a name prefix', () => {
    expect(resolve('/Users/dev/scratch', PROJECTS, ['/Users/dev/scratch-old'])).toMatchObject({ kind: 'all' })
  })

  it('is the whole day for `~`, whatever lies under it', () => {
    expect(resolve('/Users/dev', PROJECTS, ['/Users/dev/scratch'])).toEqual({ kind: 'all', reason: 'home' })
    expect(resolve('/Users/dev/', PROJECTS)).toEqual({ kind: 'all', reason: 'home' })
  })

  it('is the whole day for a directory nothing is stored for', () => {
    expect(resolve('/Users/dev/Downloads', PROJECTS, ['/Users/dev/scratch'])).toEqual({
      kind: 'all',
      reason: 'unknown',
    })
  })

  it('does not look at events when a project settles it', () => {
    let asked = false
    scopeOf(
      {
        directory: '/Users/dev/sandbox/workscribe',
        home: HOME,
        projects: PROJECTS,
        eventFolders: () => {
          asked = true
          return []
        },
      },
      asWritten
    )

    expect(asked).toBe(false)
  })
})

describe('scopeOf: a path that is no folder to look in', () => {
  it('is the whole day for a relative or empty directory: it would be read against where the CLI runs', () => {
    expect(resolve('')).toMatchObject({ kind: 'all', reason: 'unknown' })
    expect(resolve('src/db')).toMatchObject({ kind: 'all', reason: 'unknown' })
  })

  it('reads no event folder that is relative or empty', () => {
    expect(resolve('/Users/dev/scratch', PROJECTS, ['', 'scratch/deep'])).toMatchObject({ kind: 'all' })
  })
})

describe('scopeOf: a project at the home directory or the root', () => {
  const dotfiles = { id: 6, paths: ['/Users/dev'] }
  const rootRepo = { id: 7, paths: ['/'] }

  it('does not hold every folder with no deeper project: `~/scratch` is still a folder of its own', () => {
    expect(resolve('/Users/dev/scratch', [dotfiles, rootRepo], ['/Users/dev/scratch'])).toMatchObject({
      kind: 'directory',
      projectIds: [],
    })
    expect(resolve('/Users/dev/Downloads', [dotfiles, rootRepo])).toMatchObject({ kind: 'all', reason: 'unknown' })
  })

  it('still lets a deeper project hold its own folders', () => {
    expect(resolve('/Users/dev/sandbox/workscribe/workscribe-cli', [dotfiles, CLI])).toMatchObject({ projectId: 1 })
  })
})

describe('scopeOf: two projects with one path', () => {
  it('takes the lower id, always', () => {
    const first = { id: 4, paths: ['/Users/dev/shared'] }
    const second = { id: 5, paths: ['/Users/dev/shared'] }

    expect(resolve('/Users/dev/shared/src', [second, first])).toMatchObject({ projectId: 4 })
    expect(resolve('/Users/dev/shared/src', [first, second])).toMatchObject({ projectId: 4 })
  })
})

describe('createScopeMatcher', () => {
  const event = (projectId: number | null, cwd: string) => ({ project_id: projectId, cwd })
  const matcher = (directory: string, projects = PROJECTS, eventFolders: string[] = []) =>
    createScopeMatcher(resolve(directory, projects, eventFolders), projects, asWritten)

  it('holds everything for the whole day', () => {
    expect(matcher('/Users/dev').isInScope(event(null, '/Users/dev/unrelated'))).toBe(true)
    expect(matcher('/Users/dev').isInScope(event(7, '/Users/dev/unrelated'))).toBe(true)
  })

  it("holds a project's events by their project, and no other project's", () => {
    const inCli = matcher('/Users/dev/sandbox/workscribe/workscribe-cli')

    expect(inCli.isInScope(event(1, '/Users/dev/unrelated'))).toBe(true)
    expect(inCli.isInScope(event(2, '/Users/dev/sandbox/workscribe/workscribe-cli'))).toBe(false)
  })

  it("holds an event with no project whose folder is inside the project: the ticket's null `project_id` case", () => {
    const inCli = matcher('/Users/dev/sandbox/workscribe/workscribe-cli/src')

    expect(inCli.isInScope(event(null, '/Users/dev/sandbox/workscribe/workscribe-cli/src/db'))).toBe(true)
    expect(inCli.isInScope(event(null, '/Users/dev/sandbox/workscribe/workscribe-cli'))).toBe(true)
    expect(inCli.isInScope(event(null, '/Users/dev/sandbox/workscribe/workscribe-landing-page'))).toBe(false)
    expect(inCli.isInScope(event(null, '/Users/dev/sandbox/workscribe/workscribe-cli-old'))).toBe(false)
  })

  it('holds, above projects, their events and the events with no project under the directory', () => {
    const inWorkscribe = matcher('/Users/dev/sandbox/workscribe')

    expect(inWorkscribe.isInScope(event(2, '/elsewhere'))).toBe(true)
    expect(inWorkscribe.isInScope(event(null, '/Users/dev/sandbox/workscribe'))).toBe(true)
    expect(inWorkscribe.isInScope(event(null, '/Users/dev/sandbox/workscribe/docs/marketing'))).toBe(true)
    expect(inWorkscribe.isInScope(event(3, '/Users/dev/sandbox/workscribe-old/app'))).toBe(false)
    expect(inWorkscribe.isInScope(event(null, '/Users/dev/sandbox/workscribe-old'))).toBe(false)
  })

  it('holds, in a folder with no project, every event that ran in it, whatever project it was linked to', () => {
    const inScratch = matcher('/Users/dev/scratch', PROJECTS, ['/Users/dev/scratch'])

    expect(inScratch.isInScope(event(null, '/Users/dev/scratch/a'))).toBe(true)
    expect(inScratch.isInScope(event(1, '/Users/dev/scratch/a'))).toBe(true)
    expect(inScratch.isInScope(event(99, '/Users/dev/scratch'))).toBe(true)
    expect(inScratch.isInScope(event(1, '/Users/dev/elsewhere'))).toBe(false)
  })

  it('holds no event that ran in a folder given as a relative or empty path', () => {
    const inCli = matcher('/Users/dev/sandbox/workscribe/workscribe-cli')
    const inScratch = matcher('/Users/dev/scratch', PROJECTS, ['/Users/dev/scratch'])

    for (const folder of ['', 'src/db', './src']) {
      expect(inCli.isInScope(event(null, folder))).toBe(false)
      expect(inScratch.isInScope(event(null, folder))).toBe(false)
    }
    expect(matcher('/Users/dev').isInScope(event(null, ''))).toBe(true)
  })

  it('holds an event whose project has no path only by its project', () => {
    const gone = { id: 5, paths: [] }
    const inGone = createScopeMatcher(
      { kind: 'project', projectId: 5, directory: '/Users/dev/gone' },
      [gone],
      asWritten
    )

    expect(inGone.isInScope(event(5, '/Users/dev/unrelated'))).toBe(true)
    expect(inGone.isInScope(event(null, '/Users/dev/unrelated'))).toBe(false)
  })

  it('tells a mixed no-project thread by its events in scope only', () => {
    const inCli = matcher('/Users/dev/sandbox/workscribe/workscribe-cli')
    const elsewhere = {
      projectId: null,
      events: [
        event(null, '/Users/dev/sandbox/workscribe/workscribe-cli/docs'),
        event(null, '/Users/dev/Downloads'),
        event(null, '/Users/dev/sandbox/workscribe/workscribe-landing-page'),
      ],
    }

    expect(inCli.eventsInScope(elsewhere.events)).toEqual([elsewhere.events[0]])
    expect(inCli.threadIsInScope(elsewhere)).toBe(true)
  })

  it('keeps a thread by its project, and drops a no-project thread with nothing in scope', () => {
    const inCli = matcher('/Users/dev/sandbox/workscribe/workscribe-cli')

    expect(inCli.threadIsInScope({ projectId: 1, events: [] })).toBe(true)
    expect(inCli.threadIsInScope({ projectId: 2, events: [event(2, '/Users/dev/unrelated')] })).toBe(false)
    expect(inCli.threadIsInScope({ projectId: null, events: [event(null, '/Users/dev/Downloads')] })).toBe(false)
  })
})

describe('with real folders', () => {
  let base = ''
  let repo = ''
  let link = ''
  let projects: ProjectPaths[] = []

  beforeAll(() => {
    base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'workscribe-scope-')))
    repo = path.join(base, 'projects', 'cli')
    fs.mkdirSync(path.join(repo, 'src'), { recursive: true })
    link = path.join(base, 'linked')
    fs.symlinkSync(path.join(base, 'projects'), link)
    projects = [{ id: 1, paths: [repo] }]
  })

  afterAll(() => fs.rmSync(base, { recursive: true, force: true }))

  const real = (directory: string, known = projects) =>
    scopeOf({ directory, home: HOME, projects: known, eventFolders: () => [] }, canonicalPath)
  const matcherFor = (directory: string) => createScopeMatcher(real(directory), projects, canonicalPath)

  it('reads a symlinked directory as the project it leads to', () => {
    expect(real(path.join(link, 'cli', 'src'))).toMatchObject({ kind: 'project', projectId: 1 })
  })

  it('reads a symlinked project path as the folder it leads to', () => {
    const linked = [{ id: 1, paths: [path.join(link, 'cli')] }]

    expect(real(path.join(repo, 'src'), linked)).toMatchObject({ kind: 'project', projectId: 1 })
  })

  it('reads a file inside a project as that project', () => {
    const file = path.join(repo, 'src', 'app.ts')
    fs.writeFileSync(file, '')

    expect(real(file)).toMatchObject({ kind: 'project', projectId: 1 })
  })

  it('holds an event whose folder was reached through a symlink', () => {
    expect(matcherFor(repo).isInScope({ project_id: null, cwd: path.join(link, 'cli', 'src') })).toBe(true)
  })

  it('still compares a working directory that has been deleted', () => {
    const gone = path.join(repo, 'src', 'removed', 'deep')

    expect(matcherFor(repo).isInScope({ project_id: null, cwd: gone })).toBe(true)
  })

  it('finds an event folder through a symlinked spelling of the directory, with a folder that exists', () => {
    const scratch = path.join(base, 'scratch')
    fs.mkdirSync(path.join(scratch, 'deep'), { recursive: true })
    const scope = scopeOf(
      {
        directory: path.join(base, 'scratch'),
        home: HOME,
        projects: [],
        eventFolders: () => [path.join(link, '..', 'scratch', 'deep')],
      },
      canonicalPath
    )

    expect(scope).toMatchObject({ kind: 'directory', projectIds: [] })
  })
})

describe('projectHolding: the project a folder belongs to, by the paths as stored', () => {
  it('is the project whose folder holds it, at the root and at any depth', () => {
    expect(projectHolding('/Users/dev/sandbox/workscribe/workscribe-cli', PROJECTS, HOME)).toBe(1)
    expect(projectHolding('/Users/dev/sandbox/workscribe/workscribe-cli/docs/x', PROJECTS, HOME)).toBe(1)
  })

  it('is none for a folder above a project, beside it or with a shared prefix', () => {
    expect(projectHolding('/Users/dev/sandbox/workscribe', PROJECTS, HOME)).toBeNull()
    expect(projectHolding('/Users/dev/sandbox/workscribe/docs/marketing', PROJECTS, HOME)).toBeNull()
    expect(projectHolding('/Users/dev/sandbox/workscribe/workscribe-cli-old', PROJECTS, HOME)).toBeNull()
  })

  it('takes the deepest project, and the lower id on a tie', () => {
    const outer = { id: 7, paths: ['/Users/dev/sandbox/workscribe'] }
    expect(projectHolding('/Users/dev/sandbox/workscribe/workscribe-cli/src', [outer, ...PROJECTS], HOME)).toBe(1)
    const twin = { id: 0, paths: [CLI.paths[0]] }
    expect(projectHolding(CLI.paths[0], [CLI, twin], HOME)).toBe(0)
  })

  it('does not let a project at ~ or / hold everything below it', () => {
    expect(projectHolding('/Users/dev/anywhere', [{ id: 9, paths: [HOME] }], HOME)).toBeNull()
    expect(projectHolding('/anywhere', [{ id: 9, paths: ['/'] }], HOME)).toBeNull()
  })
})

describe('attributableProject: the one project some folders lead to', () => {
  const projectOf = (directory: string) => projectHolding(directory, PROJECTS, HOME)

  it('is the project when every folder in a project leads to it, ignoring folders in none', () => {
    expect(attributableProject(['/Users/dev/sandbox/workscribe/workscribe-cli'], projectOf)).toBe(1)
    expect(
      attributableProject(['/Users/dev/sandbox/workscribe/workscribe-cli/src', '/Users/dev/elsewhere'], projectOf)
    ).toBe(1)
  })

  it('is none when two projects are named, or none is', () => {
    expect(
      attributableProject(
        ['/Users/dev/sandbox/workscribe/workscribe-cli', '/Users/dev/sandbox/workscribe/workscribe-landing-page'],
        projectOf
      )
    ).toBeNull()
    expect(attributableProject(['/Users/dev/elsewhere'], projectOf)).toBeNull()
    expect(attributableProject([], projectOf)).toBeNull()
  })
})

describe('scopeOf on Windows', () => {
  const WINDOWS_HOME = 'C:\\Users\\Dev'
  const API = { id: 1, paths: ['C:\\Work\\Api'] }
  const WEB = { id: 2, paths: ['D:\\web'] }
  const identity = (target: string) => target
  const scopeOnWindows = (directory: string, projects: ProjectPaths[] = [API, WEB], eventFolders: string[] = []) =>
    scopeOf({ directory, home: WINDOWS_HOME, projects, eventFolders: () => eventFolders, platform: 'win32' }, identity)

  it('finds the project whatever the drive-letter case or separator', () => {
    expect(scopeOnWindows('c:/work/api/src')).toMatchObject({ kind: 'project', projectId: 1 })
    expect(scopeOnWindows('C:\\WORK\\API')).toMatchObject({ kind: 'project', projectId: 1 })
    expect(scopeOnWindows('d:\\web\\app')).toMatchObject({ kind: 'project', projectId: 2 })
  })

  it('is the whole day from the home folder, in any spelling', () => {
    expect(scopeOnWindows('c:/users/dev')).toEqual({ kind: 'all', reason: 'home' })
  })

  it('holds the projects under a folder above them, and none for a folder it knows nothing of', () => {
    expect(scopeOnWindows('C:\\Work')).toMatchObject({ kind: 'directory', projectIds: [1] })
    expect(scopeOnWindows('E:\\nothing')).toEqual({ kind: 'all', reason: 'unknown' })
  })

  it('reads a path with no drive as no folder at all', () => {
    expect(scopeOnWindows('src\\app')).toEqual({ kind: 'all', reason: 'unknown' })
    expect(scopeOnWindows('C:app')).toEqual({ kind: 'all', reason: 'unknown' })
  })

  it('does not let a project at a drive root hold the whole drive', () => {
    expect(scopeOnWindows('C:\\Work\\Api', [{ id: 3, paths: ['C:\\'] }])).toEqual({ kind: 'all', reason: 'unknown' })
  })

  it('holds an event by the folder it ran in, whatever its spelling', () => {
    const scope = scopeOnWindows('C:\\Work\\Api')
    const matcher = createScopeMatcher(scope, [API, WEB], identity, 'win32')

    expect(matcher.isInScope({ cwd: 'c:/work/api/src', project_id: null })).toBe(true)
    expect(matcher.isInScope({ cwd: 'c:/work/other', project_id: null })).toBe(false)
  })

  it('names the project that holds a directory by the paths as stored', () => {
    expect(projectHolding('c:/work/api/src', [API, WEB], WINDOWS_HOME, 'win32')).toBe(1)
  })
})
