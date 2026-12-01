// What a scoped day or week says of what it left out (WOR-198, WOR-199): the wording, and the one way `summary`, `week` and
// `export` print it to the console — never into the text itself.
import chalk from 'chalk'
import { log } from '../utils/logger'

/** "3 other projects" / "1 other project". */
function otherProjects(count: number): string {
  return `${count} other project${count === 1 ? '' : 's'}`
}

/** The line under a scoped view when other projects had activity it doesn't show; `when` is "today", "this week". */
export function scopeFooterText(hiddenProjects: number, when: string): string {
  return `ℹ ${otherProjects(hiddenProjects)} had activity ${when}. Use --all to see them.`
}

/** What a scope with nothing in it says, in place of an empty day or week: what it was, and what was hidden. */
export function emptyScopeText(label: string, when: string, hiddenProjects: number): string {
  return `No activity in ${label} ${when}; ${otherProjects(hiddenProjects)} had activity (--all)`
}

/** What `summary` and `week` say when the directory you are in has no recorded work, so everything is shown. */
export function unknownDirectoryText(directory: string, whole: 'day' | 'week'): string {
  return `ℹ Nothing is recorded for ${directory}, so this shows the whole ${whole}.`
}

/** What `summary` and `export` say of a day whose events were removed: the summaries kept for it are the whole day's, whatever the scope. */
export function keptDayText(): string {
  return 'ℹ The activity of this day was removed, so these are the summaries kept for the whole day, not only the scope.'
}

/** A dim note under a day or a week, with a blank line after. */
export function printScopeNote(text: string): void {
  log.plain(chalk.dim(`  ${text}`))
  log.plain('')
}
