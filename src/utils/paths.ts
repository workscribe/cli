import path from 'path'
import os from 'os'
import fs from 'fs'
import { resolveDataDirs } from './data-dirs'

// Decided once per process: legacy installs keep ~/.workscribe, fresh ones use XDG, or the Known Folders on Windows (see
// data-dirs.ts)
const {
  legacyDir,
  dataDir: xdgDataDir,
  configDir: xdgConfigDir,
  stateDir: xdgStateDir,
} = resolveDataDirs({ homeDir: os.homedir(), env: process.env, exists: fs.existsSync })
// ~/.workscribe: the folder the shell hooks know, whatever layout holds the data
export const LEGACY_DIR = legacyDir

// All directories that must exist for Workscribe to function (deduplicated for legacy installs).
export const REQUIRED_DIRS: string[] = [...new Set([xdgDataDir, xdgConfigDir, xdgStateDir, LEGACY_DIR])]

// The folders that hold the data, config and state: the ones OneDrive must not sync (`~/.workscribe` holds only the
// empty alerts signal unless it is the store itself)
export const STORE_DIRS: string[] = [...new Set([xdgDataDir, xdgConfigDir, xdgStateDir])]

export const WORKSCRIBE_DIR = xdgDataDir
export const DB_PATH = path.join(xdgDataDir, 'workscribe.db')
export const CONFIG_PATH = path.join(xdgConfigDir, 'config.json')
export const DEBUG_LOG_PATH = path.join(xdgStateDir, 'debug.log')
export const UPDATE_CHECK_PATH = path.join(xdgStateDir, 'update-check.json')
// The CLI version that last told the user their agent skill is out of date (src/skills/notice-told.ts) — its own file, so
// the update cache keeps the shape older CLIs on this machine read
export const SKILL_NOTICE_PATH = path.join(xdgStateDir, 'skill-notice.json')
export const EXPORTS_DIR = path.join(xdgDataDir, 'exports')
// Copies of the database taken before a data upgrade (src/db/jobs/backup.ts) — private, newest 3 kept
export const BACKUPS_DIR = path.join(xdgDataDir, 'backups')
export const PAUSE_FLAG_PATH = path.join(xdgStateDir, 'paused')
// Where the shells that spool a command instead of calling `_capture` (PowerShell, Git Bash) write it; imported by
// `_ingest` and before the commands that read (src/capture/spool/)
// The folders the shells that spool must not record, for the hook to read before it writes (src/capture/capture-filters.ts)
export const CAPTURE_FILTERS_PATH = path.join(xdgStateDir, 'capture-filters.json')
export const SPOOL_DIR = path.join(xdgStateDir, 'spool')
// Fixed at ~/.workscribe/alerts.pending on every OS, so the shell hooks (the bash hook on Windows too, under Git Bash)
// can check it without knowing where the data lives; the PowerShell hook ticket moves it together with that hook.
// Content is irrelevant — its presence signals pending alerts.
export const ALERTS_PENDING_PATH = path.join(LEGACY_DIR, 'alerts.pending')
