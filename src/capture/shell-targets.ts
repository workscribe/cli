// Which shells `init`, `status` and `uninstall` act on (RFC §4.1). Pure: the machine is asked through what is passed in.
import path from 'path'
import os from 'os'

/** A shell and the rc file `init` writes its hook (and completions) into. */
export type ShellTarget = { name: string; rcFile: string }

/** A PowerShell edition found on this machine: its profile and the execution policy it runs under. */
export interface PowerShellTarget extends ShellTarget {
  /** What starts it: `pwsh` or `powershell` */
  executable: string
  /** `Get-ExecutionPolicy` for the edition, or null when it didn't say */
  executionPolicy: string | null
}

/** The version of the PowerShell hook, in the profile block and in the hook file (bump both templates with it) */
export const POWERSHELL_HOOK_VERSION = 4

/**
 * The version of the Git Bash hook (`shell/hook.gitbash`), numbered apart from `hook.bash`'s. Git Bash users on Windows
 * had `hook.bash` before this template existed; such a block is told apart by its settings line, whatever its number.
 */
export const GIT_BASH_HOOK_VERSION = 5

/** Whether a bash on this platform is Git Bash, which spools instead of starting Workscribe (WSL is a Linux install). */
export function isGitBash(shellName: string, platform: NodeJS.Platform = process.platform): boolean {
  return platform === 'win32' && shellName === 'bash'
}

export const POWERSHELL_NAMES = ['pwsh', 'powershell'] as const
const POSIX_NAMES = ['zsh', 'bash', 'fish']

/** A shell's name from a path or command: the last `/` or `\` segment, lower case, without `.exe`. */
export function shellNameOf(shell: string): string {
  const lastSegment = shell.split(/[\\/]/).at(-1) ?? ''
  return lastSegment.toLowerCase().replace(/\.exe$/, '')
}

export function isPowerShellName(name: string): boolean {
  return (POWERSHELL_NAMES as readonly string[]).includes(name)
}

/** The rc file of a POSIX shell, or null for a name that isn't one. */
export function posixTargetOf(name: string, home: string = os.homedir()): ShellTarget | null {
  if (name === 'zsh') return { name, rcFile: path.join(home, '.zshrc') }
  if (name === 'bash') return { name, rcFile: path.join(home, '.bashrc') }
  if (name === 'fish') return { name, rcFile: path.join(home, '.config', 'fish', 'conf.d', 'workscribe.fish') }
  return null
}

/** The shell `$SHELL` names (the first of zsh, bash and fish that its value contains), as `init` has always read it. */
export function posixTargetOfShellVariable(shell: string, home: string = os.homedir()): ShellTarget | null {
  const name = POSIX_NAMES.find((candidate) => shell.includes(candidate))
  return name ? posixTargetOf(name, home) : null
}

export interface ShellTargetOptions {
  platform: NodeJS.Platform
  env: NodeJS.ProcessEnv
  home?: string
  /** What `--shell` said, if anything */
  requested?: string | null
}

/** Whether the shells to act on are the PowerShell editions rather than the one `$SHELL` names. */
export function wantsPowerShell({ platform, env, requested }: ShellTargetOptions): boolean {
  if (requested) return isPowerShellName(shellNameOf(requested))
  // No $SHELL on Windows is PowerShell or cmd.exe; `PSModulePath` is set machine-wide there, so it says nothing
  return platform === 'win32' && !env.SHELL
}

export interface ShellChoice {
  /** The POSIX shell to use, when PowerShell isn't what was asked for */
  posix: ShellTarget | null
  powerShell: boolean
  /** The PowerShell edition `--shell` named, if it named one */
  edition: string | null
  /** Why `--shell` can't be used here */
  error: string | null
}

/** Decides between the POSIX shell and the PowerShell editions; the editions themselves are found by the caller. */
export function chooseShell(options: ShellTargetOptions): ShellChoice {
  const { platform, env, requested } = options
  const home = options.home ?? os.homedir()
  if (requested) {
    const name = shellNameOf(requested)
    if (isPowerShellName(name)) {
      if (platform !== 'win32') {
        return {
          posix: null,
          powerShell: false,
          edition: null,
          error: 'PowerShell capture is only available on Windows for now. Use --shell zsh, bash or fish here.',
        }
      }
      return { posix: null, powerShell: true, edition: name, error: null }
    }
    const posix = posixTargetOf(name, home)
    if (!posix) {
      return {
        posix: null,
        powerShell: false,
        edition: null,
        error: `Unknown shell "${requested}". Supported: zsh, bash, fish, pwsh, powershell`,
      }
    }
    return { posix, powerShell: false, edition: null, error: null }
  }
  if (wantsPowerShell(options)) return { posix: null, powerShell: true, edition: null, error: null }
  return { posix: posixTargetOfShellVariable(env.SHELL ?? '', home), powerShell: false, edition: null, error: null }
}
