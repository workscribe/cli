// Installing, updating and removing the PowerShell hook (RFC §4.1): the composed hook file in the data folder, and one
// marker block in each edition's profile that sources it. The profile and file system are passed in, so every rule
// here (the policy check, the move to the end, the encodings) is tested without a PowerShell.
import fs from 'fs'
import path from 'path'
import { backUpFile } from '../utils/backup'
import { renameWithRetry } from '../utils/locked-files'
import { composePowerShellHook, type PowerShellHookSettings } from './powershell-hook'
import { isBlockingExecutionPolicy, powerShellHookFileIn, promptToolAfterHook } from './powershell-hook-status'
import {
  newProfile,
  readProfile as readProfileFile,
  writeProfile as writeProfileFile,
  type ProfileText,
} from './profile-file'
import {
  installedBlockIn,
  isHookBlockMalformed,
  withHookInstalled,
  withHookRemoved,
  withHookReplaced,
} from './shell-hook'
import { POWERSHELL_HOOK_VERSION, type PowerShellTarget } from './shell-targets'

const UTF8_BOM = '﻿'
const BLOCK_HEADER = [
  '# Workscribe — developer work journal',
  '# Do not edit this block manually. Managed by `workscribe init`.',
]
const NON_ASCII = /[^\x00-\x7f]/
const MALFORMED_BLOCK =
  'it has a Workscribe start marker without its end marker, so it was left as it is — fix or delete those lines, then run workscribe init again'

/** `text` as the inside of a single-quoted PowerShell string; PowerShell reads the typographic quotes as quotes too. */
function singleQuoted(text: string): string {
  return `'${text.replace(/['‘’‚‛]/g, (quote) => quote + quote)}'`
}

/** The block a profile holds: one line that sources the hook file when it is there, so a deleted file is silent. */
export function powerShellProfileBlock(hookFile: string): string {
  const literal = singleQuoted(hookFile)
  return [
    ...BLOCK_HEADER,
    '# workscribe:hook:start',
    `# workscribe:hook-version ${POWERSHELL_HOOK_VERSION}`,
    `if (Test-Path -LiteralPath ${literal}) { . ${literal} }`,
    '# workscribe:hook:end',
  ].join('\n')
}

export { powerShellHookFileIn }

/** The hook as `init` installs it. Null settings for the pinned Node and script leave the background import off. */
export function composeInstalledHook(
  templates: { template: string; crypto: string },
  settings: PowerShellHookSettings
): string {
  return composePowerShellHook(templates.template, templates.crypto, settings)
}

/** Writes the hook file with a byte order mark (Windows PowerShell 5.1 reads a file without one as ANSI), atomically. */
export function writeHookFile(file: string, content: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const temporary = `${file}.workscribe-tmp-${process.pid}`
  try {
    fs.writeFileSync(temporary, UTF8_BOM + content)
    renameWithRetry(temporary, file)
  } catch (error) {
    fs.rmSync(temporary, { force: true })
    throw error
  }
}

export type ProfileOutcome =
  | { kind: 'installed'; target: PowerShellTarget; backup: string | null }
  | { kind: 'updated'; target: PowerShellTarget; backup: string | null }
  | { kind: 'moved'; target: PowerShellTarget; backup: string | null; promptTool: string }
  | { kind: 'unchanged'; target: PowerShellTarget }
  | { kind: 'update-declined'; target: PowerShellTarget }
  | { kind: 'blocked'; target: PowerShellTarget; policy: string }
  | { kind: 'failed'; target: PowerShellTarget; reason: string }

export interface ProfileFiles {
  read: (file: string) => ProfileText | null
  write: (file: string, profile: ProfileText) => void
  /** Copies a file before it is edited and says where it went */
  backUp: (file: string) => string
}

const diskFiles = (): ProfileFiles => ({ read: readProfileFile, write: writeProfileFile, backUp: backUpFile })

export interface InstallIntoProfileOptions {
  target: PowerShellTarget
  hookFile: string
  /** Asked before a block that differs from this version's is rewritten; the other changes are not asked about */
  confirmUpdate?: (target: PowerShellTarget) => Promise<boolean>
  files?: ProfileFiles
}

