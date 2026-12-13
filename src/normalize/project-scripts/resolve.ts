import type { NormalizedEvent } from '../patterns'
import { scriptInvocationOf } from './invocation'
import type { ShellDialect } from '../../capture/shell-dialect'

// Refines a generic step through the project's own scripts (WOR-202): `npm run lint` is the `lint` script of the nearest
// `package.json`, and what that script runs says what the command was. Pure over an injected reader of the file, so the
// normalizer stays free of the disk; capture supplies a reader that has read the project's folder.

/** Reads the body of a script of the project the command ran in: null when there is no file, no such script, or it can't be read. */
export interface ScriptResolver {
  readScript(name: string): string | null
}

/** Where the resolution has got to: how deep, and through which scripts. */
export interface ResolutionState {
  depth: number
  seen: readonly string[]
}

export const INITIAL_RESOLUTION: ResolutionState = { depth: 0, seen: [] }

/** How many scripts may call scripts: `check` runs `lint` runs `eslint`. Past this a step stays as it was. */
const MAX_DEPTH = 3

// What a script's body may make of a generic step. A body that pushes, tags or only reads says too little of the command
// (`release` that runs `git push` is not "Pushed" for certain), so those leave the step as it was.
export const REFINED_CATEGORIES: ReadonlySet<string> = new Set([
  'testing',
  'building',
  'linting',
  'releasing',
  'dependencies',
  'infrastructure',
  'database',
])

const RESOLVED_FROM = 'package.json'

/** The metadata key capture writes on a step it resolved, and the data jobs read to leave that row alone. */
export const RESOLVED_FROM_KEY = 'resolvedFrom'

/** Whether stored metadata says capture resolved the command through the project's own files. */
export function isResolvedMetadata(metadata: string | null): boolean {
  if (metadata === null) return false
  try {
    const parsed: unknown = JSON.parse(metadata)
    return typeof parsed === 'object' && parsed !== null && RESOLVED_FROM_KEY in parsed
  } catch {
    return false
  }
}

// Over-matches on purpose: `cd` in a quoted word refuses a command that would have been safe
const MOVES_DIRECTORY = /\b(?:cd|pushd|popd)\b|\benv\b[^;&|]*\s(?:-C|--chdir)\b|[({]/

/** The generic results: the fallbacks that name a script and say nothing of it, and what no rule recognised. */
function isGeneric(event: NormalizedEvent): boolean {
  return event.generic === true || event.category === 'other'
}

/**
 * Whether the command may change folder before it runs something: a `cd`, `pushd` or `popd` word anywhere (`builtin cd`
 * and `command cd` included), `env -C`, or a subshell or group. The hook's folder may not be where the step ran, so the
 * project's file can't be told; refusing too much only costs a refinement.
 */
export function movesDirectory(command: string): boolean {
  return MOVES_DIRECTORY.test(command)
}

export interface RefineContext {
  resolver: ScriptResolver
  state: ResolutionState
  /** The shell that wrote the command; POSIX when missing */
  dialect?: ShellDialect
  /** Classifies a script's body one level deeper, with the same resolver */
  classifyBody: (body: string, state: ResolutionState) => NormalizedEvent
}

/**
 * The step as the project's script makes it: a generic step that runs a script whose body is, say, `eslint .` becomes
 * `linting`. Anything else, or anything that can't be resolved, is returned as it was.
 */
export function refineStep(event: NormalizedEvent, simpleCommand: string, context: RefineContext): NormalizedEvent {
  if (!isGeneric(event) || context.state.depth >= MAX_DEPTH) return event
  const invocation = scriptInvocationOf(simpleCommand, context.dialect)
  if (invocation === null) return event
  const key = `${invocation.manager}:${invocation.script}`
  if (context.state.seen.includes(key)) return event
  const body = context.resolver.readScript(invocation.script)
  if (body === null) return event
  const result = context.classifyBody(body, { depth: context.state.depth + 1, seen: [...context.state.seen, key] })
  if (!REFINED_CATEGORIES.has(result.category)) return event
  return {
    category: result.category,
    metadata: { tool: invocation.manager, script: invocation.script, [RESOLVED_FROM_KEY]: RESOLVED_FROM },
    ...(event.matchedStep === undefined ? {} : { matchedStep: event.matchedStep }),
  }
}
