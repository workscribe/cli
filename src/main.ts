import { Command } from 'commander'
import { registerAllCommands } from './cli/commands'

declare const __WORKSCRIBE_VERSION__: string
import {
  shouldIngestBeforeCommand,
  shouldRunDataJobs,
  shouldRunStartupChecks,
  shouldShowSkillNotice,
} from './cli/completions'
import { runIngestBeforeCommand } from './cli/spool-ingest'
import { runDataJobsBeforeCommand } from './cli/data-jobs'
import { runRetentionBeforeCommand } from './cli/retention-run'
import { showOutdatedSkillNotice } from './skills/outdated-notice'
import { checkForUpdate } from './utils/update-check'
import { log } from './utils/logger'
import { isUninstalled } from './utils/uninstalled'

const invokedCommand = process.argv[2]
if (shouldRunStartupChecks(invokedCommand)) {
  checkForUpdate()
}
if (shouldShowSkillNotice(process.argv.slice(2))) {
  showOutdatedSkillNotice(__WORKSCRIBE_VERSION__)
}

// Before a command that reads: import what a shell spooled, so the last minute of commands is in the answer (never
// the background capture; `context` and `sessions` get this and nothing more)
if (shouldIngestBeforeCommand(process.argv.slice(2))) {
  runIngestBeforeCommand()
}

// Before a data command people typed: record the version and give pending data jobs a short budget (never in the
// background capture, the editor's `context` calls or the agent skill's `sessions` calls — see shouldRunDataJobs)
// Not after an uninstall: the jobs open the database, which would bring back the folders `uninstall` deleted
if (shouldRunDataJobs(process.argv.slice(2)) && !isUninstalled()) {
  runDataJobsBeforeCommand(invokedCommand, __WORKSCRIBE_VERSION__)
  // `upgrade` runs its own jobs, and then the removal (src/cli/upgrade.ts), so the removal never gets ahead of them
  if (invokedCommand !== 'upgrade') runRetentionBeforeCommand()
}

const program = new Command()

program.name('workscribe').description('Automatic developer work journal').version(__WORKSCRIBE_VERSION__)
registerAllCommands(program)

// parseAsync (not parse) so a throw from either a sync or an async action
// handler — e.g. getDb() failing to create its data directory — surfaces
// here as a rejection instead of either an uncaught-exception stack trace
// (sync actions) or an unhandled-rejection crash (async actions). _capture
// and _hook already catch everything internally and never throw this far,
// so this only ever engages for explicit user commands.
program.parseAsync().catch((error: unknown) => {
  log.error(error instanceof Error ? error.message : String(error))
  process.exit(1)
})
