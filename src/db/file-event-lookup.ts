import { pathKeySql, pathKeyValue } from '../utils/path-key'

// The events of one file in one folder, as capture finds the latest to merge a repeated edit or a save into. The paths
// are compared by their key, so on Windows an agent's `C:\Repo\a.ts` and an editor's `c:\repo\a.ts` are one file.

/** The `WHERE` condition: two `?` placeholders, the file and then the folder. */
export function sameFileAndFolderCondition(): string {
  return `${pathKeySql('file_path')} = ? AND ${pathKeySql('cwd')} = ?`
}

/** What the two placeholders of `sameFileAndFolderCondition` are given. A missing file matches nothing. */
export function sameFileAndFolderValues(
  filePath: string | null | undefined,
  folder: string
): [string | null | undefined, string] {
  return [pathKeyValue(filePath), pathKeyValue(folder)]
}
