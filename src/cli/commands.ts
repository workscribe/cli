import type { Command } from 'commander'
import { registerCapture } from './capture'
import { registerHook } from './hook'
import { registerInit } from './init'
import { registerStatus } from './status'
import { registerEvents } from './events'
import { registerSessions } from './sessions'
import { registerSummary } from './summary'
import { registerExport } from './export'
import { registerConfig } from './config'
import { registerPause } from './pause'
import { registerExclude } from './exclude'
import { registerUndo } from './undo'
import { registerClear } from './clear'
import { registerUninstall } from './uninstall'
import { registerNote } from './note'
import { registerWeek } from './week'
import { registerBugReport } from './bug-report'
import { registerCompletions } from './completions'
import { registerUpgrade } from './upgrade'
import { registerRetention } from './retention'
import { registerAlerts } from './alerts'
import { registerContext } from './context'
import { registerHistory } from './history'
import { registerSkill } from './skill'
import { registerIngest } from './spool-ingest'

/** Registers every command, in the order the CLI lists them (`registerCompletions` reads the ones before it). */
export function registerAllCommands(program: Command): void {
  registerCapture(program)
  registerHook(program)
  registerIngest(program)
  registerInit(program)
  registerStatus(program)
  registerRetention(program)
  registerEvents(program)
  registerSessions(program)
  registerSummary(program)
  registerExport(program)
  registerConfig(program)
  registerPause(program)
  registerExclude(program)
  registerUndo(program)
  registerClear(program)
  registerUninstall(program)
  registerNote(program)
  registerWeek(program)
  registerBugReport(program)
  registerCompletions(program)
  registerAlerts(program)
  registerContext(program)
  registerHistory(program)
  registerSkill(program)
  registerUpgrade(program)
}
