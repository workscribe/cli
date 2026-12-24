import fs from 'fs'
import { pathModuleOf } from './path-key'

// Finding a command on PATH without starting a process (`which` doesn't exist on Windows, and costs one process per
// lookup everywhere else). The file-system and environment access is injected, so the rules are testable on any OS.

const DEFAULT_PATHEXT = '.COM;.EXE;.BAT;.CMD'

export interface ExecutableEnvironment {
  platform: NodeJS.Platform
  /** The PATH variable as the shell holds it: entries split by the platform's delimiter */
  pathVariable: string
  /** The PATHEXT variable (Windows): extensions a command can leave out, split by `;` */
  pathExtVariable: string | undefined
  isFile: (filePath: string) => boolean
  /** Whether the current user may run the file (Windows has no execute bit: a file is enough) */
  isExecutable: (filePath: string) => boolean
}

export function defaultExecutableEnvironment(): ExecutableEnvironment {
  const isFile = (filePath: string): boolean => {
    try {
      return fs.statSync(filePath).isFile()
    } catch {
      return false // Missing, or not ours to look at
    }
  }
  return {
    platform: process.platform,
    pathVariable: process.env.PATH ?? '',
    pathExtVariable: process.env.PATHEXT,
    isFile,
    isExecutable: (filePath) => {
      if (process.platform === 'win32') return isFile(filePath)
      try {
        fs.accessSync(filePath, fs.constants.X_OK)
        return isFile(filePath)
      } catch {
        return false
      }
    },
  }
}

/** PATH entries in order, without the quotes Windows allows around one and without empty ones. */
function pathDirectories(pathVariable: string, platform: NodeJS.Platform): string[] {
  const delimiter = platform === 'win32' ? ';' : ':'
  return pathVariable
    .split(delimiter)
    .map((entry) => entry.trim().replace(/^"(.*)"$/, '$1'))
    .filter((entry) => entry !== '')
}

/** The names a command can have on disk: on Windows the command plus each PATHEXT extension, else the command alone. */
function candidateNames(command: string, environment: ExecutableEnvironment): string[] {
  if (environment.platform !== 'win32') return [command]
  const extensions = (environment.pathExtVariable || DEFAULT_PATHEXT)
    .split(';')
    .map((extension) => extension.trim().toLowerCase())
    .filter((extension) => extension !== '')
  const alreadyHasExtension = extensions.some((extension) => command.toLowerCase().endsWith(extension))
  return alreadyHasExtension ? [command] : extensions.map((extension) => `${command}${extension}`)
}

/** The first file on PATH that `command` runs, or null. A directory or a file that can't run never counts. */
export function findExecutable(
  command: string,
  environment: ExecutableEnvironment = defaultExecutableEnvironment()
): string | null {
  const names = candidateNames(command, environment)
  for (const directory of pathDirectories(environment.pathVariable, environment.platform)) {
    for (const name of names) {
      const candidate = pathModuleOf(environment.platform).join(directory, name)
      if (environment.isFile(candidate) && environment.isExecutable(candidate)) return candidate
    }
  }
  return null
}
