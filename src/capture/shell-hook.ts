import fs from 'fs'
import path from 'path'
import os from 'os'
import { log } from '../utils/logger'
import { CompletionCommand, bashCompletion, zshCompletion, fishCompletion } from '../utils/completion-scripts'
import { WORKSCRIBE_DIR } from '../utils/paths'
import { ensurePrivateDirectory } from '../utils/private-directory'
import { backUpFile } from '../utils/backup'
import { isExecutable } from './hooks/hook-health'
import {
  GIT_BASH_HOOK_VERSION,
  POWERSHELL_HOOK_VERSION,
  isGitBash,
  posixTargetOfShellVariable,
  type ShellTarget,
} from './shell-targets'
import { toWindowsPath } from './spool/msys-path'
import {
  COMPLETIONS_MARKER,
  completionsBlock,
  hasCompletionsBlock,
  isCompletionsBlockOutdated,
  removeCompletionsBlock,
  replaceCompletionsBlock,
} from './completions-block'

const FISH_COMPLETIONS_DIR = path.join(os.homedir(), '.config', 'fish', 'completions')

const HOOK_START = '# workscribe:hook:start'
const HOOK_END = '# workscribe:hook:end'
// The two lines every template starts with, above HOOK_START. Updates before WOR-153 stacked a copy per update.
const PREAMBLE_LINE =
  /^# (?:Workscribe — developer work journal|Do not edit this (?:block|file) manually\. Managed by `workscribe init`\.)$/
const HOOK_VERSION_LINE = /^# workscribe:hook-version (\d+)$/m

/**
 * The version of each shell's hook template (`# workscribe:hook-version N` inside the block; none means 1). Bump it
 * whenever that template changes, so `status` can tell users whose rc file still holds the old one.
 */
export const SHELL_HOOK_VERSIONS: Readonly<Record<string, number>> = Object.freeze({
  zsh: 3,
  bash: 3,
  fish: 2,
  pwsh: POWERSHELL_HOOK_VERSION,
  powershell: POWERSHELL_HOOK_VERSION,
})

// The block 0.2.1's `chronicle init` wrote — the app's name before 1.0. Nothing reads it any more, and it errors at
// every prompt.
const CHRONICLE_START = '# chronicle:hook:start'
const CHRONICLE_END = '# chronicle:hook:end'
const CHRONICLE_PREAMBLE_LINE =
  /^# (?:Chronicle — developer work journal|Do not edit this block manually\. Managed by `chronicle init`\.)$/

export type { ShellTarget }

/** The shell `$SHELL` names, and its rc file — what `init` installs into and `status` checks. */
export function detectShell(): ShellTarget | null {
  return posixTargetOfShellVariable(process.env.SHELL ?? '', os.homedir())
}

/** Where a marked block sits in an rc file: from the first of the header lines right above it, to its end marker. */
interface BlockRegion {
  start: number
  end: number
}

/** The marked block with every header line directly above it (blank lines between them included), or null. */
function blockRegion(content: string, markers: { start: string; end: string; preamble: RegExp }): BlockRegion | null {
  const blockStart = content.indexOf(markers.start)
  const blockEnd = content.indexOf(markers.end, blockStart)
  if (blockStart === -1 || blockEnd === -1) return null
  const lines = content.slice(0, blockStart).split('\n')
  lines.pop() // the start marker's own line, empty before it
  let headerLines = 0
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const line = lines[index]
    if (!markers.preamble.test(line) && line.trim() !== '') break
    headerLines = lines.length - index
  }
  // Blank lines above the topmost header line stay where they were
  while (headerLines > 0 && lines[lines.length - headerLines].trim() === '') headerLines -= 1
  const header = lines.slice(lines.length - headerLines)
  const headerLength = header.reduce((length, line) => length + line.length + 1, 0)
  return { start: blockStart - headerLength, end: blockEnd + markers.end.length }
}

/** The Workscribe hook in an rc file, header lines included — what an update replaces and a removal deletes. */
export function hookRegion(content: string): BlockRegion | null {
  return blockRegion(content, { start: HOOK_START, end: HOOK_END, preamble: PREAMBLE_LINE })
}

