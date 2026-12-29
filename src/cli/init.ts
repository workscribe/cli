import { Command } from 'commander'
import fs from 'fs'
import path from 'path'
import prompts from 'prompts'
import chalk from 'chalk'
import {
  ALERTS_PENDING_PATH,
  CAPTURE_FILTERS_PATH,
  CONFIG_PATH,
  PAUSE_FLAG_PATH,
  REQUIRED_DIRS,
  SPOOL_DIR,
  STORE_DIRS,
  WORKSCRIBE_DIR,
} from '../utils/paths'
import { isInOneDrive, isNamedLikeOneDrive, ONEDRIVE_ROOT_VARIABLES } from '../utils/onedrive'
import { canonicalPath } from '../capture/excluded-paths'
import { fail } from './fail'
import { readConfig, writeConfig, WorkscribeConfig } from '../config'
import { syncCaptureFilters } from '../capture/capture-filters'
import { getDb } from '../db'
import { log } from '../utils/logger'
import { errorMessage } from '../utils/error-message'
import { clearUninstalled, readUninstallMark, uninstalledFlagPath, type UninstallMark } from '../utils/uninstalled'
import { discardSpoolFiles, nodeSpoolFileSystem } from '../capture/spool/files'
import { loadAIToolRegistry } from '../config/registry'
import { DEFAULT_RETENTION_DAYS } from '../config/retention'
import {
  detectShell,
  hasChronicleHook,
  removeChronicleHook,
  isHookInstalled,
  isHookOutdated,
  installHook,
  updateHook,
  isCompletionsInstalled,
  installCompletions,
  isCompletionsOutdated,
  updateCompletions,
  type ShellTarget,
  writeCompletionScript,
  resolveWorkscribeBinary,
  injectBinaryPath,
} from '../capture/shell-hook'
import { chooseShell, isGitBash, isPowerShellName } from '../capture/shell-targets'
import { composeGitBashHook } from '../capture/gitbash-hook'
import { findPowerShellTargets } from '../capture/powershell-profile'
import { installPowerShell, printHookIntro } from './init-powershell'
import { AI_HOOK_INTEGRATIONS } from '../capture/hooks'
import type { AIHookIntegration } from '../capture/hooks/types'
import { getCompletionTree, getPublicCommands, powerShellCompletion } from './completions'
import { detectAgents } from '../skills/detect'
import { readInstallState } from '../skills/installer'
import { resolvePackagedSkillDir } from '../skills/package-path'
import { describeInstallOutcome, reasonOf } from '../skills/report'
import { groupBySkillsFolder, outcomeWithoutPrompt } from '../skills/state'
import { describeTarget, installIntoFolder, printMessage } from '../skills/actions'
import { offerLegacyAiCleanup } from './legacy-ai-cleanup'
import type { SkillsFolderGroup } from '../skills/types'

declare const __WORKSCRIBE_VERSION__: string

type Shell = ShellTarget

const TOTAL_STEPS = 5

function step(current: number, total: number, label: string): void {
  log.plain(chalk.bold(`\n  [${current}/${total}] ${label}`))
}

/** The environment with each OneDrive root spelled as the file system does, so a root given through a link still matches. */
function withCanonicalOneDriveRoots(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const canonical = { ...env }
  for (const variable of ONEDRIVE_ROOT_VARIABLES) {
    if (env[variable]) canonical[variable] = canonicalPath(env[variable])
  }
  return canonical
}

// ── Step 1: Data directories ──────────────────────────────────────────────
function runDataDirectoriesStep(): void {
  step(1, TOTAL_STEPS, 'Creating data directories')

  const oneDriveEnvironment = withCanonicalOneDriveRoots(process.env)
  const syncedDir = STORE_DIRS.find((dir) =>
    [dir, canonicalPath(dir)].some((spelling) => isInOneDrive(spelling, oneDriveEnvironment))
  )
  if (syncedDir) {
    fail(
      `${syncedDir} is inside OneDrive, which syncs and copies your data. Move your profile's app data out of OneDrive, then run init again.`
    )
  }

  const namedLikeOneDrive = STORE_DIRS.find((dir) =>
    [dir, canonicalPath(dir)].some((spelling) => isNamedLikeOneDrive(spelling))
  )
  if (namedLikeOneDrive) {
    log.warn(
      `${namedLikeOneDrive} has a folder named OneDrive above it. If OneDrive syncs it, your data is copied there: move your profile's app data out of it.`
    )
  }

  for (const dir of REQUIRED_DIRS) {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
      log.success(`Created ${dir}`)
    } else {
      try {
        fs.chmodSync(dir, 0o700)
      } catch {
        /* ignore */
      }
      log.info(`${dir} already exists`)
    }
  }
}