/** The profile's text with the block's path in an encoding both editions read it in. */
function withEncodingForBlock(profile: ProfileText, block: string): ProfileText {
  // A UTF-8 file with no mark is read as the ANSI code page by Windows PowerShell 5.1, which would garble a path
  const pathLine = block.split('\n').find((line) => line.startsWith('if (Test-Path')) ?? ''
  return profile.encoding === 'utf8' && NON_ASCII.test(pathLine) ? { ...profile, encoding: 'utf8-bom' } : profile
}

/** Installs, updates or leaves alone the block in one edition's profile. Never throws: a failure is the outcome. */
export async function installIntoProfile(options: InstallIntoProfileOptions): Promise<ProfileOutcome> {
  const { target, hookFile } = options
  const files = options.files ?? diskFiles()
  const policy = target.executionPolicy
  // Under these an unsigned profile errors in red at every start, so a block would break a shell that works
  if (policy !== null && isBlockingExecutionPolicy(policy)) return { kind: 'blocked', target, policy }
  try {
    const block = powerShellProfileBlock(hookFile)
    const existing = files.read(target.rcFile)
    const profile = existing ?? newProfile()
    if (isHookBlockMalformed(profile.text)) {
      return { kind: 'failed', target, reason: MALFORMED_BLOCK }
    }
    const installed = installedBlockIn(profile.text)
    const backUp = (): string | null => (existing ? files.backUp(target.rcFile) : null)

    if (installed === null) {
      const backup = backUp()
      files.write(
        target.rcFile,
        withEncodingForBlock({ ...profile, text: withHookInstalled(profile.text, block) }, block)
      )
      return { kind: 'installed', target, backup }
    }

    const promptTool = promptToolAfterHook(profile.text)
    // The header lines above the markers aren't part of what's compared, as for the other shells
    const differs = installed.trim() !== (installedBlockIn(block) ?? block).trim()
    if (differs && options.confirmUpdate && !(await options.confirmUpdate(target))) {
      return { kind: 'update-declined', target }
    }
    if (promptTool) {
      // The tool's own init replaced the prompt the hook wraps; the block goes last so it wraps the tool's
      const backup = backUp()
      const text = withHookInstalled(withHookRemoved(profile.text), block)
      files.write(target.rcFile, withEncodingForBlock({ ...profile, text }, block))
      return { kind: 'moved', target, backup, promptTool }
    }
    if (!differs) return { kind: 'unchanged', target }
    const backup = backUp()
    files.write(target.rcFile, withEncodingForBlock({ ...profile, text: withHookReplaced(profile.text, block) }, block))
    return { kind: 'updated', target, backup }
  } catch (error) {
    return { kind: 'failed', target, reason: (error as Error).message }
  }
}

export type RemovalOutcome =
  | { kind: 'removed'; target: PowerShellTarget; backup: string }
  | { kind: 'absent'; target: PowerShellTarget }
  | { kind: 'failed'; target: PowerShellTarget; reason: string }

/** Takes the block out of one profile, leaving the rest of it as it was. */
export function removeFromProfile(target: PowerShellTarget, files: ProfileFiles = diskFiles()): RemovalOutcome {
  try {
    const profile = files.read(target.rcFile)
    if (profile && isHookBlockMalformed(profile.text)) return { kind: 'failed', target, reason: MALFORMED_BLOCK }
    if (!profile || installedBlockIn(profile.text) === null) return { kind: 'absent', target }
    const backup = files.backUp(target.rcFile)
    files.write(target.rcFile, { ...profile, text: withHookRemoved(profile.text) })
    return { kind: 'removed', target, backup }
  } catch (error) {
    return { kind: 'failed', target, reason: (error as Error).message }
  }
}

/** Deletes the hook file; false when it wasn't there. */
export function removeHookFile(file: string): boolean {
  if (!fs.existsSync(file)) return false
  fs.rmSync(file, { force: true })
  return true
}
