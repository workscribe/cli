// What `chooseDayScope` answers in the tests of `summary`, `week` and `export`, which mock it (it is tested on its own).

/** The whole day, which is what most of those tests ask for. */
export const WHOLE_DAY = {
  ok: true as const,
  scope: { kind: 'all' as const, reason: 'requested' as const },
  projects: [],
  label: '',
}

interface ChosenProjectInput {
  projectId: number
  /** A folder inside the project */
  directory: string
  label: string
  /** Every project and its folders, as the scope is applied with them */
  projects: { id: number; paths: string[] }[]
}

/** One project chosen: what `chooseDayScope` answers inside a project or for `--project`. */
export function chosenProject({ projectId, directory, label, projects }: ChosenProjectInput) {
  return { ok: true as const, scope: { kind: 'project' as const, projectId, directory }, projects, label }
}
