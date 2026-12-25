// What stops a shell, agent or editor that was already running from bringing Workscribe back after `uninstall`: they
// keep the hooks they loaded, so `uninstall` leaves this small file and everything automatic does nothing while it is
// there. It sits in the home folder, outside the data folders `uninstall` deletes. `init` removes it.
// "No database" would not do: any command typed afterwards creates one, and capture would start again.
import { randomUUID } from 'crypto'
import fs from 'fs'
import os from 'os'
import path from 'path'

export const uninstalledFlagPath = (): string => path.join(os.homedir(), '.workscribe-uninstalled')

export const isUninstalled = (): boolean => fs.existsSync(uninstalledFlagPath())

export interface UninstallMark {
  /** Differs after every `uninstall`, so an `init` can tell that one ran while it was busy */
  token: string
  /** When capture was first switched off; null when the file doesn't say */
  uninstalledAtMs: number | null
}

/** The marker's content, `<first uninstalled, ms> <id of the latest uninstall>`; null when there is none. */
export function readUninstallMark(): UninstallMark | null {
  let token: string
  try {
    token = fs.readFileSync(uninstalledFlagPath(), 'utf-8')
  } catch {
    // There but unreadable is still switched off
    return isUninstalled() ? { token: '', uninstalledAtMs: null } : null
  }
  const uninstalledAtMs = Number(token.split(' ')[0])
  return { token, uninstalledAtMs: uninstalledAtMs > 0 ? uninstalledAtMs : null }
}

export function markUninstalled(): void {
  const firstAtMs = readUninstallMark()?.uninstalledAtMs ?? Date.now()
  fs.writeFileSync(uninstalledFlagPath(), `${firstAtMs} ${randomUUID()}`, { mode: 0o600 })
}

export function clearUninstalled(): void {
  fs.rmSync(uninstalledFlagPath(), { force: true })
}
