import fs from 'fs'
import path from 'path'
import { packageScript } from '../normalize/project-scripts/package-scripts'
import type { ScriptResolver } from '../normalize/project-scripts/resolve'
import { isSamePath } from '../utils/path-key'

// The disk side of resolving a command through the project's scripts (WOR-202). Bounded on purpose, since it runs inside
// capture: it finds the nearest `package.json` the way npm does (this folder, then each folder above), stops at the edge of
// the project, reads one regular file of a modest size, and never follows a link. Anything it can't read gives no
// script, and the command is left as it is.

const PACKAGE_JSON = 'package.json'
// A folder or, in a worktree or submodule, a file
const GIT_DIRECTORY = '.git'
const MAX_FILE_BYTES = 256 * 1024
// A project's `package.json` is within a few folders of where its commands run
const MAX_LEVELS = 6

function lstatOrNull(target: string): fs.Stats | null {
  try {
    return fs.lstatSync(target)
  } catch {
    return null // missing or unreadable
  }
}

/** The text of the file when it is a regular file of a modest size, else null: a link, a folder, a huge file. */
function readUsableFile(file: string, stats: fs.Stats): string | null {
  if (!stats.isFile() || stats.size > MAX_FILE_BYTES) return null
  try {
    return fs.readFileSync(file, 'utf-8')
  } catch {
    return null
  }
}

/**
 * The text of the nearest `package.json` from `cwd` upwards. The nearest one is the only one: when it can't be read the
 * answer is none, never a farther file. The search stops in the folder that holds `.git` (that folder included), before
 * the home folder (whose own file is not a project's), at the filesystem root, or after `MAX_LEVELS` folders.
 */
export function readNearestPackageJson(cwd: string, home: string): string | null {
  let folder = path.resolve(cwd)
  for (let level = 0; level < MAX_LEVELS; level++) {
    if (isSamePath(folder, home)) return null
    const file = path.join(folder, PACKAGE_JSON)
    const stats = lstatOrNull(file)
    if (stats !== null) return readUsableFile(file, stats)
    if (lstatOrNull(path.join(folder, GIT_DIRECTORY)) !== null) return null
    const parent = path.dirname(folder)
    if (parent === folder) return null
    folder = parent
  }
  return null
}

/**
 * The scripts of the project a command ran in, read from the disk when the first script is asked for and kept for the
 * rest of the capture. Nothing is read for a command that asks for none.
 */
export function packageScriptResolver({ cwd, home }: { cwd: string; home: string }): ScriptResolver {
  let text: string | null | undefined
  return {
    readScript(name) {
      if (text === undefined) text = readNearestPackageJson(cwd, home)
      return text === null ? null : packageScript(text, name)
    },
  }
}
