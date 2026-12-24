// The Git Bash hook as `init` installs it (RFC §5): the template `shell/hook.gitbash` with its settings written in. It sits
// in the rc file's hook block, like the other bash hooks, and spools each command with builtins instead of starting
// Workscribe. Pure, so the block a user gets can be checked on any machine.
import { toMsysPath } from './spool/msys-path'

/** How often a shell may start a background import. */
export const DEFAULT_GIT_BASH_INGEST_SECONDS = 60
const MIN_INGEST_SECONDS = 5

const SETTING_TOKENS = {
  node: '__WORKSCRIBE_NODE__',
  script: '__WORKSCRIBE_SCRIPT__',
  spoolDirectory: '__WORKSCRIBE_SPOOL_DIR__',
  filtersFile: '__WORKSCRIBE_FILTERS_FILE__',
  pauseFlag: '__WORKSCRIBE_PAUSE_FLAG__',
  uninstalledFlag: '__WORKSCRIBE_UNINSTALLED_FLAG__',
} as const
const INGEST_SECONDS_TOKEN = '__WORKSCRIBE_INGEST_SECONDS__'
const ANY_TOKEN = /__WORKSCRIBE_[A-Z_]+__/

export interface GitBashHookSettings {
  /** The Node the hook starts for the background import, as a Windows path; null when the install can't be pinned */
  node: string | null
  /** The Workscribe script that Node runs; null with `node` */
  script: string | null
  spoolDirectory: string
  filtersFile: string
  pauseFlag: string
  /** The file `uninstall` leaves: while it is there a shell that is still open records nothing */
  uninstalledFlag: string
  ingestSeconds?: number
}

/** `text` as the inside of a single-quoted bash string. A line break or NUL is refused rather than written. */
export function bashLiteral(text: string): string {
  if (/[\r\n\0]/.test(text)) throw new Error('A Git Bash hook setting can not hold a line break')
  return text.replaceAll("'", "'\\''")
}

/** The hook block to write: the template with `settings` filled in, every path in the form Git Bash reads (`/c/…`). */
export function composeGitBashHook(template: string, settings: GitBashHookSettings): string {
  const ingestSeconds = Math.max(
    MIN_INGEST_SECONDS,
    Math.floor(settings.ingestSeconds ?? DEFAULT_GIT_BASH_INGEST_SECONDS)
  )
  if (!Number.isFinite(ingestSeconds)) throw new Error('The import interval is not a number')
  const replacements: [token: string, value: string][] = [
    [SETTING_TOKENS.node, settings.node === null ? '' : toMsysPath(settings.node)],
    [SETTING_TOKENS.script, settings.script === null ? '' : toMsysPath(settings.script)],
    [SETTING_TOKENS.spoolDirectory, toMsysPath(settings.spoolDirectory)],
    [SETTING_TOKENS.filtersFile, toMsysPath(settings.filtersFile)],
    [SETTING_TOKENS.pauseFlag, toMsysPath(settings.pauseFlag)],
    [SETTING_TOKENS.uninstalledFlag, toMsysPath(settings.uninstalledFlag)],
  ]
  // A function replaces, so a `$` in a path is never read as a replacement pattern
  const withSettings = replacements.reduce(
    (text, [token, value]) => text.replaceAll(token, () => bashLiteral(value)),
    template
  )
  const composed = withSettings.replaceAll(INGEST_SECONDS_TOKEN, String(ingestSeconds))
  const leftover = ANY_TOKEN.exec(composed)
  if (leftover) throw new Error(`The Git Bash hook template still holds ${leftover[0]}`)
  return composed
}
