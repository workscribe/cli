import type { ProjectLabelPayloadFields, SessionPayload } from '../ai/types'
import { projectStackOverride } from '../config/project-stack-override'
import { kindOfWork } from '../stack/kind-of-work'
import { languagesOfPaths } from '../stack/language-of-path'
import type { ProjectStack } from '../stack/types'

// What a project's heading says about it (WOR-173): `(TypeScript, CLI)`, its languages and its kind of work. The
// resolution is one function for every output, so the heading, the week, `context` and `sessions --json` agree: a
// person's correction wins, then the project's detected stack. The heading alone also looks at the files the work
// changed. Pure.

const MAX_STACK_LANGUAGES = 2
const MAX_CHANGED_FILE_LANGUAGES = 2

export interface ProjectLabelInput {
  stack: ProjectStack | null | undefined
  projectPaths: readonly string[]
  /** `projectStack` of config.json, as read: cleaned here, never trusted */
  projectStack?: unknown
}

export interface ProjectLabelFields {
  kindOfWork: string | null
  languages: string[]
  /** Whether the languages are a person's correction, which the files changed don't override */
  languagesCorrected: boolean
}

/** The kind and languages of a project: the person's correction where there is one, else what the stack says. */
export function projectLabelFields({ stack, projectPaths, projectStack }: ProjectLabelInput): ProjectLabelFields {
  const correction = projectStackOverride(projectStack, projectPaths)
  const correctedLanguages = correction !== null && correction.languages.length > 0
  return {
    kindOfWork: correction?.kind ?? (stack ? kindOfWork(stack) : null),
    languages: correctedLanguages ? correction.languages : (stack?.languages.slice(0, MAX_STACK_LANGUAGES) ?? []),
    languagesCorrected: correctedLanguages,
  }
}

/** The fields to put on a `SessionPayload`: only those with something to say, so a project with nothing is as it was. */
export function payloadLabelFields(fields: ProjectLabelFields): ProjectLabelPayloadFields {
  return {
    ...(fields.kindOfWork === null ? {} : { kindOfWork: fields.kindOfWork }),
    ...(fields.languages.length === 0 ? {} : { languages: fields.languages }),
    ...(fields.languagesCorrected ? { languagesCorrected: true as const } : {}),
  }
}

type LabelledSession = ProjectLabelPayloadFields & {
  events?: ReadonlyArray<Pick<SessionPayload['events'][number], 'changedPath'>>
}

/** The languages of the files changed, most files first; none when the session changed none a summary may name. */
function changedFileLanguages(events: LabelledSession['events']): string[] {
  const paths = (events ?? []).flatMap((event) => (event.changedPath === undefined ? [] : [event.changedPath]))
  return languagesOfPaths(paths).slice(0, MAX_CHANGED_FILE_LANGUAGES)
}

/**
 * `TypeScript, CLI`: the text in the parentheses of a project's heading, or null when there is nothing to say. The
 * languages are the correction's, else those of the files the session changed, else the stack's.
 */
export function describeProject(session: LabelledSession): string | null {
  const fromFiles = session.languagesCorrected === true ? [] : changedFileLanguages(session.events)
  const languages = fromFiles.length > 0 ? fromFiles : (session.languages ?? [])
  const parts = [...languages, ...(session.kindOfWork === undefined ? [] : [session.kindOfWork])]
  return parts.length === 0 ? null : parts.join(', ')
}
