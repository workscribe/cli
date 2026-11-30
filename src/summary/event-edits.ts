// Which files a day's edits may be named by, for the story's file lists. Pure: the caller says where each file's
// repository is and which paths git ignores (`read-resolver.ts`), so this never touches git or the file system. A file git
// ignores is never mentioned (the spec), and one that can't be placed or checked is not named: it is only counted.
import path from 'path'
import type { ReadPathResolver } from './event-reads'
import type { EventRow } from '../db/types'

/** The category of an edit event: the one thing that says an event changed a file. */
export const CODE_EDIT_CATEGORY = 'code_edit'

/** What may be told of an edited file: its path in the repository, or nothing at all because git ignores it. */
export type EditedPath = { kind: 'named'; path: string } | { kind: 'ignored' }

interface Candidate {
  index: number
  repoRoot: string
  relativePath: string
}

/** The path inside the repository, with `/` separators, or null for a file outside it. */
function relativeTo(repoRoot: string, filePath: string): string | null {
  const relative = path.relative(repoRoot, filePath)
  const isOutside = relative === '..' || relative.startsWith(`..${path.sep}`)
  if (relative === '' || isOutside || path.isAbsolute(relative)) return null
  return relative.split(path.sep).join('/')
}

function candidatesOf(rows: EventRow[], resolver: ReadPathResolver): Candidate[] {
  return rows.flatMap((row, index) => {
    // A relative path would be read against this process's folder, not the file's repository
    if (row.category !== CODE_EDIT_CATEGORY || !row.file_path || !path.isAbsolute(row.file_path)) return []
    const repoRoot = resolver.repoRootOf(path.dirname(row.file_path))
    const relativePath = repoRoot === null ? null : relativeTo(repoRoot, row.file_path)
    return repoRoot === null || relativePath === null ? [] : [{ index, repoRoot, relativePath }]
  })
}

/**
 * The verdict on each edit row, by its position: named by its repository path, or ignored. A row git can't place or
 * check has no verdict, so the story counts it without naming it.
 */
export function editedPathsOfRows(rows: EventRow[], resolver: ReadPathResolver): Map<number, EditedPath> {
  const candidates = candidatesOf(rows, resolver)
  const verdicts = new Map<number, EditedPath>()
  for (const repoRoot of new Set(candidates.map((candidate) => candidate.repoRoot))) {
    const ofRepository = candidates.filter((candidate) => candidate.repoRoot === repoRoot)
    const ignored = resolver.ignoredAmong(repoRoot, [
      ...new Set(ofRepository.map((candidate) => candidate.relativePath)),
    ])
    if (ignored === null) continue
    for (const { index, relativePath } of ofRepository) {
      verdicts.set(index, ignored.has(relativePath) ? { kind: 'ignored' } : { kind: 'named', path: relativePath })
    }
  }
  return verdicts
}
