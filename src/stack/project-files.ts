import fs from 'fs'
import path from 'path'
import type { ProjectFiles } from './types'

// The disk side of stack detection (WOR-172): a project's root folder as `ProjectFiles`. Bounded on purpose, since it
// runs inside capture: one listing of the root, no recursion, a symlink is never followed, and a file bigger than
// `MAX_FILE_BYTES` is not read. A file left unread is reported by `refusedNames`, so a stack found without it isn't
// mistaken for the project's.

const MAX_FILE_BYTES = 256 * 1024
// A folder with more entries than this is not a project root worth listing in full
const MAX_LISTED_NAMES = 2000

function statOrNull(absolutePath: string): fs.Stats | null {
  try {
    return fs.lstatSync(absolutePath)
  } catch {
    return null // missing or unreadable: absent
  }
}

function readText(absolutePath: string): string | null {
  try {
    return fs.readFileSync(absolutePath, 'utf-8')
  } catch {
    return null // unreadable between the check and the read
  }
}

/**
 * The files of the project whose root is `root`, or null when the root can't be listed (it's gone, isn't a folder, or
 * isn't readable). Null is not the same as a folder with nothing in it: the first says nothing about the stack, so the
 * caller keeps what it knew.
 */
export function readProjectFiles(root: string): ProjectFiles | null {
  let names: string[]
  try {
    names = fs.readdirSync(root).slice(0, MAX_LISTED_NAMES)
  } catch {
    return null
  }
  const listed = new Set(names)
  const refused = new Set<string>()

  return {
    names,
    has: (relativePath) => statOrNull(path.join(root, relativePath))?.isDirectory() ?? false,
    read: (name) => {
      if (!listed.has(name)) return null
      const absolutePath = path.join(root, name)
      const stats = statOrNull(absolutePath)
      if (stats === null) return null
      const text = stats.isFile() && stats.size <= MAX_FILE_BYTES ? readText(absolutePath) : null
      if (text === null) refused.add(name)
      return text
    },
    refusedNames: () => [...refused],
  }
}
