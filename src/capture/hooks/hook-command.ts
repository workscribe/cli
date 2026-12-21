// The command strings Workscribe writes into a coding agent's hook settings, and how to read them back. Pure.
//
// On macOS and Linux every command is guarded: when the binary (or the Node it's pinned to) is gone — say the package
// was removed without `workscribe uninstall` — the hook exits 0 silently instead of erroring on every prompt and tool
// call.
// `_hook` itself never exits non-zero, so the trailing `|| true` only ever hides a missing binary or a crash.
// On Windows (WOR-241) there is no POSIX guard: the agent's shell is `cmd.exe`, Git Bash or PowerShell, none of which
// reads `test -x`, and the CLI is the guard (RFC §6): a missing Node or script makes the hook fail, which both agents
// log and ignore. The command is written in the form of the shell that will run it.

import { powerShellLiteral } from '../../utils/powershell-literal'

/** The `_hook` arguments that name an agent's hooks: `_hook --source claude-code`. */
export function hookMarker(source: string): string {
  return `_hook --source ${source}`
}

/**
 * Whether a command is one of Workscribe's hooks for this agent, in any of its forms — legacy bare, pinned, guarded.
 * The marker has to end the source's name, so `copilot` doesn't claim the hooks of `copilot-vscode`.
 */
export function isWorkscribeHook(command: string, source: string): boolean {
  const marker = hookMarker(source)
  for (let at = command.indexOf(marker); at !== -1; at = command.indexOf(marker, at + 1)) {
    const next = command[at + marker.length]
    if (next === undefined || /\s/.test(next)) return true
  }
  return false
}

/** The shell that runs a hook command: it decides the quoting. `posix` is `sh` on macOS and Linux. */
export type HookShell = 'posix' | 'bash' | 'cmd' | 'powershell'

/** The shell a hook runs in when the agent has no choice of its own: `cmd.exe` on Windows (Antigravity), else `sh`. */
export function hookShellFor(platform: NodeJS.Platform): HookShell {
  return platform === 'win32' ? 'cmd' : 'posix'
}

const GUARD_SUFFIX = ' || true'
// The `test -x "<path>" && ` guards in front of a pinned command
const LEADING_PATH_GUARDS = /^(?:test -x "[^"]*" && )+/
const BARE_GUARD = 'command -v workscribe >/dev/null 2>&1 && '
// PowerShell's call operator, in front of a quoted path: `& 'C:\node.exe' …`
const CALL_OPERATOR = /^&\s+/
const DRIVE_PATH = /^[A-Za-z]:[\\/]/
// PowerShell reads these typographic quotes as quote characters too, and `powerShellLiteral` doubles each
const POWERSHELL_QUOTES = /(['\u2018\u2019\u201A\u201B])\1/g

/**
 * The command for one hook. Pinned (node and script paths known at install time) when possible, so it's immune to
 * PATH and Node-version drift; bare (`workscribe …`) otherwise. `args` follow the binary, e.g. `_hook --source …`.
 * `shell` is the one that will run it: `posix` (the default, and every command written before Windows support) keeps
 * its guards; the others write a plain command in their own quoting.
 */
export function buildHookCommand(options: {
  nodePath: string
  binaryPath: string | null
  args: string
  shell?: HookShell
}): string {
  const { nodePath, binaryPath, args, shell = 'posix' } = options
  if (shell === 'posix') {
    if (!binaryPath) return `${BARE_GUARD}workscribe ${args}${GUARD_SUFFIX}`
    return `test -x "${nodePath}" && test -x "${binaryPath}" && "${nodePath}" "${binaryPath}" ${args}${GUARD_SUFFIX}`
  }
  if (!binaryPath) return `workscribe ${args}`
  if (shell === 'powershell') return `& '${powerShellLiteral(nodePath)}' '${powerShellLiteral(binaryPath)}' ${args}`
  // Bash collapses `\\` inside double quotes, and reads `C:/x` as it should, so Git Bash gets forward slashes
  if (shell === 'bash') return `"${toForwardSlashes(nodePath)}" "${toForwardSlashes(binaryPath)}" ${args}`
  return `"${nodePath}" "${binaryPath}" ${args}`
}

function toForwardSlashes(filePath: string): string {
  return filePath.replace(/\\/g, '/')
}

function withoutLeadingGuards(command: string): string {
  return command.trimStart().replace(LEADING_PATH_GUARDS, '')
}

/** The command without a PowerShell call operator or the POSIX path guards: what starts with the program it runs. */
function invocationOf(command: string): string {
  return withoutLeadingGuards(command).replace(CALL_OPERATOR, '')
}

/** Whether the command carries a POSIX guard (`test -x`, `command -v`): only `sh` can read one. */
export function hasPosixGuard(command: string): boolean {
  const trimmed = command.trim()
  return LEADING_PATH_GUARDS.test(trimmed) || trimmed.startsWith(BARE_GUARD)
}

/**
 * Pinned: invokes an absolute path (a Node interpreter) rather than the bare `workscribe` string — immune to
 * PATH/Node-version drift between install time and whatever environment the hook fires in. A Windows command is
 * told by a drive letter or a quoted path (`"C:\…"`, `& 'C:\…'`) as well as a leading `/`.
 */
export function isPinnedCommand(command: string): boolean {
  const invocation = invocationOf(command)
  return (
    invocation.startsWith('"') ||
    invocation.startsWith("'") ||
    invocation.startsWith('/') ||
    DRIVE_PATH.test(invocation)
  )
}

/**
 * Guarded: does nothing, silently, when the binary is gone. For `sh` that is the `test -x … || true` form; for any
 * other shell the CLI is the guard, so there is nothing to look for. The shell is the one the machine writes (a bare
 * Windows command is the same text as a 1.x bare POSIX one, so the text alone can't tell them apart).
 */
export function isGuardedCommand(command: string, shell: HookShell = 'posix'): boolean {
  if (shell !== 'posix') return true
  return hasPosixGuard(command) && command.trim().endsWith(GUARD_SUFFIX)
}

/** The first word of a command if it is quoted (`"…"` or `'…'`), and the text after it. */
function quotedWord(text: string): { word: string; rest: string } | null {
  const double = text.match(/^"([^"]+)"/)
  if (double) return { word: double[1], rest: text.slice(double[0].length) }
  const single = text.match(/^'((?:[^']|'')+)'/)
  if (single) return { word: single[1].replace(POWERSHELL_QUOTES, '$1'), rest: text.slice(single[0].length) }
  return null
}

/** The Node interpreter a pinned command runs (`"<node>" "<workscribe>" …`), or null for a bare command. */
export function pinnedNodePath(command: string): string | null {
  return quotedWord(invocationOf(command))?.word ?? null
}

/** The Workscribe script a pinned command runs (`"<node>" "<workscribe>" …`), or null for a bare command. */
export function pinnedBinaryPath(command: string): string | null {
  const first = quotedWord(invocationOf(command))
  if (!first || !/^\s/.test(first.rest)) return null
  return quotedWord(first.rest.trimStart())?.word ?? null
}
