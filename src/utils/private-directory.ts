import fs from 'fs'
import { isWindows } from './path-key'

const PRIVATE_DIRECTORY_MODE = 0o700
const GROUP_AND_OTHER_BITS = 0o077

/**
 * Creates the folder (and any missing parents) readable only by you, and tightens an existing one that group or
 * others can open — so the database and its `-wal`/`-shm` files never sit in a shared folder. On Windows there are no
 * mode bits to set: the folder is as private as the profile folder it sits in (a redirected, shared profile is not).
 */
export function ensurePrivateDirectory(directory: string, platform: NodeJS.Platform = process.platform): void {
  fs.mkdirSync(directory, { recursive: true, mode: PRIVATE_DIRECTORY_MODE })
  if (isWindows(platform)) return
  if ((fs.statSync(directory).mode & GROUP_AND_OTHER_BITS) !== 0) fs.chmodSync(directory, PRIVATE_DIRECTORY_MODE)
}