// ── Step 2: Database ──────────────────────────────────────────────────────
async function initDatabaseAndConfig(): Promise<WorkscribeConfig> {
  step(2, TOTAL_STEPS, 'Initialising database')
  const config = readConfig()
  getDb()
  log.success('Database ready')
  return offerLegacyAiCleanup(config)
}

/** Turns capture back on after an uninstall; when that isn't safe it stays off and `init` stops. */
function resumeCapture(markAtStart: UninstallMark | null, areFiltersPublished: boolean): void {
  const mark = readUninstallMark()
  if (!mark) return
  if (mark.token !== markAtStart?.token) {
    fail('Workscribe was uninstalled while init was running, so capture stays off. Run init again to set it up.')
  }
  if (!areFiltersPublished) {
    fail(
      `Couldn't write ${CAPTURE_FILTERS_PATH}, which tells open shells the excluded folders, so capture stays off. Make it writable, then run init again.`
    )
  }
  try {
    discardSpoolFiles(nodeSpoolFileSystem, SPOOL_DIR, mark.uninstalledAtMs)
  } catch (error) {
    fail(
      `Couldn't delete what was written to ${SPOOL_DIR} since the uninstall (${errorMessage(error)}), so capture stays off. Close open terminals, then run init again.`
    )
  }
  clearUninstalled()
  // A hook too old to see the marker may have written between the listing above and the marker going: one more sweep.
  // Capture is on by now, so a failure here is only told
  try {
    discardSpoolFiles(nodeSpoolFileSystem, SPOOL_DIR, mark.uninstalledAtMs)
  } catch (error) {
    log.warn(
      `Couldn't delete a file written to ${SPOOL_DIR} as init ran (${errorMessage(error)}). Close open terminals.`
    )
  }
}

/** 0.2.1, before the rename to Workscribe, wrote a `chronicle` hook that nothing removes and that errors at every prompt. */
async function offerChronicleCleanup(shell: Shell): Promise<void> {
  if (!hasChronicleHook(shell.rcFile)) return
  const { removeChronicle } = await prompts({
    type: 'confirm',
    name: 'removeChronicle',
    message: `An old Chronicle hook in ${shell.rcFile} errors at every prompt. Remove it?`,
    initial: true,
  })
  if (!removeChronicle) {
    log.info('Chronicle hook left in place')
    return
  }
  removeChronicleHook(shell.rcFile)
  log.success(`Removed the old Chronicle hook from ${shell.rcFile}`)
}

// ── Step 3: Shell hook + completions ──────────────────────────────────────
async function runPowerShellStep(edition: string | null, program: Command): Promise<Shell[]> {
  return installPowerShell(edition, {
    find: (only) => findPowerShellTargets({ only }),
    confirmUpdate: async (target) =>
      (
        await prompts({
          type: 'confirm',
          name: 'update',
          message: `PowerShell hook in ${target.rcFile} is outdated. Update?`,
          initial: true,
        })
      ).update === true,
    templateDirectory: path.join(__dirname, '..', 'shell'),
    dataFolder: WORKSCRIBE_DIR,
    binaryPath: resolveWorkscribeBinary(),
    nodePath: process.execPath,
    settings: {
      spoolDirectory: SPOOL_DIR,
      filtersFile: CAPTURE_FILTERS_PATH,
      pauseFlag: PAUSE_FLAG_PATH,
      uninstalledFlag: uninstalledFlagPath(),
      alertsFile: ALERTS_PENDING_PATH,
      stateDirectory: path.dirname(CAPTURE_FILTERS_PATH),
      completions: powerShellCompletion(getCompletionTree(program)),
    },
  })
}

