// Reading and writing a PowerShell profile without changing anything but the Workscribe block. Windows PowerShell 5.1
// writes UTF-16 files (`>` and `Out-File`), editors write UTF-8 with or without a byte order mark, and a file may use
// CRLF or LF, so the file is decoded the way it was written and put back the same way.
import fs from 'fs'
import path from 'path'
import { renameWithRetry } from '../utils/locked-files'

export type ProfileEncoding = 'utf8' | 'utf8-bom' | 'utf16le' | 'utf16be'
export type LineEnding = '\n' | '\r\n'

export interface ProfileText {
  /** The file's text with every line ending as `\n` */
  text: string
  encoding: ProfileEncoding
  /** What to write the line endings back as */
  eol: LineEnding
}

const UTF8_BOM = Buffer.from([0xef, 0xbb, 0xbf])

function swapBytes(buffer: Buffer): Buffer {
  const swapped = Buffer.from(buffer)
  swapped.swap16()
  return swapped
}

/** Decodes a profile by its byte order mark; none is UTF-8. A file with mixed endings is read as its majority's. */
export function decodeProfile(buffer: Buffer): ProfileText {
  let encoding: ProfileEncoding = 'utf8'
  let raw: string
  if (buffer.subarray(0, 3).equals(UTF8_BOM)) {
    encoding = 'utf8-bom'
    raw = buffer.subarray(3).toString('utf-8')
  } else if (buffer[0] === 0xff && buffer[1] === 0xfe) {
    encoding = 'utf16le'
    raw = buffer.subarray(2).toString('utf16le')
  } else if (buffer[0] === 0xfe && buffer[1] === 0xff) {
    encoding = 'utf16be'
    const body = buffer.subarray(2)
    raw = swapBytes(body.length % 2 === 0 ? body : body.subarray(0, body.length - 1)).toString('utf16le')
  } else {
    raw = buffer.toString('utf-8')
  }
  const crlf = (raw.match(/\r\n/g) ?? []).length
  const lf = (raw.match(/\n/g) ?? []).length - crlf
  return { text: raw.replace(/\r\n/g, '\n'), encoding, eol: crlf > lf ? '\r\n' : '\n' }
}

/** The bytes of a profile in its own encoding and line ending. */
export function encodeProfile({ text, encoding, eol }: ProfileText): Buffer {
  const withEol = eol === '\r\n' ? text.replace(/\n/g, '\r\n') : text
  if (encoding === 'utf16le') return Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(withEol, 'utf16le')])
  if (encoding === 'utf16be') {
    return Buffer.concat([Buffer.from([0xfe, 0xff]), swapBytes(Buffer.from(withEol, 'utf16le'))])
  }
  const body = Buffer.from(withEol, 'utf-8')
  return encoding === 'utf8-bom' ? Buffer.concat([UTF8_BOM, body]) : body
}

/** What a profile that doesn't exist yet is made as: UTF-8 with a mark, which both editions read the same. */
export function newProfile(): ProfileText {
  return { text: '', encoding: 'utf8-bom', eol: '\r\n' }
}

/** A profile as it is on disk, or null when there is none (or it can't be read). */
export function readProfile(file: string): ProfileText | null {
  try {
    return decodeProfile(fs.readFileSync(file))
  } catch {
    return null
  }
}

/**
 * Writes a profile beside itself and renames it into place, so an editor or sync client that holds the file leaves the
 * old one whole. A profile that is a link is written through, not replaced by a plain file.
 */
export function writeProfile(file: string, profile: ProfileText): void {
  let target = file
  try {
    target = fs.realpathSync(file)
  } catch {
    // Not there yet
  }
  fs.mkdirSync(path.dirname(target), { recursive: true })
  const temporary = `${target}.workscribe-tmp-${process.pid}`
  try {
    fs.writeFileSync(temporary, encodeProfile(profile))
    renameWithRetry(temporary, target)
  } catch (error) {
    fs.rmSync(temporary, { force: true })
    throw error
  }
}
