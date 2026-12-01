// What `summary`, `week` and `export` take alike to choose which part of the day to tell (WOR-198, WOR-199): the two
// flags, and the scope they, `summary.scope` and the directory you are in come to.
import os from 'os'
import type { Command } from 'commander'
import type { WorkscribeConfig } from '../config'
import { getDb } from '../db'
import { currentDirectory } from '../utils/working-directory'
import { createScopeMatcher, type ScopeJson } from '../summary/directory-scope'
import type { WeekScope } from '../summary/weekly'
import { chooseDayScope, summaryScopeSetting, type ChosenScope } from './day-scope'
import { fail } from './fail'

/** The options `addScopeOptions` adds, as commander hands them over. */
export interface ScopeOptions {
  all?: boolean
  project?: string
}

/** `--all` and `--project`. */
export function addScopeOptions(command: Command): Command {
  return command
    .option('--all', "show the whole day, not only the current directory's work")
    .option('--project <name>', "show one project's work")
}

/** The scope of this run, or says why it can't be chosen and stops. */
export function chooseScopeFor(options: ScopeOptions, config: WorkscribeConfig): ChosenScope {
  const choice = chooseDayScope(getDb(), {
    all: options.all,
    project: options.project,
    setting: summaryScopeSetting(config),
    directory: currentDirectory(),
    home: os.homedir(),
  })
  return choice.ok ? choice : fail(choice.message)
}

/** What a document says of the scope: its kind, and the name of what it is when it isn't the whole day. */
export function scopeJsonOf({ scope, label }: ChosenScope): ScopeJson {
  return scope.kind === 'all' ? { kind: 'all' } : { kind: scope.kind, name: label }
}

/** The scope as the week is told by it: a post sends the scope's week only when `--project` named it. */
export function weekScopeOf(choice: ChosenScope, options: ScopeOptions): WeekScope {
  const { scope } = choice
  return {
    matcher: scope.kind === 'all' ? null : createScopeMatcher(scope, choice.projects),
    label: choice.label,
    json: scopeJsonOf(choice),
    postsScoped: options.project !== undefined,
    unknownDirectory: isUnknownDirectory(choice) ? currentDirectory() : undefined,
  }
}

/** Whether the directory has no recorded work, so the whole day is shown and the output says why. */
export function isUnknownDirectory({ scope }: ChosenScope): boolean {
  return scope.kind === 'all' && scope.reason === 'unknown'
}
