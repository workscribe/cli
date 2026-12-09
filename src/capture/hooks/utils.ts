import { findExecutable } from '../../utils/find-executable'

/** Returns true if the given CLI command is available on PATH */
export function isCommandInstalled(cmd: string): boolean {
  return findExecutable(cmd) !== null
}
