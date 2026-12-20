// Git Bash writes folders the MSYS way (`/c/Users/dev`); Windows, and everything that reads the journal, says `C:\Users\dev`.
// Only drive mounts convert: `/tmp` and `/usr` live wherever the Git for Windows install puts them, which only `cygpath`
// (a process) can say, so they are left as they are. Pure.

const DRIVE_MOUNT = /^\/([a-zA-Z])(?:\/(.*))?$/
const WINDOWS_DRIVE = /^([a-zA-Z]):(?:[\\/](.*))?$/

/** `/c/Users/dev` as `C:\Users\dev`; any other path, and any path off Windows, as it is. */
export function toWindowsPath(directory: string, platform: NodeJS.Platform = process.platform): string {
  if (platform !== 'win32') return directory
  const match = DRIVE_MOUNT.exec(directory)
  if (!match) return directory
  const rest = (match[2] ?? '').replaceAll('/', '\\')
  return `${match[1].toUpperCase()}:\\${rest}`
}

/** `C:\Users\dev` as `/c/Users/dev` (a UNC `\\host\share` as `//host/share`); a path that is already MSYS stays. */
export function toMsysPath(windowsPath: string): string {
  const drive = WINDOWS_DRIVE.exec(windowsPath)
  if (drive) {
    const rest = (drive[2] ?? '').replaceAll('\\', '/')
    return rest === '' ? `/${drive[1].toLowerCase()}` : `/${drive[1].toLowerCase()}/${rest}`
  }
  return windowsPath.replaceAll('\\', '/')
}
