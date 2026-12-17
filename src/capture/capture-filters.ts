// The folders a shell that spools must not record (RFC §3.3, D3). The PowerShell and Git Bash hooks write a line to disk
// before Node ever sees it, so `capture.excludePaths` has to reach them as a file they can read without Node:
// `<stateDir>/capture-filters.json`, rewritten whenever the configuration is, so it never differs from it.
import fs from 'fs'
import os from 'os'
import path from 'path'
import { renameWithRetry } from '../utils/locked-files'
import { CAPTURE_FILTERS_PATH } from '../utils/paths'
import { isAbsolutePath, pathKey } from '../utils/path-key'
import { ensurePrivateDirectory } from '../utils/private-directory'
import { debugLog } from '../utils/logger'
import { expandHome } from './excluded-paths'

export const CAPTURE_FILTERS_VERSION = 1

export interface CaptureFilters {
  version: typeof CAPTURE_FILTERS_VERSION
  /** `capture.excludePaths` as stored */
  excludePaths: string[]
  /**
   * What a hook compares a folder with: each absolute entry, `~` expanded, as `pathKey(…, 'win32')` writes it (`/` for the
   * separator, no trailing one, case folded). A hook folds its folder the same way and skips the command when the
   * folder is a prefix or starts with `prefix + '/'`.
   */
  prefixes: string[]
}

function entriesOf(excludePaths: unknown): string[] {
  // A config edited by hand may hold anything where the list goes
  return Array.isArray(excludePaths)
    ? excludePaths.filter((entry): entry is string => typeof entry === 'string' && entry.trim() !== '')
    : []
}

/** The file's content for a list of excluded folders. Pure. */
export function buildCaptureFilters(
  excludePaths: unknown,
  homeDirectory: string = os.homedir(),
  platform: NodeJS.Platform = process.platform
): CaptureFilters {
  const entries = entriesOf(excludePaths)
  const prefixes = entries
    .map((entry) => expandHome(entry.trim(), homeDirectory, platform))
    // A relative entry means nothing to a hook, which doesn't know where it would be read from
    .filter((expanded) => isAbsolutePath(expanded, platform))
    .map((expanded) => pathKey(expanded, 'win32'))
  return { version: CAPTURE_FILTERS_VERSION, excludePaths: entries, prefixes: [...new Set(prefixes)] }
}

/** What the file holds now; null when it is missing, unreadable or not a version 1 file. */
export function readCaptureFilters(filePath: string = CAPTURE_FILTERS_PATH): CaptureFilters | null {
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf-8')) as Partial<CaptureFilters>
    const isStrings = (value: unknown): value is string[] =>
      Array.isArray(value) && value.every((entry) => typeof entry === 'string')
    if (parsed.version !== CAPTURE_FILTERS_VERSION || !isStrings(parsed.excludePaths) || !isStrings(parsed.prefixes)) {
      return null
    }
    return { version: CAPTURE_FILTERS_VERSION, excludePaths: parsed.excludePaths, prefixes: parsed.prefixes }
  } catch {
    return null
  }
}

export interface CaptureFiltersOptions {
  filePath?: string
  homeDirectory?: string
  platform?: NodeJS.Platform
}

export type CaptureFiltersState = 'missing' | 'current' | 'stale' | 'unreadable'

/** What `status` tells apart: no file, a file that matches, one that differs, and one that can't be understood. */
export function captureFiltersState(excludePaths: unknown, options: CaptureFiltersOptions = {}): CaptureFiltersState {
  const filePath = options.filePath ?? CAPTURE_FILTERS_PATH
  if (!fs.existsSync(filePath)) return 'missing'
  const stored = readCaptureFilters(filePath)
  if (stored === null) return 'unreadable'
  const wanted = buildCaptureFilters(excludePaths, options.homeDirectory, options.platform)
  return JSON.stringify(stored) === JSON.stringify(wanted) ? 'current' : 'stale'
}

/** Whether the file says what the configuration says. */
export function isCaptureFiltersCurrent(excludePaths: unknown, options: CaptureFiltersOptions = {}): boolean {
  const stored = readCaptureFilters(options.filePath)
  if (stored === null) return false
  const wanted = buildCaptureFilters(excludePaths, options.homeDirectory, options.platform)
  return JSON.stringify(stored) === JSON.stringify(wanted)
}

/**
 * Writes the file for the configuration's excluded folders: beside it and renamed over it, so a hook reading while it is
 * saved sees the old file or the new one, never half of one. True when the file is right afterwards; it never throws, as
 * a configuration change must not fail because a hook's file couldn't be written (`status` says when it differs).
 */
export function syncCaptureFilters(excludePaths: unknown, options: CaptureFiltersOptions = {}): boolean {
  try {
    const filePath = options.filePath ?? CAPTURE_FILTERS_PATH
    if (isCaptureFiltersCurrent(excludePaths, { ...options, filePath })) return true
    const filters = buildCaptureFilters(excludePaths, options.homeDirectory, options.platform)
    ensurePrivateDirectory(path.dirname(filePath))
    const temporaryPath = `${filePath}.${process.pid}.tmp`
    fs.writeFileSync(temporaryPath, JSON.stringify(filters, null, 2), { encoding: 'utf-8', mode: 0o600 })
    renameWithRetry(temporaryPath, filePath)
    return true
  } catch (error) {
    debugLog('capture-filters', error)
    return false
  }
}
