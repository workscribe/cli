// Classifies compound shell commands — `cd app && pnpm nx test shell 2>&1 | tail -40; npx tsc` — by their most
// telling step. Pure: the rule matcher is passed in, so this module doesn't load the rules.
import { commandSteps, isGlueStep, simpleCommandOf } from '../capture/command-steps'
import { DEFAULT_EXCLUDED_CATEGORIES } from '../summary/exclusions'
import type { NormalizedEvent } from './patterns'
import { READ_ONLY_CATEGORY } from './read-only'
import { DEFAULT_DIALECT, type ShellDialect } from '../capture/shell-dialect'

/** Matches a step: `command` is its simple form (one line, redirections gone), `raw` the step as written. */
export type MatchCommand = (command: string, raw: string) => NormalizedEvent

/** Refines what a step matched, given its simple form: a script the project defines is what it runs (WOR-202). */
export type RefineStep = (event: NormalizedEvent, simpleCommand: string) => NormalizedEvent

export const UNCLASSIFIED: NormalizedEvent = { category: 'other', metadata: {} }

// When a compound command runs several things, the event takes the step that says most about the work:
// outcomes first, then routine work. `git status` (versioning) must never hide `npm test` next to it.
export const STEP_CATEGORY_PRIORITY = [
  'testing',
  'building',
  'releasing',
  'shipping',
  'dependencies',
  'database',
  'infrastructure',
  'running',
  'files',
  'versioning',
]

// Ranks after the priority list, lower is more telling: any other category, then ones summaries leave out, then `other`,
// then reads. Even an unknown step says more than a read: `grep x f && ./deploy.sh` mustn't leave summaries
const OTHER_CATEGORY_RANK = STEP_CATEGORY_PRIORITY.length
const EXCLUDED_CATEGORY_RANK = OTHER_CATEGORY_RANK + 1
const UNCLASSIFIED_RANK = EXCLUDED_CATEGORY_RANK + 1
const READ_ONLY_RANK = UNCLASSIFIED_RANK + 1

function rankOf(category: string): number {
  const index = STEP_CATEGORY_PRIORITY.indexOf(category)
  if (index !== -1) return index
  if (category === UNCLASSIFIED.category) return UNCLASSIFIED_RANK
  if (category === READ_ONLY_CATEGORY) return READ_ONLY_RANK
  if (DEFAULT_EXCLUDED_CATEGORIES.has(category)) return EXCLUDED_CATEGORY_RANK
  return OTHER_CATEGORY_RANK
}

/** The most telling step's event, and that step; ties go to the earlier step. */
function primaryStepEvent(stepEvents: NormalizedEvent[]): NormalizedEvent {
  return stepEvents.reduce((best, event) => (rankOf(event.category) < rankOf(best.category) ? event : best))
}

/**
 * A command the rules already recognise as it is, with nothing else to run, keeps that result. Otherwise it's
 * split into the commands it runs, shell glue (`cd`, `echo`, assignments, loop keywords) is set aside, and the
 * most telling step names the event — falling back to the whole command when no step is recognised. When only reads
 * are recognised next to an unknown step, it's `other`: as a whole, `git status && ./deploy.sh` would match `^git`.
 */
export function classifyCompound(
  command: string,
  matchCommand: MatchCommand,
  refineStep: RefineStep = (event) => event,
  dialect: ShellDialect = DEFAULT_DIALECT
): NormalizedEvent {
  const workSteps = commandSteps(command, dialect).filter((step) => !isGlueStep(step, dialect))
  // Matched as a whole (so heredoc text inside it is still there), but it's the one work step that ran. Refined only
  // when it is that one step: with several, each step is refined by itself below
  const matchedWhole = matchCommand(command, command)
  const wholeCommandEvent = {
    ...(workSteps.length === 1 ? refineStep(matchedWhole, simpleCommandOf(workSteps[0], dialect)) : matchedWhole),
    matchedStep: workSteps.length === 1 ? workSteps[0] : command,
  }
  const isRecognisedSingleCommand = workSteps.length <= 1 && wholeCommandEvent.category !== UNCLASSIFIED.category
  if (isRecognisedSingleCommand || workSteps.length === 0) return wholeCommandEvent

  const stepEvents = workSteps.map((step) => {
    const simpleCommand = simpleCommandOf(step, dialect)
    return { ...refineStep(matchCommand(simpleCommand, step), simpleCommand), matchedStep: step }
  })
  const primaryEvent = primaryStepEvent(stepEvents)
  if (primaryEvent.category !== UNCLASSIFIED.category) return primaryEvent
  const isAnyStepRecognised = stepEvents.some((event) => event.category !== UNCLASSIFIED.category)
  return isAnyStepRecognised ? { ...UNCLASSIFIED, matchedStep: command } : wholeCommandEvent
}
