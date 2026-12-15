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
  // Windows used the XDG layout before it had its own (Git Bash users, mostly). A store there is kept, with its pause
  // flag and exclusions, rather than a new empty one started beside it; so is a store already in the Known Folders
  // against a bare XDG folder an older build left. A folder with nothing in it is the old install's too when the Known
  // Folders hold nothing: `init` made it first, and a locked uninstall can leave just that
  const knownDirs = windowsDirs(homeDir, env, legacyDir)
  const hasStore = (dirs: DataDirs): boolean =>
    exists(pathModule.join(dirs.dataDir, DATABASE_FILE)) || exists(pathModule.join(dirs.configDir, CONFIG_FILE))
  if (hasStore(xdgDirs)) return xdgDirs
  if (hasStore(knownDirs)) return knownDirs
  return [xdgDirs.dataDir, xdgDirs.configDir, xdgDirs.stateDir].some(exists) ? xdgDirs : knownDirs
}

/** Local app data holds the data and state (it never roams or syncs); config is the one thing that may roam. */
function windowsDirs(homeDir: string, env: DataDirsInput['env'], legacyDir: string): DataDirs {
  const windowsPath = pathModuleOf('win32')
  const localDir = env.LOCALAPPDATA || windowsPath.join(homeDir, 'AppData', 'Local')
  const roamingDir = env.APPDATA || windowsPath.join(homeDir, 'AppData', 'Roaming')
  const dataDir = windowsPath.join(localDir, WINDOWS_APP_DIR_NAME)
  return { legacyDir, dataDir, configDir: windowsPath.join(roamingDir, WINDOWS_APP_DIR_NAME), stateDir: dataDir }
}
