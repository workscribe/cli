import { execFileSync } from 'child_process'

const DEFAULT_TIMEOUT_MS = 2000

/**
 * What git prints for `args` in `cwd`, trimmed — or null when it fails, times out or prints nothing. Git is started
 * directly with an argument array, never through a shell: no `cmd.exe` hop on Windows, and nothing in `args` is read
 * as shell syntax.
 */
export function gitOutput(args: string[], cwd: string, timeoutMs = DEFAULT_TIMEOUT_MS): string | null {
  try {
    return execFileSync('git', args, { cwd, timeout: timeoutMs, stdio: 'pipe', encoding: 'utf-8' }).trim() || null
  } catch {
    return null
  }
}