async function runShellHookStep(program: Command, requested: string | null): Promise<Shell[]> {
  step(3, TOTAL_STEPS, 'Installing shell hook')

  const choice = chooseShell({ platform: process.platform, env: process.env, requested })
  if (choice.error) fail(choice.error)
  if (choice.powerShell) return runPowerShellStep(choice.edition, program)

  const shell = requested ? choice.posix : detectShell()
  if (!shell) {
    log.warn('Could not detect shell. Supported: zsh, bash, fish')
    log.plain(
      `  Manually add the hook from: ${chalk.cyan('shell/hook.zsh')}, ${chalk.cyan('shell/hook.bash')}, or ${chalk.cyan('shell/hook.fish')}`
    )
    return []
  }
  return (await installPosixHook(shell, program)) ? [shell] : []
}

/** The block to write: on Windows, Git Bash's spooling hook with its settings; elsewhere the shell's template, pinned. */
function hookFor(shell: Shell, template: string, binaryPath: string | null): string {
  if (!isGitBash(shell.name)) return binaryPath ? injectBinaryPath(template, binaryPath, process.execPath) : template
  return composeGitBashHook(template, {
    node: binaryPath ? process.execPath : null,
    script: binaryPath,
    spoolDirectory: SPOOL_DIR,
    filtersFile: CAPTURE_FILTERS_PATH,
    pauseFlag: PAUSE_FLAG_PATH,
    uninstalledFlag: uninstalledFlagPath(),
  })
}

async function installPosixHook(shell: Shell, program: Command): Promise<boolean> {
  const templateName = isGitBash(shell.name) ? 'hook.gitbash' : `hook.${shell.name}`
  const hookFile = path.join(__dirname, '..', 'shell', templateName)
  if (!fs.existsSync(hookFile)) {
    log.warn(`Hook template not found at ${hookFile}`)
    return true
  }

  const hookContent = fs.readFileSync(hookFile, 'utf-8')
  const binaryPath = resolveWorkscribeBinary()
  const hookWithPath = hookFor(shell, hookContent, binaryPath)

  // For fish: ensure conf.d directory exists before touching the file
  if (shell.name === 'fish') {
    const confDir = path.dirname(shell.rcFile)
    if (!fs.existsSync(confDir)) fs.mkdirSync(confDir, { recursive: true })
  }

  if (!fs.existsSync(shell.rcFile)) fs.writeFileSync(shell.rcFile, '')

  if (!isHookInstalled(shell.rcFile)) {
    printHookIntro()
    installHook(shell.rcFile, hookWithPath)
    log.success(`Shell hook installed in ${shell.rcFile}`)
  } else if (isHookOutdated(shell.rcFile, hookWithPath)) {
    const { update } = await prompts({
      type: 'confirm',
      name: 'update',
      message: `Shell hook in ${shell.rcFile} is outdated. Update?`,
      initial: true,
    })
    if (update) {
      updateHook(shell.rcFile, hookWithPath)
      log.success(`Shell hook updated in ${shell.rcFile}`)
    } else {
      log.info('Shell hook update skipped')
    }
  } else {
    log.info(`Shell hook up to date in ${shell.rcFile}`)
  }

  if (isGitBash(shell.name)) {
    log.info(
      'Git Bash writes each command to a file in the spool folder, unencrypted, until it is imported (deleted unread after 24 hours)'
    )
  }

  await offerChronicleCleanup(shell)

  // Offer completions install — or repair: refresh the script, and guard an older unguarded rc block
  if (isCompletionsInstalled(shell)) {
    await refreshCompletions(shell, program)
  } else {
    const { installComps } = await prompts({
      type: 'confirm',
      name: 'installComps',
      message: 'Install shell completions (tab-complete workscribe commands)?',
      initial: true,
    })
    if (installComps) {
      try {
        installCompletions(shell, getPublicCommands(program))
        log.success('Shell completions installed')
      } catch (error) {
        log.warn(`Completions install failed: ${(error as Error).message}`)
      }
    }
  }

  return true
}

