// What stops a shell, agent or editor that was already running from bringing Workscribe back after `uninstall`: they
// keep the hooks they loaded, so `uninstall` leaves this empty file and everything automatic does nothing while it is
// there. It sits in the home folder, outside the data folders `uninstall` deletes. `init` removes it.
// "No database" would not do: any command typed afterwards creates one, and capture would start again.
import fs from 'fs'
import os from 'os'
import path from 'path'

export const uninstalledFlagPath = (): string => path.join(os.homedir(), '.workscribe-uninstalled')

export const isUninstalled = (): boolean => fs.existsSync(uninstalledFlagPath())

export function markUninstalled(): void {
  fs.writeFileSync(uninstalledFlagPath(), '', { mode: 0o600 })
}

export function clearUninstalled(): void {
  fs.rmSync(uninstalledFlagPath(), { force: true })
}
