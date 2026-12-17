import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import {
  decodeProfile,
  encodeProfile,
  newProfile,
  readProfile,
  writeProfile,
  type ProfileEncoding,
} from '../../src/capture/profile-file'

const SAMPLE = '# my profile\nSet-Alias g git\n# café 日本語\n'

describe('decodeProfile and encodeProfile', () => {
  it.each<[ProfileEncoding, string]>([
    ['utf8', 'LF'],
    ['utf8-bom', 'CRLF'],
    ['utf16le', 'CRLF'],
    ['utf16be', 'LF'],
  ])('puts back %s with %s exactly as it was read', (encoding, eol) => {
    const original = encodeProfile({ text: SAMPLE, encoding, eol: eol === 'CRLF' ? '\r\n' : '\n' })

    const decoded = decodeProfile(original)

    expect(decoded).toEqual({ text: SAMPLE, encoding, eol: eol === 'CRLF' ? '\r\n' : '\n' })
    expect(encodeProfile(decoded).equals(original)).toBe(true)
  })

  it('reads a UTF-16 file the way Windows PowerShell 5.1 writes it', () => {
    const bytes = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('echo hi\r\n', 'utf16le')])

    expect(decodeProfile(bytes)).toEqual({ text: 'echo hi\n', encoding: 'utf16le', eol: '\r\n' })
  })

  it('takes a file with no mark for UTF-8, and an empty one too', () => {
    expect(decodeProfile(Buffer.from('é\n'))).toEqual({ text: 'é\n', encoding: 'utf8', eol: '\n' })
    expect(decodeProfile(Buffer.alloc(0))).toEqual({ text: '', encoding: 'utf8', eol: '\n' })
  })

  it('uses the line ending most lines have', () => {
    expect(decodeProfile(Buffer.from('a\r\nb\r\nc\n')).eol).toBe('\r\n')
    expect(decodeProfile(Buffer.from('a\nb\nc\r\n')).eol).toBe('\n')
  })

  it('does not fail on a UTF-16 file cut in the middle of a character', () => {
    expect(() => decodeProfile(Buffer.from([0xfe, 0xff, 0x00, 0x61, 0x00]))).not.toThrow()
  })
})

describe('writing a profile', () => {
  let folder: string

  beforeEach(() => {
    folder = fs.mkdtempSync(path.join(os.tmpdir(), 'workscribe-profile-'))
  })
  afterEach(() => {
    fs.rmSync(folder, { recursive: true, force: true })
  })

  it('makes the folder and a UTF-8 file with a mark and CRLF when there was none', () => {
    const file = path.join(folder, 'Documents', 'PowerShell', 'profile.ps1')

    writeProfile(file, { ...newProfile(), text: 'one\ntwo\n' })

    expect([...fs.readFileSync(file).subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf])
    expect(fs.readFileSync(file, 'utf-8')).toBe('\uFEFFone\r\ntwo\r\n')
    expect(readProfile(file)).toMatchObject({ text: 'one\ntwo\n', encoding: 'utf8-bom', eol: '\r\n' })
  })

  it('leaves no temporary file behind', () => {
    const file = path.join(folder, 'profile.ps1')

    writeProfile(file, { ...newProfile(), text: 'x\n' })

    expect(fs.readdirSync(folder)).toEqual(['profile.ps1'])
  })

  it('writes through a link instead of replacing it with a plain file', () => {
    const real = path.join(folder, 'dotfiles-profile.ps1')
    const link = path.join(folder, 'profile.ps1')
    fs.writeFileSync(real, 'old\n')
    try {
      fs.symlinkSync(real, link)
    } catch {
      return // a Windows account that may not make links
    }

    writeProfile(link, { text: 'new\n', encoding: 'utf8', eol: '\n' })

    expect(fs.lstatSync(link).isSymbolicLink()).toBe(true)
    expect(fs.readFileSync(real, 'utf-8')).toBe('new\n')
  })

  it('has nothing to read for a file that is not there', () => {
    expect(readProfile(path.join(folder, 'missing.ps1'))).toBeNull()
  })

  it('refuses a file that is not UTF-8 or UTF-16 (an ANSI profile) instead of garbling it', () => {
    const file = path.join(folder, 'profile.ps1')
    fs.writeFileSync(file, Buffer.from([0x23, 0x20, 0x4a, 0x6f, 0x73, 0xe9, 0x0a]))

    expect(() => readProfile(file)).toThrow(/ANSI/)
  })

  it('does not call a file it cannot read missing', () => {
    expect(() => readProfile(folder)).toThrow()
  })

  it('refuses to write over a profile that changed since it was read', () => {
    const file = path.join(folder, 'profile.ps1')
    fs.writeFileSync(file, 'old\n')
    const profile = readProfile(file)!
    fs.writeFileSync(file, 'an edit made meanwhile\n')

    expect(() => writeProfile(file, { ...profile, text: 'new\n' })).toThrow(/changed while Workscribe was editing/)
    expect(fs.readFileSync(file, 'utf-8')).toBe('an edit made meanwhile\n')
  })

  it('writes when the file is as it was read', () => {
    const file = path.join(folder, 'profile.ps1')
    fs.writeFileSync(file, 'old\n')
    const profile = readProfile(file)!

    writeProfile(file, { ...profile, text: 'new\n' })

    expect(fs.readFileSync(file, 'utf-8')).toBe('new\n')
  })
})