async function refreshCompletions(shell: Shell, program: Command): Promise<void> {
  try {
    writeCompletionScript(shell, getPublicCommands(program))
  } catch (error) {
    log.warn(`Could not refresh shell completions: ${(error as Error).message}`)
  }
  if (!isCompletionsOutdated(shell)) {
    log.info('Shell completions already installed')
    return
  }
  const { updateShellCompletions } = await prompts({
    type: 'confirm',
    name: 'updateShellCompletions',
    message: `Shell completions in ${shell.rcFile} are outdated (they error in new terminals if Workscribe is removed). Update?`,
    initial: true,
  })
  if (!updateShellCompletions) {
    log.info('Shell completions update skipped')
    return
  }
  updateCompletions(shell)
  log.success(`Shell completions updated in ${shell.rcFile}`)
}

/** Installs a tool's hook and says what happened — never "installed" over a settings file it had to leave alone. */
function reportInstall(integration: AIHookIntegration, doneWord: 'installed' | 'updated'): void {
  if (integration.install() === 'unreadable') {
    log.warn(
      `Couldn't read ${integration.settingsPath}, so the ${integration.displayName} session hook was left alone. Fix the file's JSON, then run workscribe init again`
    )
    return
  }
  log.success(`${integration.displayName} session hook ${doneWord}`)
}

// ── Step 4: AI tools ──────────────────────────────────────────────────────
async function runAIToolsStep(): Promise<void> {
  step(4, TOTAL_STEPS, 'Detecting AI coding tools')

  const installedTools = loadAIToolRegistry().filter(
    (entry) => entry.hook !== null && AI_HOOK_INTEGRATIONS[entry.hook!]?.isInstalled()
  )

  if (installedTools.length === 0) {
    log.info('No AI coding tools detected — re-run workscribe init after installing one')
    return
  }

  for (const tool of installedTools) {
    const integration = AI_HOOK_INTEGRATIONS[tool.hook!]!

    if (integration.isHookInstalled()) {
      log.info(`${integration.displayName} session hook already installed`)
    } else if (integration.isHookOutdated?.()) {
      // You opted in when you first installed it, so updating it defaults to yes
      const { updateAiHook } = await prompts({
        type: 'confirm',
        name: 'updateAiHook',
        message: `${integration.displayName} session hook is outdated. Update?`,
        initial: true,
      })
      if (updateAiHook) {
        reportInstall(integration, 'updated')
      } else {
        log.info(`${integration.displayName} hook update skipped — re-run workscribe init to update later`)
      }
    } else {
      const { install } = await prompts({
        type: 'confirm',
        name: 'install',
        message: `${integration.displayName} detected. Install session capture hook?`,
        initial: false,
      })
      if (install) {
        reportInstall(integration, 'installed')
      } else {
        log.info(`${integration.displayName} hook skipped — re-run workscribe init to install later`)
      }
    }
  }
}

// ── Step 5: Agent skill ───────────────────────────────────────────────────
async function offerSkillInstall(group: SkillsFolderGroup, sourceDir: string): Promise<void> {
  const target = describeTarget(group)
  const state = readInstallState(target.skillsFolder, __WORKSCRIBE_VERSION__)
  const knownOutcome = outcomeWithoutPrompt(state)
  if (knownOutcome) {
    printMessage(describeInstallOutcome({ ...target, outcome: knownOutcome, version: __WORKSCRIBE_VERSION__ }))
    return
  }

  const { installSkill: shouldInstall } = await prompts({
    type: 'confirm',
    name: 'installSkill',
    message: `${state.kind === 'outdated' ? 'Update' : 'Install'} the Workscribe skill for ${target.agents}? Lets ${target.agents} summarize your work when you ask`,
    initial: true,
  })
  if (!shouldInstall) {
    log.info(`Skill skipped for ${target.agents} — run workscribe skill install any time`)
    return
  }
  printMessage(installIntoFolder({ target, sourceDir }))
}

async function runAgentSkillStep(): Promise<void> {
  step(5, TOTAL_STEPS, 'Installing the Workscribe agent skill')

  const agents = detectAgents()
  if (agents.length === 0) {
    log.info('No coding agents detected — run workscribe skill install after installing one')
    return
  }

  let sourceDir: string
  try {
    sourceDir = resolvePackagedSkillDir()
  } catch (error) {
    log.warn(reasonOf(error)) // setup can carry on; the skill is optional
    return
  }
  for (const group of groupBySkillsFolder(agents)) {
    await offerSkillInstall(group, sourceDir)
  }
}

