import { Command } from 'commander'
import fs from 'fs'
import path from 'path'
import os from 'os'
import prompts from 'prompts'
import chalk from 'chalk'
import { WORKSCRIBE_DIR, REQUIRED_DIRS, LEGACY_DIR } from '../utils/paths'
import {
  isHookInstalled,
  removeChronicleHook,
  removeCompletions,
  removeFishCompletions,
  removeHook,
} from '../capture/shell-hook'
import { findPowerShellTargets } from '../capture/powershell-profile'
import { powerShellHookFileIn, removeFromProfile, removeHookFile } from '../capture/powershell-install'
import { AI_HOOK_INTEGRATIONS } from '../capture/hooks'
import { log } from '../utils/logger'
import { removalCommand, removeFolder } from '../utils/locked-files'
import { errorMessage } from '../utils/error-message'
import { markUninstalled } from '../utils/uninstalled'
import { SKILL_AGENTS } from '../skills/agents'
import { removeSkills } from '../skills/actions'

// The rc files `init` may have added a completions block to — checked on their own, since a file can have the
// completions block without the hook block
function completionRcFiles(): string[] {
  return ['.zshrc', '.bashrc', '.bash_profile'].map((file) => path.join(os.homedir(), file))
}

const CHRONICLE_RC_FILES = ['.zshrc', '.bashrc']

/** Removes everything else `init` adds to your shell and tools: completions and each coding agent's session hook. */
function removeCompletionsAndToolHooks(): void {
  for (const rcFile of completionRcFiles()) {
    if (removeCompletions(rcFile)) log.success(`Shell completions removed from ${rcFile}`)
  }
  // 0.2.1's `chronicle init` wrote only these two
  for (const rcFile of CHRONICLE_RC_FILES.map((file) => path.join(os.homedir(), file))) {
    if (removeChronicleHook(rcFile)) log.success(`Old Chronicle hook removed from ${rcFile}`)
  }
  if (removeFishCompletions()) log.success('Fish completions removed')

  // Not only when the agent is on PATH — someone who removed it can still have the hook in its settings
  for (const integration of Object.values(AI_HOOK_INTEGRATIONS)) {
    const outcome = integration.uninstall()
    if (outcome === 'removed') {
      log.success(`${integration.displayName} session hook removed from ${integration.settingsPath}`)
    }
    if (outcome === 'unreadable') {
      log.warn(
        `Couldn't read ${integration.settingsPath}, so the ${integration.displayName} session hook was left in place. Fix the file's JSON, then run: workscribe uninstall --hooks-only`
      )
    }
  }
}

function detectShellRcFiles(): { name: string; rcFile: string }[] {
  const candidates = [
    { name: 'zsh', rcFile: path.join(os.homedir(), '.zshrc') },
    { name: 'bash', rcFile: path.join(os.homedir(), '.bashrc') },
    { name: 'bash', rcFile: path.join(os.homedir(), '.bash_profile') },
    { name: 'fish', rcFile: path.join(os.homedir(), '.config', 'fish', 'conf.d', 'workscribe.fish') },
  ]
  return candidates.filter((candidate) => fs.existsSync(candidate.rcFile) && isHookInstalled(candidate.rcFile))
}

/**
 * Takes the Workscribe block out of each PowerShell edition's profile and deletes the hook file it sourced. Editions
 * that are gone have nothing to remove: the block checks the file is there, so a leftover one is silent.
 */
function removePowerShellHooks(captureStopped: boolean): boolean {
  if (process.platform !== 'win32') return false
  let removedAny = false
  for (const target of findPowerShellTargets().targets) {
    const outcome = removeFromProfile(target)
    if (outcome.kind === 'removed') {
      removedAny = true
      log.success(`PowerShell hook removed from ${target.rcFile}`)
    } else if (outcome.kind === 'failed') {
      log.warn(`Couldn't remove the PowerShell hook from ${target.rcFile}: ${outcome.reason}`)
    }
  }
  const hookFile = powerShellHookFileIn(WORKSCRIBE_DIR)
  try {
    if (removeHookFile(hookFile)) removedAny = true
  } catch (error) {
    log.warn(`Couldn't delete ${hookFile}: ${errorMessage(error)}`)
  }
  if (removedAny) {
    // Never "stopped": a hook from before the marker goes on writing, and so does every hook when there is no marker
    const advice = captureStopped
      ? 'Close PowerShell windows that are already open: one with an older hook can still write to the spool folder'
      : 'PowerShell windows that are already open keep capturing until you close them'
    log.plain(`  ${chalk.dim(advice)}`)
  }
  return removedAny
}

