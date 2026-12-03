// Strictly additive. The project an agent's event is attributed to (WOR-201), apart from `project_id`, which stays what the
// event's own folder said: an agent started in a folder above several repos reports that folder for every command, so a
// `cd <repo> && npm test` has no project, and the project is read from the command or the file instead. Set only for an
// event with an agent session and no `project_id`; the index holds only those rows.
const migration = {
  version: 17,
  description: "Add the project an agent's event is attributed to",
  sql: `
    ALTER TABLE events ADD COLUMN attributed_project_id INTEGER REFERENCES project (id);
    CREATE INDEX IF NOT EXISTS idx_events_attributed_project_time
      ON events (attributed_project_id, captured_at) WHERE attributed_project_id IS NOT NULL;
  `,
}

export default migration