// ── What to do next ───────────────────────────────────────────────────────
function printNextSteps(shells: Shell[]): void {
  const shell = shells.find((candidate) => !isPowerShellName(candidate.name)) ?? null
  const hasPowerShell = shells.some((candidate) => isPowerShellName(candidate.name))
  log.plain('')
  log.plain(chalk.bold('  Setup complete!'))
  log.plain('')

  if (hasPowerShell) {
    log.plain(`  Activate capture now:`)
    log.plain(`    Open a new PowerShell window`)
    log.plain('')
  }
  if (shell) {
    log.plain(`  Activate capture now:`)
    if (shell.name === 'fish') {
      log.plain(`    Restart your terminal`)
      log.plain(`    ${chalk.dim(`or run: source ${shell.rcFile}`)}`)
    } else {
      log.plain(`    ${chalk.cyan(`source ${shell.rcFile}`)}`)
      log.plain(`  Or restart your terminal.`)
    }
    log.plain('')
  }

  log.plain(`  Then run a few commands and generate your first summary:`)
  log.plain(`    ${chalk.cyan('workscribe summary')}`)
  log.plain('')
  log.plain(`  For AI-written summaries, ask your coding agent to "summarize my work today"`)
  log.plain(`  ${chalk.dim('(needs the Workscribe skill: workscribe skill install)')}`)
  log.plain('')
  log.plain(`  Check capture is working:`)
  log.plain(`    ${chalk.cyan('workscribe status')}`)

  printRetentionNote()
  log.plain('')
}

/** Tells people, before anything is captured, that old data is removed, when, and how to keep it (WOR-179). */
function printRetentionNote(): void {
  const days = readConfig().retention?.days ?? DEFAULT_RETENTION_DAYS
  log.plain('')
  log.plain(`  Your data stays on this machine. Captured events are removed after ${chalk.cyan(String(days))} days;`)
  log.plain(`  your summaries stay. ${chalk.dim('See: workscribe retention')}`)
  log.plain(`  To keep everything instead: ${chalk.cyan('workscribe config set retention.keepForever true')}`)
}

export function registerInit(program: Command): void {
  program
    .command('init')
    .description('Set up Workscribe and install or update shell hooks')
    .option(
      '--shell <name>',
      'install into this shell: zsh, bash, fish, pwsh or powershell (default: the one you are in)'
    )
    .action(async (options: { shell?: string }) => {
      log.plain(chalk.bold('\n  Workscribe — Developer Work Journal\n'))

      // A shell that can't be used is said before anything is created
      const requestedShell = chooseShell({
        platform: process.platform,
        env: process.env,
        requested: options.shell ?? null,
      })
      if (requestedShell.error) fail(requestedShell.error)

      // Read before anything that waits, so an uninstall run meanwhile is noticed
      const markAtStart = readUninstallMark()
      runDataDirectoriesStep()
      const config = await initDatabaseAndConfig()
      // A spooling hook reads this file from its first prompt, so it is there before the hook is: a setup stopped half way
      // never leaves a hook that writes a folder the user excluded
      const areFiltersPublished = syncCaptureFilters(readConfig().capture.excludePaths)
      // Setting up again turns capture back on, for the hooks an earlier uninstall switched off too. Only now, so a setup
      // that was refused leaves it off, and hooks still loaded find the excluded folders when they start again
      resumeCapture(markAtStart, areFiltersPublished)
      const shells = await runShellHookStep(program, options.shell ?? null)
      await runAIToolsStep()
      await runAgentSkillStep()

      if (!fs.existsSync(CONFIG_PATH)) {
        writeConfig(config)
      }
      // A configuration edited by hand reaches the spooling shells only through here; writeConfig keeps it right after.
      // Read again: the prompts above took time, and `config` is what was there before them
      syncCaptureFilters(readConfig().capture.excludePaths)

      printNextSteps(shells)
    })
}
