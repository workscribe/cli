import { isWindows, pathModuleOf } from './path-key'

// Where Workscribe keeps its data, config and state (pure). Installs from before the XDG layout keep everything in
// ~/.workscribe; fresh ones follow the XDG Base Directory spec, and on Windows the Known Folders (RFC §7.1). ~/.workscribe
// exists in both — the alerts file lives there so shell hooks can find it — so a legacy install is known by its data,
// never by the folder.

const LEGACY_DIR_NAME = '.workscribe'
const APP_DIR_NAME = 'workscribe'
const WINDOWS_APP_DIR_NAME = 'Workscribe'
/** A legacy install has one of these in ~/.workscribe; an XDG install never writes them there. */
const DATABASE_FILE = 'workscribe.db'
const CONFIG_FILE = 'config.json'
const LEGACY_MARKERS = [DATABASE_FILE, CONFIG_FILE]

export interface DataDirsInput {
  homeDir: string
  env: Partial<Record<'XDG_DATA_HOME' | 'XDG_CONFIG_HOME' | 'XDG_STATE_HOME' | 'LOCALAPPDATA' | 'APPDATA', string>>
  exists: (filePath: string) => boolean
  /** Whose paths these are; the machine's own unless a test says otherwise. */
  platform?: NodeJS.Platform
}

export interface DataDirs {
  legacyDir: string
  dataDir: string
  configDir: string
  stateDir: string
}

export function resolveDataDirs({ homeDir, env, exists, platform = process.platform }: DataDirsInput): DataDirs {
  const pathModule = pathModuleOf(platform)
  const legacyDir = pathModule.join(homeDir, LEGACY_DIR_NAME)
  const isLegacy = LEGACY_MARKERS.some((marker) => exists(pathModule.join(legacyDir, marker)))
  if (isLegacy) return { legacyDir, dataDir: legacyDir, configDir: legacyDir, stateDir: legacyDir }
  // An empty XDG_*_HOME counts as unset, as the spec says — else the data would land in the current folder
  const xdgDir = (variable: keyof DataDirsInput['env'], fallback: string[]): string =>
    pathModule.join(env[variable] || pathModule.join(homeDir, ...fallback), APP_DIR_NAME)
  const xdgDirs = {
    legacyDir,
    dataDir: xdgDir('XDG_DATA_HOME', ['.local', 'share']),
    configDir: xdgDir('XDG_CONFIG_HOME', ['.config']),
    stateDir: xdgDir('XDG_STATE_HOME', ['.local', 'state']),
  }
  if (!isWindows(platform)) return xdgDirs
  // Windows used the XDG layout before it had its own (Git Bash users, mostly): whatever it left there is kept, with
  // its pause flag and exclusions, rather than a new empty store started beside it. Nothing writes these folders on
  // Windows any more, so one that exists is the old install's — even with no database or config in it, because `init`
  // made the folder first and a locked one can be left behind by an uninstall
  const hasXdgStore =
    [xdgDirs.dataDir, xdgDirs.configDir, xdgDirs.stateDir].some(exists) ||
    exists(pathModule.join(xdgDirs.dataDir, DATABASE_FILE)) ||
    exists(pathModule.join(xdgDirs.configDir, CONFIG_FILE))
  return hasXdgStore ? xdgDirs : windowsDirs(homeDir, env, legacyDir)
}

/** Local app data holds the data and state (it never roams or syncs); config is the one thing that may roam. */
function windowsDirs(homeDir: string, env: DataDirsInput['env'], legacyDir: string): DataDirs {
  const windowsPath = pathModuleOf('win32')
  const localDir = env.LOCALAPPDATA || windowsPath.join(homeDir, 'AppData', 'Local')
  const roamingDir = env.APPDATA || windowsPath.join(homeDir, 'AppData', 'Roaming')
  const dataDir = windowsPath.join(localDir, WINDOWS_APP_DIR_NAME)
  return { legacyDir, dataDir, configDir: windowsPath.join(roamingDir, WINDOWS_APP_DIR_NAME), stateDir: dataDir }
}

/**
 * The folder that holds `alerts.pending`. The POSIX shell hooks look for it at a fixed `~/.workscribe`; the PowerShell
 * hook gets its path written in at install, so on the Windows Known Folders it sits with the rest of the state. A
 * Windows store in the XDG layout (data and state in different folders) is used from Git Bash, whose hook looks in
 * `~/.workscribe`, so its alerts stay there.
 */
export function alertsDirOf(dirs: DataDirs, platform: NodeJS.Platform = process.platform): string {
  return isWindows(platform) && dirs.dataDir === dirs.stateDir ? dirs.stateDir : dirs.legacyDir
}
