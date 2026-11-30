import { DatabaseSync } from 'node:sqlite'
import { applyMigrations } from '../../src/db/migrate'
import { MIGRATIONS } from '../../src/db/migrations'

// A real in-memory database with projects in it. A test file mocks `../../src/config` and `../../src/profiles/loader`
// itself (migration 006 normalises stored events using the user's config), since mocks belong to the file that makes them.

export function projectsDatabase(): DatabaseSync {
  const db = new DatabaseSync(':memory:')
  db.exec('PRAGMA foreign_keys = ON')
  applyMigrations(db, MIGRATIONS)
  return db
}

/** A project named `name` with a path for each folder; its id. */
export function addProject(db: DatabaseSync, name: string, ...folders: string[]): number {
  const { id } = db
    .prepare("INSERT INTO project (identity, kind, name) VALUES (?, 'remote', ?) RETURNING id")
    .get(`remote:host/${name}`, name) as { id: number }
  for (const folder of folders) db.prepare('INSERT INTO project_path (project_id, path) VALUES (?, ?)').run(id, folder)
  return id
}
