// The PowerShell hook as `init` installs it (RFC §4.1): the template `shell/hook.ps1` with its settings written in and
// `shell/spool-crypto.ps1` placed inside, so the one file is all a profile sources. Pure, so the file a user gets can be
// checked on any machine.

import { powerShellLiteral } from '../utils/powershell-literal'

/** Where each setting goes in the template. */
const SETTING_TOKENS = {
  node: '__WORKSCRIBE_NODE__',
  script: '__WORKSCRIBE_SCRIPT__',
  spoolDirectory: '__WORKSCRIBE_SPOOL_DIR__',
  filtersFile: '__WORKSCRIBE_FILTERS_FILE__',
  pauseFlag: '__WORKSCRIBE_PAUSE_FLAG__',
  uninstalledFlag: '__WORKSCRIBE_UNINSTALLED_FLAG__',
  alertsFile: '__WORKSCRIBE_ALERTS_FILE__',
  stateDirectory: '__WORKSCRIBE_STATE_DIR__',
} as const
const INGEST_SECONDS_TOKEN = '__WORKSCRIBE_INGEST_SECONDS__'
const CRYPTO_TOKEN = '# __WORKSCRIBE_CRYPTO__'
const COMPLETIONS_TOKEN = '# __WORKSCRIBE_COMPLETIONS__'
const ANY_TOKEN = /__WORKSCRIBE_[A-Z_]+__/

/** How often a shell may start a background import. */
export const DEFAULT_INGEST_SECONDS = 60
const MIN_INGEST_SECONDS = 5

export interface PowerShellHookSettings {
  /** The Node the hook starts for the background import; null when the install can't be pinned, and nothing starts */
  node: string | null
  /** The Workscribe script that Node runs; null with `node` */
  script: string | null
  spoolDirectory: string
  filtersFile: string
  pauseFlag: string
  /** The file `uninstall` leaves: while it is there a shell that is still open records nothing */
  uninstalledFlag: string
  alertsFile: string
  /** Where the hook leaves its note when it turns itself off (`hook-disabled.json`) */
  stateDirectory: string
  ingestSeconds?: number
  /** The tab-completion script (`powerShellCompletion`), code placed as it is; none registers none */
  completions?: string
}

/** The hook file to write: the template with `settings` and the encrypt function filled in. */
export function composePowerShellHook(template: string, crypto: string, settings: PowerShellHookSettings): string {
  const ingestSeconds = Math.max(MIN_INGEST_SECONDS, Math.floor(settings.ingestSeconds ?? DEFAULT_INGEST_SECONDS))
  if (!Number.isFinite(ingestSeconds)) throw new Error('The import interval is not a number')
  const values: Record<keyof typeof SETTING_TOKENS, string> = {
    node: settings.node ?? '',
    script: settings.script ?? '',
    spoolDirectory: settings.spoolDirectory,
    filtersFile: settings.filtersFile,
    pauseFlag: settings.pauseFlag,
    uninstalledFlag: settings.uninstalledFlag,
    alertsFile: settings.alertsFile,
    stateDirectory: settings.stateDirectory,
  }
  // A function replaces, so a `$` in a path is never read as a replacement pattern
  let composed = template.replace(CRYPTO_TOKEN, () => crypto.trimEnd())
  for (const name of Object.keys(SETTING_TOKENS) as (keyof typeof SETTING_TOKENS)[]) {
    composed = composed.replaceAll(SETTING_TOKENS[name], () => powerShellLiteral(values[name]))
  }
  composed = composed.replaceAll(INGEST_SECONDS_TOKEN, String(ingestSeconds))
  // The completions token is the template's own, so it isn't a leftover; it is filled last, below
  const leftover = ANY_TOKEN.exec(composed.replace(COMPLETIONS_TOKEN, ''))
  if (leftover) throw new Error(`The PowerShell hook template still holds ${leftover[0]}`)
  // Code, not a setting, so not quoted; put in after the check, which is about the template's own tokens
  return composed.replace(COMPLETIONS_TOKEN, () => (settings.completions ?? '').trimEnd())
}
