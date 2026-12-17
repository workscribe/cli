import { Command } from 'commander'
import fs from 'fs'
import chalk from 'chalk'
import { getDb, getEventCount, getLastEvent, getRecentOtherRate } from '../db'
import { readConfig } from '../config'
import { log } from '../utils/logger'
import { formatDate, todayDate } from '../utils/format'
import { getEventsForDate } from '../db'
import { CAPTURE_FILTERS_PATH, PAUSE_FLAG_PATH, WORKSCRIBE_DIR } from '../utils/paths'
import { captureFiltersState } from '../capture/capture-filters'
import { describeSpoolLosses, readSpoolLosses } from '../capture/spool/losses'
import { debugLog } from '../utils/logger'
import type { WorkscribeConfig } from '../config'
import { getPendingAlerts } from '../db/alerts'
import { AI_HOOK_INTEGRATIONS } from '../capture/hooks'
import type { AIHookIntegration } from '../capture/hooks/types'
import { detectShell, shellHookHealth, type ShellTarget } from '../capture/shell-hook'
import {
  disabledNotePath,
  parseDisabledNote,
  powerShellHookProblems,
  readTextOrNull,
} from '../capture/powershell-hook-status'
import { spawnSync } from 'child_process'
import path from 'path'
import { detectAgents } from '../skills/detect'
import { formatAgentSkillLine } from '../skills/actions'
import { printLegacyAiNotice } from './notices'
import { getDataStatus } from './data-jobs'
import { currentRetentionStatus, retentionStatusLine } from './retention'
import type { DataStatus } from '../db/jobs/state'

// Labelled on the first agent's row only, like the other status sections
const AGENT_SKILL_LABEL = 'Agent skill'

function describeDataState(status: DataStatus): string {
  if (status.failed) {
    return `${chalk.red(`upgrade failed: ${status.failed.name}`)}  ${chalk.dim('(run: workscribe upgrade)')}`
  }
  if (status.failedChecks.length > 0) {
    return `${chalk.red(`upgrade check failed: ${status.failedChecks.join(', ')}`)}  ${chalk.dim('(run: workscribe bug-report)')}`
  }
  if (status.pending.length > 0) {
    const count = status.pending.length
    return `${chalk.yellow(`${count} upgrade${count === 1 ? '' : 's'} pending`)}  ${chalk.dim('(run: workscribe upgrade)')}`
  }
  return chalk.green('up to date')
}

/** The "Data" line: data jobs pending, failed or failing their check, unresolved rows, and the latest backup. */
export function formatDataLines(status: DataStatus): string[] {
  const lines = [`  Data         ${describeDataState(status)}`]
  const { unresolvedRows } = status
  if (unresolvedRows > 0) {
    lines.push(chalk.dim(`               ${unresolvedRows} row${unresolvedRows === 1 ? '' : 's'} left unresolved`))
  }
  if (status.latestBackup) lines.push(chalk.dim(`               backup: ${status.latestBackup}`))
  return lines
}

/** What `Get-ExecutionPolicy` says in the shell's own edition; null when PowerShell can't be asked. */
function executionPolicyOf(shellName: string): string | null {
  const executable = shellName === 'powershell' ? 'powershell.exe' : 'pwsh'
  const asked = spawnSync(executable, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', 'Get-ExecutionPolicy'], {
    encoding: 'utf-8',
    timeout: 5000,
  })
  return asked.status === 0 ? asked.stdout.trim() : null
}

/** What is wrong with the PowerShell hook: turned off, replaced by a prompt tool, blocked, or with nothing to import with. */
function printPowerShellHookWarnings(shell: ShellTarget): void {
  const problems = powerShellHookProblems({
    profileText: readTextOrNull(shell.rcFile),
    hookText: readTextOrNull(path.join(WORKSCRIBE_DIR, 'shell', 'hook.ps1')),
    disabledNote: parseDisabledNote(readTextOrNull(disabledNotePath(path.dirname(CAPTURE_FILTERS_PATH))) ?? ''),
    executionPolicy: executionPolicyOf(shell.name),
    exists: fs.existsSync,
  })
  for (const problem of problems) {
    log.plain('')
    log.plain(`  ${chalk.yellow('⚠')}  ${problem.message}`)
    log.plain(chalk.dim(`     ${problem.fix}`))
  }
}

/** An old shell hook (one that can drop terminal commands), or a leftover 0.2.1 Chronicle hook in the rc file. */
function printShellHookWarnings(): void {
  const shell = detectShell()
  if (!shell) return
  if (shell.name === 'pwsh' || shell.name === 'powershell') {
    printPowerShellHookWarnings(shell)
    return
  }
  const health = shellHookHealth(shell)
  if (health.isOutdated) {
    log.plain('')
    log.plain(`  ${chalk.yellow('⚠')}  Your ${shell.name} hook is from an older version.`)
    log.plain(chalk.dim('     Run workscribe init to update it, then open a new terminal'))
  }
  for (const missingPath of health.missingPaths) {
    log.plain('')
    log.plain(
      `  ${chalk.yellow('⚠')}  Your ${shell.name} hook runs ${missingPath}, which no longer exists — commands aren't being captured.`
    )
    log.plain(chalk.dim('     Run workscribe init to repair it'))
  }
  if (health.hasChronicleHook) {
    log.plain('')
    log.plain(`  ${chalk.yellow('⚠')}  An old Chronicle hook in ${shell.rcFile} errors at every prompt.`)
    log.plain(chalk.dim('     Run workscribe init to remove it'))
  }
}