/** Turns capture off for shells, agents and editors that are already running and keep the hooks they loaded. */
function stopRunningCapture(): boolean {
  try {
    markUninstalled()
    return true
  } catch (error) {
    process.exitCode = 1
    log.warn(
      `Couldn't turn capture off for what is already running (${errorMessage(error)}): close open terminals, coding agents and editors`
    )
    return false
  }
}

/** Deletes one data folder; one that stays locked is reported with how to remove it, and the rest still go. */
function deleteDataFolder(directory: string): boolean {
  try {
    removeFolder(directory)
    log.success(`Deleted ${directory}`)
    return true
  } catch (error) {
    log.warn(
      `Couldn't delete ${directory} (${errorMessage(error)}). An editor, terminal, coding agent or antivirus may have a file ` +
        `in it open: close them, then run: ${removalCommand(directory)}`
    )
    process.exitCode = 1
    return false
  }
}

/**
 * `~/.workscribe` goes first and, if it stays, so do the rest: the data folders are what tell the next run which store
 * this is, so a retry must find them still there and delete the same one.
 */
function deleteDataFolders(directories: string[], alertsDirectory: string): void {
  const ordered = [...directories].sort(
    (first, second) => Number(second === alertsDirectory) - Number(first === alertsDirectory)
  )
  for (const directory of ordered) {
    const deleted = deleteDataFolder(directory)
    if (!deleted && directory === alertsDirectory) {
      log.warn('The other Workscribe folders were left in place so that running uninstall again finds the same data.')
      return
    }
  }
}

/**
 * How to drop the removed hook from a shell that is already open. bash keeps its `DEBUG` trap and `PROMPT_COMMAND`
 * whatever is sourced or unset, and unsetting the functions they name errors at every prompt, so it takes a new one.
 */
function logHowToUnload(name: string, rcFile: string): void {
  if (name === 'bash') {
    log.plain(`  ${chalk.dim('Open a new terminal to take effect')}`)
    return
  }
  log.plain(`  ${chalk.dim(`Run: source ${rcFile}`)}  (or restart your terminal to take effect)`)
  log.plain(`  ${chalk.dim('unfunction _workscribe_preexec _workscribe_precmd')}`)
}

export function registerUninstall(program: Command): void {
  program
    .command('uninstall')
    .description(
      'Remove shell hooks, completions, the Claude Code hook and the agent skill; optionally delete all data'
    )
    .option(
      '--hooks-only',
      'remove shell hooks, completions and the Claude Code hook only — keep the agent skill and skip the data prompt'
    )
    .action(async (options) => {
      log.plain(chalk.bold('\n  Workscribe — Uninstall\n'))

      // First, so nothing already running captures while the rest is removed
      const captureStopped = stopRunningCapture()

      // 1. Remove shell hooks from any rc files that have them
      const hooked = detectShellRcFiles()
      if (hooked.length === 0) {
        log.info('No shell hooks found')
      } else {
        for (const { name, rcFile } of hooked) {
          if (name === 'fish') {
            // The conf.d file is ours entirely — delete it rather than leaving an empty file
            fs.unlinkSync(rcFile)
            log.success(`Shell hook removed: ${rcFile}`)
            log.plain(`  ${chalk.dim('Restart your terminal to take effect')}`)
          } else {
            removeHook(rcFile)
            log.success(`Shell hook removed from ${rcFile}`)
            logHowToUnload(name, rcFile)
          }
        }
      }

      removePowerShellHooks(captureStopped)
      removeCompletionsAndToolHooks()

      // Agent skills are only removed on a full uninstall: `--hooks-only` is for clearing what runs in your
      // shell and tools, and the skill is something you chose to install into your coding agents
      if (options.hooksOnly) return

      removeSkills(SKILL_AGENTS, { reportMissing: false })

      // 2. Optionally delete all Workscribe data directories
      const existingDirs = [...new Set(REQUIRED_DIRS)].filter((dir) => fs.existsSync(dir))

      if (existingDirs.length > 0) {
        log.plain('')
        const { deleteData } = await prompts({
          type: 'confirm',
          name: 'deleteData',
          message: `Delete all Workscribe data in ${WORKSCRIBE_DIR}? (database, config, exports, backups)`,
          initial: false,
        })

        if (deleteData) {
          deleteDataFolders(existingDirs, LEGACY_DIR)
        } else {
          log.info(`Data kept at ${WORKSCRIBE_DIR}`)
        }
        // Again, whatever was answered: an init run while the question waited would have turned capture back on
        stopRunningCapture()
      }

      log.plain('')
      log.plain(`  ${chalk.dim('npm uninstall -g @workscribe/cli')}  — then remove the CLI itself`)
      log.plain('')
    })
}
