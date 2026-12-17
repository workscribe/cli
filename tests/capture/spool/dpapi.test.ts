import { describe, it, expect, vi } from 'vitest'
import {
  createDpapiDecryptor,
  DECRYPT_SCRIPT,
  encodedDecryptScript,
  windowsPowerShellPath,
  type DpapiRun,
} from '../../../src/capture/spool/dpapi'

const base64 = (text: string): string => Buffer.from(text, 'utf-8').toString('base64')
const decryptor = (run: DpapiRun, overrides: { platform?: NodeJS.Platform } = {}) =>
  createDpapiDecryptor({ timeoutMs: 1500, platform: 'win32', systemRoot: 'C:\\Windows', run, ...overrides })

describe('the PowerShell decryptor', () => {
  it('runs Windows PowerShell by its full path, without profile or prompts, with every line on stdin', () => {
    const run = vi.fn<DpapiRun>(() => ({ status: 0, stdout: `OK ${base64('{}')}\nOK ${base64('{}')}\n` }))

    decryptor(run)(['AAAA', 'BBBB'])

    expect(run).toHaveBeenCalledTimes(1)
    const [executable, args, input, timeoutMs] = run.mock.calls[0]
    expect(executable).toBe('C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe')
    expect(args).toEqual(['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', encodedDecryptScript()])
    expect(input).toBe('AAAA\nBBBB\n')
    expect(timeoutMs).toBe(1500)
  })

  it('passes the script as base64 of UTF-16LE, which is what -EncodedCommand reads', () => {
    expect(Buffer.from(encodedDecryptScript(), 'base64').toString('utf16le')).toBe(DECRYPT_SCRIPT)
  })

  it('uses only syntax Windows PowerShell 5.1 reads', () => {
    expect(DECRYPT_SCRIPT).not.toMatch(/&&|\?\?|\?\.|\|\|/)
    expect(DECRYPT_SCRIPT).toContain('CurrentUser')
  })

  it('gives the text of each record that was decrypted, whatever characters it holds', () => {
    const json = '{"cmd":"echo héllo \\"wörld\\" 日本語\\n"}'
    const run: DpapiRun = () => ({ status: 0, stdout: `OK ${base64(json)}\r\n` })

    expect(decryptor(run)(['AAAA'])).toEqual([{ kind: 'text', text: json }])
  })

  it('says a line it could not decrypt is undecryptable, and still answers for the others', () => {
    const run: DpapiRun = () => ({ status: 0, stdout: `ERR\nOK ${base64('{}')}\n` })

    expect(decryptor(run)(['AAAA', 'BBBB'])).toEqual([{ kind: 'undecryptable' }, { kind: 'text', text: '{}' }])
  })

  it.each([
    ['a process that did not finish (a timeout, or it never started)', { status: null, stdout: '' }],
    ['a failing exit', { status: 1, stdout: `OK ${base64('{}')}\n` }],
    ['an answer for too few lines', { status: 0, stdout: `OK ${base64('{}')}\n` }],
    ['an answer for too many lines', { status: 0, stdout: 'ERR\nERR\nERR\n' }],
    ['no answer', { status: 0, stdout: '' }],
  ])('leaves every line for the next run after %s', (_name, result) => {
    expect(decryptor(() => result)(['AAAA', 'BBBB'])).toEqual([{ kind: 'unavailable' }, { kind: 'unavailable' }])
  })

  it('leaves the lines for the next run when starting the process throws', () => {
    const run: DpapiRun = () => {
      throw new Error('spawn ENOENT')
    }

    expect(decryptor(run)(['AAAA'])).toEqual([{ kind: 'unavailable' }])
  })

  it('cannot decrypt anything off Windows, so each line is skipped and no process starts', () => {
    const run = vi.fn<DpapiRun>()

    expect(decryptor(run, { platform: 'linux' })(['AAAA', 'BBBB'])).toEqual([
      { kind: 'undecryptable' },
      { kind: 'undecryptable' },
    ])
    expect(run).not.toHaveBeenCalled()
  })
})

describe('windowsPowerShellPath', () => {
  it('is under the system folder it is given, not found on PATH', () => {
    expect(windowsPowerShellPath('D:\\WINNT')).toBe('D:\\WINNT\\System32\\WindowsPowerShell\\v1.0\\powershell.exe')
  })
})
