import type { MigrationDatabase } from './migration-types'
import { pathKeySql, pathKeyValue } from '../utils/path-key'

// How much is already stored for a folder — what `workscribe exclude` says it keeps. `node:sqlite`-free, so tests run
// it on an in-memory database.

/**
 * The events recorded in the folder, below it, or editing a file under it. Whole segments only, and compared with
 * `substr` rather than `LIKE`, so a `_` or `%` in a folder name means itself. On Windows the stored paths are read as
 * their keys, so a folder written with other separators or capitals is the same folder.
 */
export function countEventsUnderFolder(
  db: MigrationDatabase,
  folder: string,
  platform: NodeJS.Platform = process.platform
): number {
  const keyedFolder = pathKeyValue(folder, platform)
  const prefix = keyedFolder.endsWith('/') ? keyedFolder : `${keyedFolder}/`
  const cwd = pathKeySql('cwd', platform)
  const filePath = pathKeySql('file_path', platform)
  const row = db
    .prepare(
      `SELECT COUNT(*) AS count FROM events
       WHERE ${cwd} = $folder OR substr(${cwd}, 1, length($prefix)) = $prefix
          OR ${filePath} = $folder OR substr(${filePath}, 1, length($prefix)) = $prefix`
    )
    .get({ folder: keyedFolder, prefix }) as { count: number }
  return row.count
}
