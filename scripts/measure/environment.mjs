// What the measuring scripts share: reading their options, the isolated home folder a run uses, where results go.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')

/** `fs.rmSync` options that wait out a file Windows still holds for a moment. */
export const REMOVE_RETRY_OPTIONS = Object.freeze({ recursive: true, force: true, maxRetries: 5, retryDelay: 200 })

/** `--flag value` options of a command line: `has(flag)`, `get(flag, fallback)` and `getNumber(flag, fallback)`. */
export function readOptions(commandLineArguments) {
  const get = (flag, fallback) =>
    commandLineArguments.includes(flag) ? commandLineArguments[commandLineArguments.indexOf(flag) + 1] : fallback
  return {
    has: (flag) => commandLineArguments.includes(flag),
    get,
    getNumber: (flag, fallback) => Number(get(flag, fallback)),
  }
}

/** The variables that decide where Workscribe keeps its data and where git looks for its config. */
export function homeEnvironment(home) {
  return {
    HOME: home,
    USERPROFILE: home,
    XDG_DATA_HOME: path.join(home, '.local', 'share'),
    XDG_CONFIG_HOME: path.join(home, '.config'),
    XDG_STATE_HOME: path.join(home, '.local', 'state'),
    LOCALAPPDATA: path.join(home, 'AppData', 'Local'),
    APPDATA: path.join(home, 'AppData', 'Roaming'),
  }
}

export function describeMachine() {
  return { platform: process.platform, release: os.release(), cpus: os.cpus().length, node: process.version }
}

/** Whether the module calling this is the script node was started with, not one that imported it. */
export function isMainModule(moduleUrl) {
  if (!process.argv[1]) return false
  try {
    // Node resolves links in a module's URL but not in argv[1]: through a symlink or a junction they would differ
    return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(moduleUrl))
  } catch {
    return false // A script that is not on disk (a `-e` string) is not a script that was run
  }
}

/** The result as JSON, in the file `--out` names or on standard output. */
export function writeResult(result, outputFile) {
  const json = JSON.stringify(result, null, 2)
  if (outputFile) fs.writeFileSync(outputFile, json)
  else process.stdout.write(`${json}\n`)
}

/** Removes a folder when it can; one Windows keeps open (a database still open in this process) is left to the OS. */
export function removeFolderQuietly(folder) {
  try {
    fs.rmSync(folder, REMOVE_RETRY_OPTIONS)
  } catch {
    // A folder in the temporary directory is not worth failing a measurement for
  }
}
