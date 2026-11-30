import { describe, it, expect, vi } from 'vitest'
import { editedPathsOfRows } from '../../src/summary/event-edits'
import { row } from './contract/fixtures'
import type { ReadPathResolver } from '../../src/summary/event-reads'

const REPOSITORY = '/Users/dev/api'
const edit = (filePath: string | null, overrides = {}) =>
  row({ category: 'code_edit', command: '', cwd: REPOSITORY, file_path: filePath, ...overrides })

function resolverOf(ignored: string[] | null = [], repoRoot: string | null = REPOSITORY): ReadPathResolver {
  return {
    repoRootOf: vi.fn(() => repoRoot),
    ignoredAmong: vi.fn((_root, paths) =>
      ignored === null ? null : new Set(paths.filter((p) => ignored.includes(p)))
    ),
  }
}

describe('editedPathsOfRows', () => {
  it("names a file by its path in the file's own repository", () => {
    const paths = editedPathsOfRows([edit(`${REPOSITORY}/src/auth.ts`)], resolverOf())

    expect(paths.get(0)).toEqual({ kind: 'named', path: 'src/auth.ts' })
  })

  it('marks a file git ignores, so it is told nowhere', () => {
    const paths = editedPathsOfRows([edit(`${REPOSITORY}/docs/plan/x.md`)], resolverOf(['docs/plan/x.md']))

    expect(paths.get(0)).toEqual({ kind: 'ignored' })
  })

  it("says nothing of a file it can't place: no repository, git can't answer, or outside the repository", () => {
    const file = edit(`${REPOSITORY}/src/auth.ts`)

    expect(editedPathsOfRows([file], resolverOf([], null)).size).toBe(0)
    expect(editedPathsOfRows([file], resolverOf(null)).size).toBe(0)
    expect(editedPathsOfRows([edit('/Users/dev/other/x.ts')], resolverOf()).size).toBe(0)
  })

  it('does not place a file named with a relative path: it would be read against this process, not its repository', () => {
    expect(editedPathsOfRows([edit('src/auth.ts')], resolverOf()).size).toBe(0)
  })

  it('names a file whose name only starts with two dots', () => {
    const paths = editedPathsOfRows([edit(`${REPOSITORY}/..notes.md`)], resolverOf())

    expect(paths.get(0)).toEqual({ kind: 'named', path: '..notes.md' })
  })

  it('leaves out rows that are not edits, and edits with no file', () => {
    const rows = [row({ category: 'testing' }), edit(null)]

    expect(editedPathsOfRows(rows, resolverOf()).size).toBe(0)
  })

  it('asks git about each repository once, for all its files', () => {
    const resolver = resolverOf()
    const rows = [edit(`${REPOSITORY}/a.ts`), edit(`${REPOSITORY}/b.ts`), edit(`${REPOSITORY}/a.ts`)]

    editedPathsOfRows(rows, resolver)

    expect(resolver.ignoredAmong).toHaveBeenCalledTimes(1)
    expect(resolver.ignoredAmong).toHaveBeenCalledWith(REPOSITORY, ['a.ts', 'b.ts'])
  })
})
