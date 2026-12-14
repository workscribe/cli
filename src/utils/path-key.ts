import path from 'path'

// One way to compare paths (WOR-230). Stored paths stay in the form the shell, the editor or git gave them (`C:\Repo`,
// `c:/repo`, `/Users/dev/repo`); a question about two of them — is one inside the other, are they the same — is asked of
// their keys. Pure given the platform: no file system, no environment, so every rule is testable on any OS. The file
// system's own spelling of a path (symlinks, the case a disk keeps) stays with `canonicalPath`.

const WINDOWS_PLATFORM: NodeJS.Platform = 'win32'
const WINDOWS_SEPARATOR = '\\'
const PORTABLE_SEPARATOR = '/'
const WINDOWS_UNC_LONG_PREFIX = /^[\\/]{2}\?[\\/]UNC[\\/]/i
const WINDOWS_LONG_PREFIX = /^[\\/]{2}\?[\\/]/
const WINDOWS_DRIVE_ROOT = /^[a-z]:\/$/
const ASCII_CAPITAL = /[A-Z]/g

/** `path` as the platform reads paths: separators, drives and roots. */
export function pathModuleOf(platform: NodeJS.Platform): path.PlatformPath {
  return isWindows(platform) ? path.win32 : path.posix
}

export const isWindows = (platform: NodeJS.Platform): boolean => platform === WINDOWS_PLATFORM

/** The key without its trailing `/`, except a root, which is nothing but its slash. */
function withoutTrailingSlash(key: string, platform: NodeJS.Platform): string {
  if (key === PORTABLE_SEPARATOR || (isWindows(platform) && WINDOWS_DRIVE_ROOT.test(key))) return key
  return key.endsWith(PORTABLE_SEPARATOR) ? key.slice(0, -1) : key
}

function windowsKey(target: string): string {
  const plain = target.replace(WINDOWS_UNC_LONG_PREFIX, '//').replace(WINDOWS_LONG_PREFIX, '')
  return path.win32.normalize(plain).replaceAll(WINDOWS_SEPARATOR, PORTABLE_SEPARATOR).toLowerCase()
}

/**
 * What two spellings of one path have in common. On Windows: `/` for the separator (git prints `C:/Users/dev`, Node
 * `C:\Users\dev`), no `..` or doubled separators, no trailing one, no `\\?\` prefix, and the case folded. Elsewhere only
 * the separators and dots are tidied: a disk may be case-sensitive, so case is kept.
 */
export function pathKey(target: string, platform: NodeJS.Platform = process.platform): string {
  const key = isWindows(platform) ? windowsKey(target) : path.posix.normalize(target)
  return withoutTrailingSlash(key, platform)
}

/** Whether `folder` is `parent` or lies inside it, whole segments only (`/w/client` does not hold `/w/client-old`). */
export function isInsideFolder(folder: string, parent: string, platform: NodeJS.Platform = process.platform): boolean {
  const folderKey = pathKey(folder, platform)
  const parentKey = pathKey(parent, platform)
  if (folderKey === parentKey) return true
  return folderKey.startsWith(parentKey.endsWith(PORTABLE_SEPARATOR) ? parentKey : `${parentKey}${PORTABLE_SEPARATOR}`)
}

export function isSamePath(first: string, second: string, platform: NodeJS.Platform = process.platform): boolean {
  return pathKey(first, platform) === pathKey(second, platform)
}

/** The value stored under the key a path has: the exact spelling when there is one, else any spelling of the same path. */
export function lookupByPath<Value>(
  entries: Record<string, Value> | undefined,
  target: string,
  platform: NodeJS.Platform = process.platform
): Value | undefined {
  if (!entries) return undefined
  if (Object.hasOwn(entries, target)) return entries[target]
  const targetKey = pathKey(target, platform)
  const match = Object.keys(entries).find((entry) => pathKey(entry, platform) === targetKey)
  return match === undefined ? undefined : entries[match]
}

/** Whether the path is a root: `/`, `C:\`, or a network share's top. */
export function isFilesystemRoot(target: string, platform: NodeJS.Platform = process.platform): boolean {
  if (!isAbsolutePath(target, platform)) return false
  return isSamePath(target, pathModuleOf(platform).parse(target).root, platform)
}

/** Absolute by the platform's own rule: on Windows `C:\x` is, and `C:x` (relative to a drive's folder) is not. */
export function isAbsolutePath(target: string, platform: NodeJS.Platform = process.platform): boolean {
  return pathModuleOf(platform).isAbsolute(target)
}

/**
 * A SQL expression that reads a stored path column as its key, for `=` and prefix tests against `pathKeyValue`. On
 * Windows it folds `\` and ASCII capitals, which is all SQLite's `lower` does; elsewhere it is the bare column, so the
 * statement and its index are what they were.
 */
export function pathKeySql(column: string, platform: NodeJS.Platform = process.platform): string {
  return isWindows(platform) ? `lower(replace(${column}, '${WINDOWS_SEPARATOR}', '${PORTABLE_SEPARATOR}'))` : column
}

/** The value `pathKeySql`'s expression is compared with: folded the same way, so the two always agree. */
export function pathKeyValue<Value extends string | null | undefined>(
  value: Value,
  platform: NodeJS.Platform = process.platform
): Value {
  if (!isWindows(platform) || typeof value !== 'string') return value
  return value
    .replaceAll(WINDOWS_SEPARATOR, PORTABLE_SEPARATOR)
    .replace(ASCII_CAPITAL, (capital) => capital.toLowerCase()) as Value
}
