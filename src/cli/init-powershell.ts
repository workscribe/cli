// The PowerShell part of `init`: write the hook file and put its block in each edition's profile (RFC §4.1). Everything
// it touches is passed in, so the step is tested against a temp folder and a fake shell.
import fs from 'fs'
import path from 'path'
import chalk from 'chalk'
import { log } from '../utils/logger'
import type { FoundPowerShell } from '../capture/powershell-profile'
import type { PowerShellHookSettings } from '../capture/powershell-hook'
import {
  composeInstalledHook,
  installIntoProfile,
  powerShellHookFileIn,
  writeHookFile,
  type ProfileFiles,
  type ProfileOutcome,
} from '../capture/powershell-install'
import { readProfile } from '../capture/profile-file'
import { installedBlockIn } from '../capture/shell-hook'
import type { PowerShellTarget } from '../capture/shell-targets'

const EDITION_LABELS: Record<string, string> = { pwsh: 'PowerShell 7', powershell: 'Windows PowerShell 5.1' }

export function printHookIntro(): void {
  log.plain('')
  log.plain(chalk.dim('  Workscribe adds a lightweight hook to your shell that captures each'))
  log.plain(chalk.dim('  command you run — the text, exit code, duration, and working directory.'))
  log.plain(chalk.dim('  It runs in the background and adds no latency to your terminal.'))
  log.plain(chalk.dim('  Credentials and secrets are redacted before anything is stored.'))
  log.plain('')
}

/** What happened to one edition's profile, in words. */
export function printProfileOutcome(outcome: ProfileOutcome): void {
  const label = EDITION_LABELS[outcome.target.name] ?? outcome.target.name
  const profile = outcome.target.rcFile
  switch (outcome.kind) {
    case 'installed':
      log.success(`${label} hook installed in ${profile}`)
      break
    case 'updated':
      log.success(`${label} hook updated in ${profile}`)
      break
    case 'moved':
      log.success(`${label} hook moved to the end of ${profile}, after ${outcome.promptTool}`)
      break
    case 'unchanged':
      log.info(`${label} hook up to date in ${profile}`)
      break
    case 'update-declined':
      log.info(`${label} hook update skipped`)
      break
    case 'blocked':
      log.warn(
        `${label} runs under the ${outcome.policy} execution policy, which would make its profile print an error at every start, so the hook was not added to ${profile}.`
      )
      log.plain(
        chalk.dim(
          `  Run ${chalk.cyan('Set-ExecutionPolicy -Scope CurrentUser RemoteSigned')} in ${label}, then workscribe init again`
        )
      )
      break
    case 'failed':
      log.warn(`Couldn't update ${profile}: ${outcome.reason}`)
      break
  }
}

export interface PowerShellStepDeps {
  find: (only: string | null) => FoundPowerShell
  confirmUpdate: (target: PowerShellTarget) => Promise<boolean>
  /** Where `hook.ps1` and `spool-crypto.ps1` are */
  templateDirectory: string
  /** The data folder; the hook file goes in its `shell` folder */
  dataFolder: string
  /** The pinned Workscribe script, or null when the install can't be pinned */
  binaryPath: string | null
  nodePath: string
  settings: Omit<PowerShellHookSettings, 'node' | 'script'>
  files?: ProfileFiles
}

/** Writes the hook file and puts its block in each PowerShell edition's profile. Returns the editions found. */
export async function installPowerShell(edition: string | null, deps: PowerShellStepDeps): Promise<PowerShellTarget[]> {
  const found = deps.find(edition)
  for (const name of found.unanswered) {
    log.warn(`Couldn't ask ${EDITION_LABELS[name] ?? name} for its profile, so it was skipped`)
  }
  if (found.targets.length === 0) {
    if (found.unanswered.length === 0) log.warn('Could not find PowerShell. Supported: pwsh (7) and powershell (5.1)')
    return []
  }

  const templateFile = path.join(deps.templateDirectory, 'hook.ps1')
  const cryptoFile = path.join(deps.templateDirectory, 'spool-crypto.ps1')
  if (!fs.existsSync(templateFile) || !fs.existsSync(cryptoFile)) {
    log.warn(`Hook template not found at ${templateFile}`)
    return found.targets
  }

  const hookFile = powerShellHookFileIn(deps.dataFolder)
  try {
    writeHookFile(
      hookFile,
      composeInstalledHook(
        { template: fs.readFileSync(templateFile, 'utf-8'), crypto: fs.readFileSync(cryptoFile, 'utf-8') },
        {
          ...deps.settings,
          node: deps.binaryPath ? deps.nodePath : null,
          script: deps.binaryPath,
        }
      )
    )
  } catch (error) {
    log.warn(`Couldn't write the PowerShell hook to ${hookFile}: ${(error as Error).message}`)
    return []
  }

  const isNew = (target: PowerShellTarget): boolean => {
    try {
      return installedBlockIn((deps.files?.read ?? readProfile)(target.rcFile)?.text ?? '') === null
    } catch {
      return true // installing says why it can't read it
    }
  }
  if (found.targets.some(isNew)) printHookIntro()
  for (const target of found.targets) {
    printProfileOutcome(
      await installIntoProfile({ target, hookFile, confirmUpdate: deps.confirmUpdate, files: deps.files })
    )
  }
  if (deps.settings.completions) log.info('Tab completion for workscribe is part of the hook')
  return found.targets
}