/** What's wrong with an agent's installed hook, if anything: one warning with what to do about it. */
function printAgentHookWarning(integration: AIHookIntegration): void {
  const health = integration.checkHealth()
  const name = integration.displayName
  const warn = (message: string, fix: string): void => {
    log.plain('')
    log.plain(`  ${chalk.yellow('⚠')}  ${message}`)
    log.plain(chalk.dim(`     ${fix}`))
  }
  if (health.installed && !health.pinned) {
    warn(
      health.confirmedBroken
        ? `${name} hook is using an unpinned command and is failing right now — ${name} activity is not being captured.`
        : `${name} hook is using an unpinned command, which can silently break if your default Node version changes.`,
      'Run workscribe init to repair it'
    )
  } else if (health.installed && health.nodeMissing) {
    warn(
      `The Node.js version the ${name} hook uses is gone — ${name} activity is not being captured.`,
      'Run workscribe init to repair it'
    )
  } else if (health.installed && health.binaryMissing) {
    warn(
      `The Workscribe file the ${name} hook runs is gone — ${name} activity is not being captured.`,
      'Run workscribe init to repair it'
    )
  } else if (health.installed && !health.guarded) {
    warn(
      `${name} hook is from an older version — it will show errors in ${name} if Workscribe is ever removed.`,
      'Run workscribe init to update it'
    )
  }
}

/** What the spool lost, or null when nothing was or the database can't say. */
function spoolLossesLine(): string | null {
  try {
    return describeSpoolLosses(readSpoolLosses(getDb()))
  } catch (error) {
    debugLog('status', error)
    return null
  }
}

/**
 * The capture-filters file is what a spooling shell reads to skip excluded folders, so one that differs from the
 * configuration (edited by hand), or that can't be understood, records what it shouldn't. A missing file is not told:
 * nothing reads it until a hook is installed, and installing one (`init`) writes it.
 */
function printCaptureFiltersWarning(config: WorkscribeConfig): void {
  const state = captureFiltersState(config.capture.excludePaths)
  if (state === 'missing' || state === 'current') return
  const problem = state === 'unreadable' ? "can't be read" : 'are out of date'
  log.plain('')
  log.plain(`  ${chalk.yellow('⚠')}  The excluded folders a PowerShell or Git Bash hook reads ${problem}.`)
  log.plain(chalk.dim('     Run workscribe init to write them again'))
}

export function registerStatus(program: Command): void {
  program
    .command('status')
    .description('Show capture status and event counts')
    .action(() => {
      const config = readConfig()
      printLegacyAiNotice(config)
      const total = getEventCount()
      const todayEvents = getEventsForDate(todayDate())
      const last = getLastEvent()
      const isPaused = fs.existsSync(PAUSE_FLAG_PATH)

      log.plain('')
      log.plain(chalk.bold('  Workscribe Status'))
      log.plain('')

      if (isPaused) {
        log.plain(`  Capture      ${chalk.yellow('paused')}  ${chalk.dim('(run: workscribe resume)')}`)
      } else {
        log.plain(`  Capture      ${chalk.green('active')}`)
      }

      const [firstExcluded, ...otherExcluded] = config.capture.excludePaths ?? []
      if (firstExcluded) {
        log.plain(`  Excluded     ${firstExcluded}`)
        for (const excludedPath of otherExcluded) log.plain(`               ${excludedPath}`)
      }

      const spoolLosses = spoolLossesLine()
      if (spoolLosses) log.plain(`  Spool        ${chalk.yellow(spoolLosses)}`)

      log.plain(`  Events today ${chalk.cyan(String(todayEvents.length))}`)
      log.plain(`  Events total ${chalk.cyan(String(total))}`)

      if (last) {
        log.plain(`  Last event   ${formatDate(last.captured_at)}  ${chalk.dim(last.command.slice(0, 60))}`)
      }

      log.plain('')
      const agents = detectAgents()
      const skillHint = agents.length > 0 ? ' · AI-written ones via the agent skill below' : ''
      log.plain(`  Summaries    ${chalk.cyan('template')} ${chalk.dim(`(offline)${skillHint}`)}`)

      log.plain(retentionStatusLine(currentRetentionStatus()))
      for (const line of formatDataLines(getDataStatus())) log.plain(line)

      agents.forEach((agent, index) => {
        const label = index === 0 ? AGENT_SKILL_LABEL : ''
        log.plain(`  ${label.padEnd(AGENT_SKILL_LABEL.length)}  ${formatAgentSkillLine(agent)}`)
      })

      const pendingAlerts = getPendingAlerts()
      if (pendingAlerts.length > 0) {
        log.plain('')
        log.plain(
          `  ${chalk.yellow('!')}  ${chalk.yellow(String(pendingAlerts.length))} pending security alert${pendingAlerts.length === 1 ? '' : 's'}` +
            chalk.dim('  (run: workscribe alerts)')
        )
      }

      printShellHookWarnings()
      printCaptureFiltersWarning(config)

      for (const integration of Object.values(AI_HOOK_INTEGRATIONS)) printAgentHookWarning(integration)

      const { total: weekTotal, otherCount } = getRecentOtherRate(7)
      if (weekTotal > 0) {
        const otherPct = Math.round((otherCount / weekTotal) * 100)
        if (otherPct >= 25) {
          log.plain('')
          log.plain(
            `  ${chalk.yellow('⚠')}  ${otherCount} of ${weekTotal} events (${otherPct}%) are uncategorised this week.`
          )
          log.plain(chalk.dim('     Run workscribe events to see which commands were captured'))
        }
      }

      log.plain('')
    })
}
