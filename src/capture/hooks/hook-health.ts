import fs from 'fs'
import { execFileSync } from 'child_process'
import { findExecutable } from '../../utils/find-executable'
import {
  hasPosixGuard,
  isGuardedCommand,
  isPinnedCommand,
  pinnedBinaryPath,
  pinnedNodePath,
  type HookShell,
} from './hook-command'

const WORKSCRIBE_PROBE_TIMEOUT_MS = 2000

export interface HookHealth {
  installed: boolean
  pinned: boolean
  /** Every Workscribe hook exits silently when the binary is gone (false for hooks from Workscribe ≤ 2.0.0). */
  guarded: boolean
  /** A pinned hook's Node interpreter no longer exists (e.g. removed by a version manager) — capture is off. */
  nodeMissing: boolean
  /** A pinned hook's Workscribe script no longer exists (the package moved or was removed) — capture is off. */
  binaryMissing: boolean
  /** Only meaningful when installed && !pinned; null otherwise. */
  confirmedBroken: boolean | null
}

/** Whether a pinned file can still run: Windows has no execute bit, so a regular file is enough there. */
export function isExecutable(filePath: string, platform: NodeJS.Platform = process.platform): boolean {
  try {
    if (platform === 'win32') return fs.statSync(filePath).isFile()
    fs.accessSync(filePath, fs.constants.X_OK)
    return true
  } catch {
    return false
  }
}

/** Whether a file exists: an agent hook runs its script as `node <script>`, which needs no execute bit. */
function isRegularFile(filePath: string): boolean {
  try {
    return fs.statSync(filePath).isFile()
  } catch {
    return false
  }
}

/**
 * Whether a bare `workscribe` runs right now: it's on PATH, and `--version` answers. On Windows npm installs a `.cmd`
 * shim, which Node only starts through a shell; the arguments are fixed, so nothing reaches it.
 */
function bareWorkscribeWorks(): boolean {
  if (findExecutable('workscribe') === null) return false
  try {
    execFileSync('workscribe', ['--version'], {
      stdio: 'ignore',
      timeout: WORKSCRIBE_PROBE_TIMEOUT_MS,
      shell: process.platform === 'win32',
    })
    return true
  } catch {
    return false
  }
}

/**
 * A hook command that is pinned, guarded, and pinned to a Node.js that still exists. `shell` is the one the machine
 * writes: off `posix` there is no guard to look for, and a POSIX guard is a leftover only `sh` could read.
 */
export function isCommandCurrent(command: string, shell: HookShell = 'posix'): boolean {
  const nodePath = pinnedNodePath(command)
  const guardOk = shell === 'posix' ? isGuardedCommand(command) : !hasPosixGuard(command)
  return isPinnedCommand(command) && guardOk && nodePath !== null && isExecutable(nodePath)
}

/**
 * Whether an agent's installed hook commands use the pinned (safe) or bare (vulnerable to Node-version/PATH drift)
 * form, and — for bare commands only — a live probe of whether they're actually broken right now. The probe is
 * best-effort: it inherits this process's own environment, which can't perfectly replicate whatever environment the
 * agent invokes hooks in, but a failure here is still strong evidence of a real, current problem.
 */
export function healthOfCommands(commands: string[], shell: HookShell = 'posix'): HookHealth {
  if (commands.length === 0) {
    return {
      installed: false,
      pinned: true,
      guarded: true,
      nodeMissing: false,
      binaryMissing: false,
      confirmedBroken: null,
    }
  }

  const guarded = commands.every((command) => isGuardedCommand(command, shell))
  const nodePaths = commands.map(pinnedNodePath).filter((nodePath): nodePath is string => nodePath !== null)
  const nodeMissing = nodePaths.some((nodePath) => !isExecutable(nodePath))
  const binaryPaths = commands.map(pinnedBinaryPath).filter((binaryPath): binaryPath is string => binaryPath !== null)
  const binaryMissing = binaryPaths.some((binaryPath) => !isRegularFile(binaryPath))
  if (commands.every(isPinnedCommand))
    return { installed: true, pinned: true, guarded, nodeMissing, binaryMissing, confirmedBroken: null }

  return {
    installed: true,
    pinned: false,
    guarded,
    nodeMissing,
    binaryMissing,
    confirmedBroken: !bareWorkscribeWorks(),
  }
}