/** A leftover 0.2.1 `chronicle` hook in an rc file, header lines included, or null. */
export function findChronicleHook(content: string): BlockRegion | null {
  return blockRegion(content, { start: CHRONICLE_START, end: CHRONICLE_END, preamble: CHRONICLE_PREAMBLE_LINE })
}

/** A template's own block, start marker to end marker — what's compared with an installed one. */
export function hookBlockOf(hookContent: string): string {
  const startIndex = hookContent.indexOf(HOOK_START)
  const endIndex = hookContent.indexOf(HOOK_END)
  if (startIndex === -1 || endIndex === -1) return hookContent.trim()
  return hookContent.slice(startIndex, endIndex + HOOK_END.length)
}

/** The version an installed block declares; a block from before versions were declared is 1. */
export function installedHookVersion(block: string): number {
  const match = HOOK_VERSION_LINE.exec(block)
  return match ? Number(match[1]) : 1
}

/** Backs up an rc file before editing it, never overwriting an earlier backup, and says where it went. */
function backUp(rcFile: string): void {
  log.info(`Backed up ${rcFile} → ${path.basename(backUpFile(rcFile))}`)
}

export function getInstalledHookBlock(rcFile: string): string | null {
  // An rc file that's missing or can't be read has no hook — never a crash in `status`
  const content = fs.existsSync(rcFile) ? readRcFile(rcFile) : null
  if (content === null) return null
  const startIndex = content.indexOf(HOOK_START)
  const endIndex = content.indexOf(HOOK_END)
  if (startIndex === -1 || endIndex === -1) return null
  return content.slice(startIndex, endIndex + HOOK_END.length)
}

export function isHookInstalled(rcFile: string): boolean {
  return getInstalledHookBlock(rcFile) !== null
}

/** The installed block differs from the template's — the template's header lines don't count. */
export function isHookOutdated(rcFile: string, hookContent: string): boolean {
  const installed = getInstalledHookBlock(rcFile)
  if (!installed) return false
  return installed.trim() !== hookBlockOf(hookContent).trim()
}

/** The content with the hook added at the end, after a blank line. */
export function withHookInstalled(content: string, hookContent: string): string {
  return `${content}\n${hookContent}\n`
}

/** The content with its hook, and the header lines above it, replaced by the template's; unchanged when it has none. */
export function withHookReplaced(content: string, hookContent: string): string {
  const region = hookRegion(content)
  if (!region) return content
  return content.slice(0, region.start) + hookContent.trimEnd() + content.slice(region.end)
}

/** The content without its hook, leaving no extra blank lines where it was; unchanged when it has none. */
export function withHookRemoved(content: string): string {
  const region = hookRegion(content)
  return region ? withoutRegion(content, region) : content
}

/** A start marker without its end (or the reverse, or the end first): not a block, and not safe to add another beside. */
export function isHookBlockMalformed(content: string): boolean {
  const startIndex = content.indexOf(HOOK_START)
  const endIndex = content.indexOf(HOOK_END)
  if (startIndex === -1 && endIndex === -1) return false
  return startIndex === -1 || endIndex === -1 || endIndex < startIndex
}

/** The hook block in some text, start marker to end marker, or null. */
export function installedBlockIn(content: string): string | null {
  const startIndex = content.indexOf(HOOK_START)
  const endIndex = content.indexOf(HOOK_END)
  if (startIndex === -1 || endIndex === -1) return null
  return content.slice(startIndex, endIndex + HOOK_END.length)
}

export function installHook(rcFile: string, hookContent: string): void {
  backUp(rcFile)
  fs.appendFileSync(rcFile, `\n${hookContent}\n`)
}

/** Replaces the hook and every header line above it with the template — one header, however many there were. */
export function updateHook(rcFile: string, hookContent: string): void {
  backUp(rcFile)
  const content = fs.readFileSync(rcFile, 'utf-8')
  const region = hookRegion(content)
  if (!region) return
  fs.writeFileSync(rcFile, content.slice(0, region.start) + hookContent.trimEnd() + content.slice(region.end))
}

