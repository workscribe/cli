import path from 'path'
import os from 'os'
import fs from 'fs'
import { resolveStorage } from './data-dirs'

// Decided once per process: legacy installs keep ~/.workscribe, fresh ones use XDG, or the Known Folders on Windows (see
// data-dirs.ts)
const { dirs: dataDirs, alertsDir: ALERTS_DIR } = resolveStorage({
  homeDir: os.homedir(),
  env: process.env,
  exists: fs.existsSync,
})
const { dataDir: xdgDataDir, configDir: xdgConfigDir, stateDir: xdgStateDir } = dataDirs
// ALERTS_DIR is where alerts.pending lives: ~/.workscribe for the POSIX shell hooks, which look there without knowing the
// XDG paths, and the state folder on the Windows Known Folders, where the PowerShell hook is told its path

// All directories that must exist for Workscribe to function (deduplicated for legacy installs).
export const REQUIRED_DIRS: string[] = [...new Set([xdgDataDir, xdgConfigDir, xdgStateDir, ALERTS_DIR])]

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
// Content is irrelevant — its presence signals pending alerts.
export const ALERTS_PENDING_PATH = path.join(ALERTS_DIR, 'alerts.pending')
