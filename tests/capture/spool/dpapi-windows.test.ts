// The one test that uses real DPAPI: a record encrypted by the hook's function, in each PowerShell edition there is, is
// decrypted by the import. Only Windows has DPAPI, so it runs in the Windows CI job and is skipped everywhere else.
import { describe, it, expect } from 'vitest'
import { spawnSync } from 'child_process'
import path from 'path'
import { createDpapiDecryptor, windowsPowerShellPath } from '../../../src/capture/spool/dpapi'
import { decodeSpoolLines, parseSpoolLine } from '../../../src/capture/spool/record'
import { record } from './helpers'

const CRYPTO_SCRIPT = path.resolve(__dirname, '../../../shell/spool-crypto.ps1')
const isWindows = process.platform === 'win32'
const WINDOWS_POWERSHELL = windowsPowerShellPath(process.env.SystemRoot ?? 'C:\\Windows')

/**
 * Encrypts the JSON the way the hook does: its function, dot-sourced, in the given PowerShell. The JSON goes in as base64
 * on the command line, not on standard input, whose characters follow the host's input code page.
 */
function encryptWith(executable: string, json: string): string {
  const script = CRYPTO_SCRIPT.replaceAll("'", "''")
  const jsonBase64 = Buffer.from(json, 'utf-8').toString('base64')
  const command =
    `. '${script}'; Protect-SpoolRecord -Json ` +
    `([System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${jsonBase64}')))`
  const child = spawnSync(
    executable,
    ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', command],
    { encoding: 'utf-8' }
  )
  if (child.status !== 0) throw new Error(`${executable} failed: ${child.stderr}`)
  return child.stdout.trim()
}

function isInstalled(executable: string): boolean {
  return spawnSync(executable, ['-NoLogo', '-NoProfile', '-Command', 'exit 0']).status === 0
}

const editions = isWindows
  ? [
      ['Windows PowerShell 5.1', WINDOWS_POWERSHELL],
      ['PowerShell 7', 'pwsh'],
    ].filter(([, executable]) => isInstalled(executable))
  : []

describe.runIf(isWindows)('records encrypted by the hook, decrypted by the import', () => {
  const decrypt = createDpapiDecryptor({ timeoutMs: 30_000 })

  it.each(editions)('written in %s', (_name, executable) => {
    const original = record({ cmd: 'echo "héllo" 日本語 && npm test', endedAt: '2026-12-05T09:14:09.870Z' })
    const line = encryptWith(executable, JSON.stringify(original))

    expect(line).toMatch(/^[A-Za-z0-9+/]+={0,2}$/)
    expect(line).not.toContain('npm test')
    expect(Buffer.from(line, 'base64').toString('utf-8')).not.toContain('npm test')

    const [decoded] = decodeSpoolLines([line], decrypt)
    expect(decoded.kind).toBe('text')
    expect(parseSpoolLine(decoded.kind === 'text' ? decoded.text : '')).toEqual(original)
  })

  it('decrypts a batch in one process, and calls bytes that are not DPAPI undecryptable', () => {
    const first = encryptWith(WINDOWS_POWERSHELL, JSON.stringify(record({ cmd: 'one' })))
    const second = encryptWith(WINDOWS_POWERSHELL, JSON.stringify(record({ cmd: 'two' })))

    const decoded = decodeSpoolLines([first, 'AAAAAAAAAAAA', second], decrypt)

    expect(decoded.map((entry) => entry.kind)).toEqual(['text', 'undecryptable', 'text'])
  })
})
