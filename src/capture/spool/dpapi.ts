// Reading what a PowerShell hook encrypted (RFC §3.3 D2). Node has no DPAPI and a native addon would break
// `npm install -g`, so a batch of lines goes to Windows PowerShell 5.1, which every Windows machine has, in one call.
// DPAPI blobs are the same in both editions: a record written in pwsh 7 decrypts here.
import { spawnSync } from 'child_process'
import path from 'path'
import type { Decryption, SpoolDecryptor } from './record'

/** Read commands wait this long for the decrypt (one `powershell.exe` start and a few records); `_ingest` waits longer. */
export const READ_COMMAND_DECRYPT_TIMEOUT_MS = 1500
export const BACKGROUND_DECRYPT_TIMEOUT_MS = 10_000
const MAX_OUTPUT_BYTES = 64 * 1024 * 1024
const OK_PREFIX = 'OK '

/**
 * One answer per input line, in order: `OK <base64 of the UTF-8 JSON>` or `ERR`. Base64 both ways, so no console code page
 * can change a character. Valid in Windows PowerShell 5.1: no `&&`, `?:` or `?.`.
 */
export const DECRYPT_SCRIPT = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Security
$text = [Console]::In.ReadToEnd()
foreach ($line in ($text -split "\`n")) {
  $trimmed = $line.Trim()
  if ($trimmed.Length -eq 0) { continue }
  try {
    $bytes = [Convert]::FromBase64String($trimmed)
    $plain = [System.Security.Cryptography.ProtectedData]::Unprotect($bytes, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser)
    [Console]::Out.WriteLine('OK ' + [Convert]::ToBase64String($plain))
  } catch {
    [Console]::Out.WriteLine('ERR')
  }
}
`

export interface DpapiRunResult {
  /** The process's exit code; null when it didn't finish (a timeout, or it never started) */
  status: number | null
  stdout: string
}

export type DpapiRun = (executable: string, args: string[], input: string, timeoutMs: number) => DpapiRunResult

const runWithSpawnSync: DpapiRun = (executable, args, input, timeoutMs) => {
  const child = spawnSync(executable, args, {
    input,
    encoding: 'utf-8',
    timeout: timeoutMs,
    maxBuffer: MAX_OUTPUT_BYTES,
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'ignore'],
  })
  return { status: child.error ? null : child.status, stdout: child.stdout ?? '' }
}

/** The script as PowerShell's `-EncodedCommand` wants it: base64 of UTF-16LE. */
export const encodedDecryptScript = (): string => Buffer.from(DECRYPT_SCRIPT, 'utf16le').toString('base64')

/** Windows PowerShell by its full path under the system folder, so nothing on `PATH` can stand in for it. */
export function windowsPowerShellPath(systemRoot: string): string {
  return path.win32.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
}

export interface DpapiOptions {
  timeoutMs: number
  platform?: NodeJS.Platform
  systemRoot?: string
  run?: DpapiRun
}

const unavailable = (count: number): Decryption[] => Array.from({ length: count }, () => ({ kind: 'unavailable' }))

/** One answer per line of the process's output, or null when it isn't one for each line sent. */
function parseAnswers(stdout: string, expected: number): Decryption[] | null {
  const answers = stdout.split(/\r?\n/).filter((line) => line !== '')
  if (answers.length !== expected) return null
  return answers.map((answer): Decryption => {
    if (!answer.startsWith(OK_PREFIX)) return { kind: 'undecryptable' }
    return { kind: 'text', text: Buffer.from(answer.slice(OK_PREFIX.length), 'base64').toString('utf-8') }
  })
}

/**
 * The decryptor for this machine. Not Windows: nothing can be decrypted, now or later, so each line is skipped and counted.
 * On Windows, a process that didn't run, ran out of time, failed or answered for the wrong number of lines says nothing
 * about any record, so every line is left unread for the next run.
 */
export function createDpapiDecryptor(options: DpapiOptions): SpoolDecryptor {
  const { timeoutMs, platform = process.platform, run = runWithSpawnSync } = options
  return (encryptedLines) => {
    if (platform !== 'win32') return encryptedLines.map((): Decryption => ({ kind: 'undecryptable' }))
    const systemRoot = options.systemRoot ?? process.env.SystemRoot ?? 'C:\\Windows'
    const args = ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', encodedDecryptScript()]
    try {
      const result = run(windowsPowerShellPath(systemRoot), args, `${encryptedLines.join('\n')}\n`, timeoutMs)
      if (result.status !== 0) return unavailable(encryptedLines.length)
      return parseAnswers(result.stdout, encryptedLines.length) ?? unavailable(encryptedLines.length)
    } catch {
      return unavailable(encryptedLines.length)
    }
  }
}