/** Cuts a region out of an rc file's content without leaving extra blank lines where it was. */
function withoutRegion(content: string, region: BlockRegion): string {
  const before = content.slice(0, region.start).replace(/\n+$/, '\n')
  const after = content.slice(region.end).replace(/^\n/, '')
  return before + after
}

export function removeHook(rcFile: string): void {
  backUp(rcFile)
  const content = fs.readFileSync(rcFile, 'utf-8')
  const region = hookRegion(content)
  if (!region) return
  fs.writeFileSync(rcFile, withoutRegion(content, region))
}

/** Whether an rc file still holds a 0.2.1 `chronicle` hook. */
export function hasChronicleHook(rcFile: string): boolean {
  const content = readRcFile(rcFile)
  return content !== null && findChronicleHook(content) !== null
}

/** Removes a leftover `chronicle` hook, after backing the file up. Returns whether there was one. */
export function removeChronicleHook(rcFile: string): boolean {
  const content = readRcFile(rcFile)
  const region = content === null ? null : findChronicleHook(content)
  if (content === null || !region) return false
  backUp(rcFile)
  fs.writeFileSync(rcFile, withoutRegion(content, region))
  return true
}

export interface ShellHookHealth {
  /** The hook is in the rc file but older than this version's template */
  isOutdated: boolean
  /** The rc file still holds a 0.2.1 `chronicle` hook */
  hasChronicleHook: boolean
  /** Files a pinned hook runs that no longer exist (its Node, its Workscribe script): capture is off */
  missingPaths: string[]
}

