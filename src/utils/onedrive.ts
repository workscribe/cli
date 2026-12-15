import { isInsideFolder, isWindows } from './path-key'

// OneDrive syncs and copies what it holds, so the database and the files beside it must not live there (RFC §3.3 D5).
// Pure given the platform and environment: every rule is testable on any OS.

export const ONEDRIVE_ROOT_VARIABLES = ['ONEDRIVE', 'ONEDRIVECONSUMER', 'ONEDRIVECOMMERCIAL']
const PATH_SEPARATORS = /[\\/]/
/** OneDrive's own folder names: `OneDrive`, or `OneDrive - <organisation>` for a work account. */
const ONEDRIVE_FOLDER_NAME = /^onedrive(?: - .+)?$/i

/** A folder inside a OneDrive root, as the `ONEDRIVE*` variables name it: OneDrive syncs it, so init refuses it. */
export function isInOneDrive(
  folder: string,
  env: Partial<Record<string, string>>,
  platform: NodeJS.Platform = process.platform
): boolean {
  if (!isWindows(platform)) return false
  const roots = ONEDRIVE_ROOT_VARIABLES.map((variable) => env[variable]).filter((root): root is string => !!root)
  return roots.some((root) => isInsideFolder(folder, root, platform))
}

/** A folder with a OneDrive-named folder above it that no root names: maybe synced, maybe not, so init only warns. */
export function isNamedLikeOneDrive(folder: string, platform: NodeJS.Platform = process.platform): boolean {
  return isWindows(platform) && folder.split(PATH_SEPARATORS).some((segment) => ONEDRIVE_FOLDER_NAME.test(segment))
}
