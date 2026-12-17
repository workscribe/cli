import { describe, it, expect } from 'vitest'
import {
  decodeSpoolLines,
  dialectOfShell,
  isEncryptedLine,
  type SpoolDecryptor,
  durationOf,
  exitCodeOf,
  parseSpoolLine,
  SPOOL_FILE_CAP_BYTES,
  SPOOL_RECORD_MAX_AGE_MS,
} from '../../../src/capture/spool/record'
import { record } from './helpers'

describe('parseSpoolLine', () => {
  it('reads a version 1 record, with or without a branch', () => {
    expect(parseSpoolLine(JSON.stringify(record()))).toEqual(record())
    const { branch: _branch, ...noBranch } = record()
    expect(parseSpoolLine(JSON.stringify(noBranch))).toEqual(noBranch)
    expect(parseSpoolLine(JSON.stringify(record({ branch: null })))?.branch).toBeNull()
  })

  it.each([
    ['empty', ''],
    ['not JSON', '{"v":1,'],
    ['an array', '[]'],
    ['another version', JSON.stringify({ ...record(), v: 2 })],
    ['no command', JSON.stringify({ ...record(), cmd: '' })],
    ['a blank command', JSON.stringify({ ...record(), cmd: '   ' })],
    ['a time that is not one', JSON.stringify({ ...record(), endedAt: 'yesterday' })],
    ['a missing folder', JSON.stringify({ ...record(), cwd: undefined })],
    ['an exit that is text', JSON.stringify({ ...record(), exit: 'one' })],
    ['a branch that is a number', JSON.stringify({ ...record(), branch: 5 })],
    ['a line over 64 KB', JSON.stringify({ ...record(), cmd: 'x'.repeat(70_000) })],
  ])('reads %s as no record', (_name, text) => {
    expect(parseSpoolLine(text)).toBeNull()
  })
})

describe('dialectOfShell', () => {
  it.each([
    ['pwsh', 'pwsh'],
    ['powershell', 'pwsh'],
    ['PWSH', 'pwsh'],
    ['bash', 'posix'],
    ['zsh', 'posix'],
  ])('reads a record from %s as %s', (shell, dialect) => {
    expect(dialectOfShell(shell)).toBe(dialect)
  })
})

describe('exitCodeOf', () => {
  it('is the exit the hook read, else 0 for a success and "failed, code unknown" for a failure', () => {
    expect(exitCodeOf({ ok: false, exit: 2 })).toBe(2)
    expect(exitCodeOf({ ok: true, exit: null })).toBe(0)
    expect(exitCodeOf({ ok: false, exit: null })).toBe(-1)
  })
})

describe('durationOf', () => {
  it('is how long the command ran, never below zero', () => {
    expect(durationOf(record())).toBe(7757)
    expect(durationOf(record({ startedAt: '2026-12-05T09:20:00.000Z' }))).toBe(0)
  })
})

describe('the limits the hooks write to', () => {
  it('are 5 MB a file and 24 hours a record', () => {
    expect(SPOOL_FILE_CAP_BYTES).toBe(5 * 1024 * 1024)
    expect(SPOOL_RECORD_MAX_AGE_MS).toBe(24 * 60 * 60 * 1000)
  })
})

describe('decodeSpoolLines', () => {
  const neverCalled: SpoolDecryptor = () => {
    throw new Error('nothing here is encrypted')
  }

  it('passes plaintext JSON through without starting a decryptor', () => {
    expect(decodeSpoolLines(['{"v":1}', '{"v":2}'], neverCalled)).toEqual([
      { kind: 'text', text: '{"v":1}' },
      { kind: 'text', text: '{"v":2}' },
    ])
  })

  it('calls for what is neither JSON nor base64 an invalid line, and does not ask the decryptor', () => {
    expect(decodeSpoolLines(['not a record!', ''], neverCalled)).toEqual([{ kind: 'invalid' }, { kind: 'invalid' }])
  })

  it('sends every encrypted line to the decryptor in one call, in order, between plaintext ones', () => {
    const calls: string[][] = []
    const decrypt: SpoolDecryptor = (lines) => {
      calls.push(lines)
      return lines.map((line) => ({ kind: 'text', text: `{"decrypted":"${line}"}` }))
    }

    const decoded = decodeSpoolLines(['AAAA', '{"plain":true}', 'BBBB=', 'garbage!'], decrypt)

    expect(calls).toEqual([['AAAA', 'BBBB=']])
    expect(decoded).toEqual([
      { kind: 'text', text: '{"decrypted":"AAAA"}' },
      { kind: 'text', text: '{"plain":true}' },
      { kind: 'text', text: '{"decrypted":"BBBB="}' },
      { kind: 'invalid' },
    ])
  })

  it("keeps the decryptor's verdict for each line: one unreadable record does not spoil the rest", () => {
    const decrypt: SpoolDecryptor = () => [{ kind: 'undecryptable' }, { kind: 'text', text: '{}' }]

    expect(decodeSpoolLines(['AAAA', 'BBBB'], decrypt)).toEqual([
      { kind: 'undecryptable' },
      { kind: 'text', text: '{}' },
    ])
  })

  it('reads a decryptor that answered for the wrong number of lines as not having run', () => {
    const decrypt: SpoolDecryptor = () => [{ kind: 'text', text: '{}' }]

    expect(decodeSpoolLines(['AAAA', 'BBBB'], decrypt)).toEqual([{ kind: 'unavailable' }, { kind: 'unavailable' }])
  })
})

describe('isEncryptedLine', () => {
  it('is base64 and nothing else', () => {
    expect(isEncryptedLine('AQAAANCMnd8BFdERjHoAwE/Cl+sBAAAA==')).toBe(true)
    expect(isEncryptedLine('{"v":1}')).toBe(false)
    expect(isEncryptedLine('has space')).toBe(false)
    expect(isEncryptedLine('')).toBe(false)
  })
})
