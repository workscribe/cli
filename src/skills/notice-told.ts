import fs from 'fs'
import path from 'path'
import { SKILL_NOTICE_PATH } from '../utils/paths'

/** The CLI version that last told the user their skill is out of date, or null if none has. */
export function readToldVersion(): string | null {
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(SKILL_NOTICE_PATH, 'utf-8'))
    const version = (parsed as { version?: unknown } | null)?.version
    return typeof version === 'string' ? version : null
  } catch {
    return null // no file yet, or not ours to read
  }
}

/** Remembers the version that told the user. Not critical: when it can't write, the notice is shown again next time. */
export function rememberToldVersion(version: string): void {
  try {
    // The notice can come before anything else has made the state folder
    fs.mkdirSync(path.dirname(SKILL_NOTICE_PATH), { recursive: true })
    fs.writeFileSync(SKILL_NOTICE_PATH, JSON.stringify({ version }), { mode: 0o600 })
  } catch {
    // see above
  }
}
