// Asking PowerShell where its profile is and what its execution policy says (RFC §4.1). The path comes from the shell,
// never from a guess, because Documents is often redirected to OneDrive. One start of each edition answers both.
import { spawnSync } from 'child_process'
import path from 'path'
import { defaultExecutableEnvironment, findExecutable } from '../utils/find-executable'
import type { PowerShellTarget } from './shell-targets'

const ASK_TIMEOUT_MS = 10_000
// The profile as base64 of its UTF-8 bytes, so no console code page touches a user name with accents; then the policy
const ASK_SCRIPT =
  '[Console]::Out.WriteLine([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($PROFILE.CurrentUserAllHosts)));' +
  '[Console]::Out.WriteLine([string](Get-ExecutionPolicy))'

/** Runs a program and gives what it said; `status` is null when it didn't start or ran out of time. */
export type RunProgram = (file: string, args: string[], timeoutMs: number) => { status: number | null; stdout: string }

const runProgram: RunProgram = (file, args, timeoutMs) => {
  // Started from PowerShell 7, Windows PowerShell 5.1 inherits its module path and can't load its own Security module
  // (Get-ExecutionPolicy fails), so the child works the path out again
  // (Windows names are case-insensitive, and the spread keeps the case they were set with)
  const environment = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => name.toLowerCase() !== 'psmodulepath')
  )
  const result = spawnSync(file, args, { encoding: 'utf-8', timeout: timeoutMs, windowsHide: true, env: environment })
  return { status: result.error ? null : result.status, stdout: result.stdout ?? '' }
}

export interface PowerShellAnswer {
  profilePath: string
  executionPolicy: string | null
}

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/

/** What the ask script printed, as a profile path and a policy; null for anything else. */
export function parsePowerShellAnswer(output: string): PowerShellAnswer | null {
  const lines = output
    .replace(/^﻿/, '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '')
  const [encodedPath, policy] = lines
  if (!encodedPath || !BASE64.test(encodedPath)) return null
  const profilePath = Buffer.from(encodedPath, 'base64').toString('utf-8')
  if (!path.win32.isAbsolute(profilePath) && !path.posix.isAbsolute(profilePath)) return null
  return { profilePath, executionPolicy: policy ? policy : null }
}

/** Starts one edition (no profile, no prompts) and asks for its profile and policy; null when it can't answer. */
export function askPowerShell(executable: string, run: RunProgram = runProgram): PowerShellAnswer | null {
  const result = run(executable, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', ASK_SCRIPT], ASK_TIMEOUT_MS)
  return result.status === 0 ? parsePowerShellAnswer(result.stdout) : null
}

const EDITIONS = [
  { name: 'pwsh', command: 'pwsh' },
  { name: 'powershell', command: 'powershell' },
]

export interface PowerShellSearch {
  env: NodeJS.ProcessEnv
  /** The PATH search */
  find: (command: string) => string | null
  isFile: (filePath: string) => boolean
}

const defaultSearch = (): PowerShellSearch => ({
  env: process.env,
  find: (command) => findExecutable(command),
  // Only here is a Store alias a file: PowerShell 7's own alias is looked for by its exact path below
  isFile: defaultExecutableEnvironment(process.platform, undefined, { countsStoreAliases: true }).isFile,
})

/** A path under a folder Windows names in a variable, or none when it isn't set (as off Windows). */
const joinUnderFolder = (folder: string | undefined, ...segments: string[]): string | null =>
  folder ? path.win32.join(folder, ...segments) : null

/**
 * Where an edition is. No variable holds the path, so PATH and the folders Windows installs into are looked at.
 * Windows PowerShell has one home, which comes first; PowerShell 7 is taken from PATH, then from its installer's folder
 * (a terminal older than the install has the old PATH), then from the Store's alias.
 */
export function findPowerShellExecutable(command: string, search: PowerShellSearch = defaultSearch()): string | null {
  const present = (filePath: string | null): string | null => (filePath && search.isFile(filePath) ? filePath : null)
  const { env } = search
  if (command === 'powershell') {
    const own = joinUnderFolder(env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    return present(own) ?? search.find(command)
  }
  return (
    search.find(command) ??
    present(joinUnderFolder(env.ProgramFiles, 'PowerShell', '7', 'pwsh.exe')) ??
    present(joinUnderFolder(env.LOCALAPPDATA, 'Microsoft', 'WindowsApps', 'pwsh.exe'))
  )
}

export interface FoundPowerShell {
  targets: PowerShellTarget[]
  /** Editions that are installed but gave no answer */
  unanswered: string[]
}

export interface FindPowerShellOptions {
  /** Only this edition, when `--shell` named one */
  only?: string | null
  find?: (command: string) => string | null
  ask?: (executable: string) => PowerShellAnswer | null
}

/** Each PowerShell edition that is installed, with its all-hosts profile and execution policy. */
export function findPowerShellTargets(options: FindPowerShellOptions = {}): FoundPowerShell {
  const find = options.find ?? ((command: string) => findPowerShellExecutable(command))
  const ask = options.ask ?? ((executable: string) => askPowerShell(executable))
  const targets: PowerShellTarget[] = []
  const unanswered: string[] = []
  for (const edition of EDITIONS) {
    if (options.only && options.only !== edition.name) continue
    const executable = find(edition.command)
    if (!executable) continue
    const answer = ask(executable)
    if (!answer) {
      unanswered.push(edition.name)
      continue
    }
    targets.push({
      name: edition.name,
      rcFile: answer.profilePath,
      executable: edition.command,
      executionPolicy: answer.executionPolicy,
    })
  }
  return { targets, unanswered }
}
