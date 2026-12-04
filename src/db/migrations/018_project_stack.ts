// Strictly additive. What a project is made of (WOR-172): `stack` is JSON of names from a fixed vocabulary
// (`{ languages, frameworks, tools }`, src/stack/types.ts), `stack_checked_at` the ISO time capture last read the
// project's root for it. Both start empty: capture fills them for a project the next time it sees an event there, and a
// project nobody has detected has a null `stack`, which is not the same as an empty one (a folder with no markers).
const migration = {
  version: 18,
  description: "Add each project's detected stack",
  sql: `
    ALTER TABLE project ADD COLUMN stack TEXT;
    ALTER TABLE project ADD COLUMN stack_checked_at TEXT;
  `,
}

export default migration
