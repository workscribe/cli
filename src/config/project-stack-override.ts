// A person's correction of what Workscribe worked out about a project (WOR-173): `projectStack.<absolute-path>.kind` and
// `.languages` in config.json, keyed by one of the project's folders like `projects.<absolute-path>`. A correction wins
// over the detected stack and the changed files in every heading and in `sessions --json`. Pure.
//
// A path can hold dots (`/Users/jo.smith/app`), so a key is read from its two ends: the prefix, then the field after the
// last dot, and the path is what lies between. config.json can be edited by hand, so every value is cleaned before it is
// used: it reaches headings that are copied, posted to Slack and sent to webhooks.

import { isAbsolutePath } from '../utils/path-key'

export const PROJECT_STACK_PREFIX = 'projectStack.'
export const PROJECT_STACK_FIELDS = ['kind', 'languages'] as const

export type ProjectStackField = (typeof PROJECT_STACK_FIELDS)[number]

/** What `config.json` may hold for one project: text, or for languages a list. Anything else is ignored when read. */
export interface ProjectStackCorrection {
  kind?: unknown
  languages?: unknown
}

export interface ProjectStackOverride {
  kind: string | null
  languages: string[]
}

export interface ProjectStackKey {
  path: string
  field: ProjectStackField
}

const MAX_KIND_LENGTH = 40
const MAX_LANGUAGE_LENGTH = 30
const MAX_LANGUAGES = 4
// What a name needs: `C#`, `C++`, `Node.js`, `Full-stack`, `Embedded/IoT`. Everything else (brackets, quotes, backticks,
// emphasis, angle brackets, control characters) is dropped, so a name can't change the markdown around it.
const DISALLOWED_CHARACTERS = /[^\p{L}\p{N} +#./-]/gu

export function isProjectStackKey(key: string): boolean {
  return key.startsWith(PROJECT_STACK_PREFIX)
}

function isField(text: string): text is ProjectStackField {
  return (PROJECT_STACK_FIELDS as readonly string[]).includes(text)
}

/** `projectStack./Users/jo.smith/app.kind` → its path and field; null for a key that isn't one (no field, no absolute path). */
export function parseProjectStackKey(key: string): ProjectStackKey | null {
  if (!isProjectStackKey(key)) return null
  const rest = key.slice(PROJECT_STACK_PREFIX.length)
  const lastDot = rest.lastIndexOf('.')
  if (lastDot <= 0) return null
  const path = rest.slice(0, lastDot)
  const field = rest.slice(lastDot + 1)
  return isAbsolutePath(path) && isField(field) ? { path, field } : null
}

/** The text with only the characters a name may hold, spaces collapsed, cut to `maxLength`; null when nothing is left. */
function cleanedName(value: unknown, maxLength: number): string | null {
  if (typeof value !== 'string') return null
  // Spaces first, so a newline or a tab between two words stays a space; again after, for the gaps the dropped characters leave
  const cleaned = value.replace(/\s+/g, ' ').replace(DISALLOWED_CHARACTERS, '').replace(/\s+/g, ' ').trim()
  const cut = cleaned.slice(0, maxLength).trim()
  return cut === '' ? null : cut
}

/** The names a correction's languages hold: the items of a list, or the parts of text with commas between them. */
function namesOf(value: unknown): unknown[] {
  if (Array.isArray(value)) return value
  return typeof value === 'string' ? value.split(',') : []
}

/** The languages of a correction, cleaned: at most `MAX_LANGUAGES`, none twice. */
function cleanedLanguages(value: unknown): string[] {
  const names = namesOf(value)
  const cleaned = names.flatMap((name) => {
    const language = cleanedName(name, MAX_LANGUAGE_LENGTH)
    return language === null ? [] : [language]
  })
  return [...new Set(cleaned)].slice(0, MAX_LANGUAGES)
}

function isCorrection(value: unknown): value is ProjectStackCorrection {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/**
 * The correction for the project whose folders are `projectPaths`: the first folder (in their order) that has a usable
 * one. Null when none has, so a project with no correction is read exactly as before.
 */
export function projectStackOverride(
  projectStack: unknown,
  projectPaths: readonly string[]
): ProjectStackOverride | null {
  if (!isCorrection(projectStack)) return null
  for (const folder of projectPaths) {
    const correction = Object.hasOwn(projectStack, folder)
      ? (projectStack as Record<string, unknown>)[folder]
      : undefined
    if (!isCorrection(correction)) continue
    const kind = cleanedName(correction.kind, MAX_KIND_LENGTH)
    const languages = cleanedLanguages(correction.languages)
    if (kind !== null || languages.length > 0) return { kind, languages }
  }
  return null
}
