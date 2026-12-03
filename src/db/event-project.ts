// Which project an event belongs to (WOR-201): the one its own folder gave it (`project_id`), else the one an agent's
// command or file was attributed to (`attributed_project_id`). Pure: the one rule every reader of an event's project uses.

export interface ProjectLinked {
  project_id?: number | null
  attributed_project_id?: number | null
}

/** The project of an event, or null for work in no project. */
export function projectOfEvent(event: ProjectLinked): number | null {
  return event.project_id ?? event.attributed_project_id ?? null
}
