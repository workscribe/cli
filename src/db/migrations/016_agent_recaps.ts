// Strictly additive. Every turn's recap of an agent session, with when it was made (WOR-213): `agent_sessions.recap` holds
// only the latest, which is all the story could tell. Kept only with `capture.agentMessages`, at most 50 per session; a
// recap goes with its session (the cascade) and with the events of its day (`pruneOrphanRecaps`).
const migration = {
  version: 16,
  description: "Add each turn's recap of an agent session",
  sql: `
    CREATE TABLE IF NOT EXISTS agent_recaps (
      id               INTEGER PRIMARY KEY AUTOINCREMENT,
      agent_session_id INTEGER NOT NULL REFERENCES agent_sessions (id) ON DELETE CASCADE,
      captured_at      TEXT    NOT NULL,
      text             TEXT    NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_agent_recaps_session ON agent_recaps (agent_session_id, captured_at);
  `,
}

export default migration