// What `injectBinaryPath` writes: `"<node>" --disable-warning=ExperimentalWarning "<workscribe>" _capture`
const PINNED_INVOCATION = /"([^"]+)" --disable-warning=ExperimentalWarning "([^"]+)"/

/** The Node interpreter and Workscribe script a hook block is pinned to, or null for a bare `workscribe` hook. */
export function pinnedPathsOfHook(block: string): { nodePath: string; binaryPath: string } | null {
  const match = PINNED_INVOCATION.exec(block)
  return match ? { nodePath: match[1], binaryPath: match[2] } : null
}

/** The version of the hook `init` installs for a shell here: Git Bash's own template, else the shell's. */
export function hookVersionOf(shellName: string, platform: NodeJS.Platform = process.platform): number {
  return isGitBash(shellName, platform) ? GIT_BASH_HOOK_VERSION : (SHELL_HOOK_VERSIONS[shellName] ?? 1)
}

// What the Git Bash hook holds: `_workscribe_node='/c/Program Files/nodejs/node.exe'` and the script the same way
const GIT_BASH_PINNED_NODE = /^_workscribe_node='(.+)'$/m
const GIT_BASH_PINNED_SCRIPT = /^_workscribe_script='(.+)'$/m

/** The Node and script the Git Bash hook starts, as Windows paths; null when it is unpinned (empty settings). */
export function pinnedPathsOfGitBashHook(block: string): { nodePath: string; binaryPath: string } | null {
  const node = GIT_BASH_PINNED_NODE.exec(block)
  const script = GIT_BASH_PINNED_SCRIPT.exec(block)
  if (!node || !script) return null
  const unquote = (text: string) => toWindowsPath(text.replaceAll("'\\''", "'"), 'win32')
  return { nodePath: unquote(node[1]), binaryPath: unquote(script[1]) }
}

// What only the Git Bash template has: the settings `init` writes in. A block without it is `hook.bash`'s, which an
// earlier release installed in Git Bash on Windows and which starts Workscribe at every prompt.
const GIT_BASH_SETTINGS_LINE = /^_workscribe_spool_dir='/m

/** The Node and script this shell's hook is pinned to, read by the form the block is written in. */
function pinnedPathsOf(shell: ShellTarget, block: string): { nodePath: string; binaryPath: string } | null {
  return isGitBash(shell.name) && GIT_BASH_SETTINGS_LINE.test(block)
    ? pinnedPathsOfGitBashHook(block)
    : pinnedPathsOfHook(block)
}

/** Whether Git Bash's block is the old `hook.bash` one, whatever version it declares. */
function isLegacyGitBashBlock(shell: ShellTarget, block: string): boolean {
  return isGitBash(shell.name) && !GIT_BASH_SETTINGS_LINE.test(block)
}

/** What `status` warns about for the user's shell: an old hook, a leftover Chronicle one, or a pinned file that's gone. */
export function shellHookHealth(shell: ShellTarget): ShellHookHealth {
  const installed = getInstalledHookBlock(shell.rcFile)
  const currentVersion = hookVersionOf(shell.name)
  const pinned = installed === null ? null : pinnedPathsOf(shell, installed)
  return {
    isOutdated:
      installed !== null &&
      (installedHookVersion(installed) < currentVersion || isLegacyGitBashBlock(shell, installed)),
    hasChronicleHook: hasChronicleHook(shell.rcFile),
    missingPaths: pinned === null ? [] : [pinned.nodePath, pinned.binaryPath].filter((file) => !isExecutable(file)),
  }
}

// Folders a package runner unpacks a package into for one run: a hook pinned there breaks when the cache is cleared
const THROWAWAY_SEGMENTS = [/^_npx$/, /^dlx$/, /^bunx-/]
const SCRIPT_EXTENSION = /\.[cm]?js$/

/** Whether a path is inside a package runner's cache (`npx`, `pnpm dlx`, `bunx`). */
export function isThrowawayInstall(filePath: string): boolean {
  return filePath.split(/[\\/]/).some((segment) => THROWAWAY_SEGMENTS.some((pattern) => pattern.test(segment)))
}

/** Whether a path is inside a pnpm or Volta store, where the package's folder holds its version and moves on upgrade. */
export function isVersionedInstall(filePath: string): boolean {
  const segments = filePath.split(/[\\/]/)
  const hasPnpmStore = segments.includes('.pnpm')
  const voltaAt = segments.indexOf('volta')
  const hasVoltaImage = voltaAt !== -1 && segments[voltaAt + 1] === 'tools' && segments[voltaAt + 2] === 'image'
  return hasPnpmStore || hasVoltaImage
}

/**
 * The path to pin a hook to: the Workscribe script this process was started with, as it was started. For a global npm
 * or nvm install that is the `bin` symlink, which survives an upgrade and is what `which` used to give; the real path
 * proves it leads to JavaScript and isn't in a throwaway cache or a versioned pnpm/Volta store (whose path moves on upgrade). Null when it
 * can't be trusted, and the hook then calls a bare `workscribe`.
 */
export function resolveWorkscribeBinary(entry: string | undefined = process.argv[1]): string | null {
  if (!entry) return null
  const absolute = path.resolve(entry)
  try {
    const real = fs.realpathSync(absolute)
    if (!SCRIPT_EXTENSION.test(real) || isThrowawayInstall(absolute) || isThrowawayInstall(real)) return null
    if (isVersionedInstall(real)) return null // Pinning it would break on the next upgrade; the bare command survives
    return absolute
  } catch {
    return null // Gone, or not ours to read
  }
}

/**
 * nodePath pins the Node interpreter alongside the workscribe script path.
 * Without it, workscribe's own shebang (`#!/usr/bin/env -S node ...`) still
 * dynamically resolves `node` via whatever PATH is active in the shell at
 * capture time — so a hardcoded binaryPath alone doesn't protect against a
 * stale/wrong default Node version in that shell, only against the
 * workscribe script itself moving. nodePath should be process.execPath,
 * captured at `workscribe init` time when it's guaranteed to be 22+.
 */
export function injectBinaryPath(hookContent: string, binaryPath: string, nodePath: string): string {
  // Invoking node directly (rather than executing workscribe's own shebang)
  // bypasses the `--disable-warning=ExperimentalWarning` flag postbuild.js
  // bakes into dist/index.js's shebang — shebang flags only apply when the
  // OS execs the file via its shebang line, not when node is invoked
  // explicitly. Without repeating the flag here, every pinned-node-path
  // invocation (the default whenever a version manager is detected) leaks
  // the node:sqlite ExperimentalWarning to stderr.
  const pinnedInvocation = `"${nodePath}" --disable-warning=ExperimentalWarning "${binaryPath}"`
  return hookContent
    .replace('command -v workscribe > /dev/null 2>&1 || return 0', `[[ -x "${binaryPath}" ]] || return 0`)
    .replace('command -v workscribe &>/dev/null || return 0', `[[ -x "${binaryPath}" ]] || return 0`)
    .replace('type -q workscribe\n    or return 0', `test -x "${binaryPath}"\n    or return 0`)
    .replaceAll('command workscribe _capture', `${pinnedInvocation} _capture`)
    .replaceAll('command workscribe alerts', `${pinnedInvocation} alerts`)
}

export function isCompletionsInstalled(shell: ShellTarget): boolean {
  if (shell.name === 'fish') {
    return fs.existsSync(path.join(FISH_COMPLETIONS_DIR, 'workscribe.fish'))
  }
  try {
    return fs.readFileSync(shell.rcFile, 'utf-8').includes(COMPLETIONS_MARKER)
  } catch {
    return false
  }
}

const FISH_COMPLETIONS_FILE = path.join(FISH_COMPLETIONS_DIR, 'workscribe.fish')

function completionScriptFile(shellName: string): string {
  return path.join(WORKSCRIBE_DIR, `completion.${shellName}`)
}

function readRcFile(rcFile: string): string | null {
  try {
    return fs.readFileSync(rcFile, 'utf-8')
  } catch {
    return null // a missing rc file simply has no completions block
  }
}

/** (Re)writes the completion script itself — safe to run on every `init`, so a deleted data folder is repaired. */
export function writeCompletionScript(shell: ShellTarget, commands: CompletionCommand[]): void {
  if (shell.name === 'fish') {
    fs.mkdirSync(FISH_COMPLETIONS_DIR, { recursive: true })
    fs.writeFileSync(FISH_COMPLETIONS_FILE, fishCompletion(commands), { mode: 0o644 })
    return
  }
  const script = shell.name === 'zsh' ? zshCompletion(commands) : bashCompletion(commands)
  ensurePrivateDirectory(WORKSCRIBE_DIR)
  fs.writeFileSync(completionScriptFile(shell.name), script, { mode: 0o644 })
}

export function installCompletions(shell: ShellTarget, commands: CompletionCommand[]): void {
  writeCompletionScript(shell, commands)
  // installCompletions can be called more than once (e.g. isCompletionsInstalled raced with a concurrent init).
  // The rcFile append must stay idempotent so repeated calls never grow duplicate blocks.
  if (shell.name !== 'fish' && !isCompletionsInstalled(shell)) {
    fs.appendFileSync(shell.rcFile, `\n${completionsBlock(shell.name, completionScriptFile(shell.name))}\n`)
  }
}

/** The rc file has a completions block from an older version — one that errors once its script is deleted. */
export function isCompletionsOutdated(shell: ShellTarget): boolean {
  if (shell.name === 'fish') return false // fish completions are a standalone file, not an rc-file line
  const content = readRcFile(shell.rcFile)
  return (
    content !== null &&
    isCompletionsBlockOutdated(content, completionsBlock(shell.name, completionScriptFile(shell.name)))
  )
}

export function updateCompletions(shell: ShellTarget): void {
  const content = readRcFile(shell.rcFile)
  if (content === null || !hasCompletionsBlock(content)) return
  backUp(shell.rcFile)
  fs.writeFileSync(
    shell.rcFile,
    replaceCompletionsBlock(content, completionsBlock(shell.name, completionScriptFile(shell.name)))
  )
}

/** Removes the completions block from an rc file, if it has one. Returns whether anything was removed. */
export function removeCompletions(rcFile: string): boolean {
  const content = readRcFile(rcFile)
  if (content === null || !hasCompletionsBlock(content)) return false
  backUp(rcFile)
  fs.writeFileSync(rcFile, removeCompletionsBlock(content))
  return true
}

/** Removes the fish completion file, if present. Returns whether anything was removed. */
export function removeFishCompletions(): boolean {
  if (!fs.existsSync(FISH_COMPLETIONS_FILE)) return false
  fs.rmSync(FISH_COMPLETIONS_FILE, { force: true })
  return true
}
