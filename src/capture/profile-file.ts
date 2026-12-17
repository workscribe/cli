// Reading and writing a PowerShell profile without changing anything but the Workscribe block. Windows PowerShell 5.1
// writes UTF-16 files (`>` and `Out-File`), editors write UTF-8 with or without a byte order mark, and a file may use
// CRLF or LF, so the file is decoded the way it was written and put back the same way.
import fs from 'fs'
import path from 'path'
import { renameWithRetry } from '../utils/locked-files'

export type ProfileEncoding = 'utf8' | 'utf8-bom' | 'utf16le' | 'utf16be'
export type LineEnding = '\n' | '\r\n'

export interface ProfileText {
  /** The bytes the file had when it was read; a write refuses when the file no longer holds them */
  bytes?: Buffer
  /** The file's text with every line ending as `\n` */
  text: string
  encoding: ProfileEncoding
  /** What to write the line endings back as */
  eol: LineEnding
}

const UTF8_BOM = Buffer.from([0xef, 0xbb, 0xbf])
const strictUtf8 = new TextDecoder('utf-8', { fatal: true })

/** UTF-8 text, or an error: bytes that aren't UTF-8 (an ANSI file) would come back as replacement characters. */
function utf8Of(buffer: Buffer): string {
  try {
    return strictUtf8.decode(buffer)
  } catch {
    throw new Error("it isn't valid UTF-8 or UTF-16 (an ANSI file?), so Workscribe left it alone")
  }
}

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
    raw = utf8Of(buffer.subarray(3))
  } else if (buffer[0] === 0xff && buffer[1] === 0xfe) {
    encoding = 'utf16le'
    raw = buffer.subarray(2).toString('utf16le')
  } else if (buffer[0] === 0xfe && buffer[1] === 0xff) {
    encoding = 'utf16be'
    const body = buffer.subarray(2)
    raw = swapBytes(body.length % 2 === 0 ? body : body.subarray(0, body.length - 1)).toString('utf16le')
  } else {
    raw = utf8Of(buffer)
  }
  const crlf = (raw.match(/\r\n/g) ?? []).length
  const lf = (raw.match(/\n/g) ?? []).length - crlf
  return { text: raw.replace(/\r\n/g, '\n'), encoding, eol: crlf > lf ? '\r\n' : '\n' }
}

/** The bytes of a profile in its own encoding and line ending. */
export function encodeProfile({ text, encoding, eol }: Pick<ProfileText, 'text' | 'encoding' | 'eol'>): Buffer {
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

/** A profile as it is on disk; null only when there is none. A file that can't be read or understood throws. */
export function readProfile(file: string): ProfileText | null {
  let bytes: Buffer
  try {
    bytes = fs.readFileSync(file)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ENOENT' || code === 'ENOTDIR') return null
    throw error
  }
  return { ...decodeProfile(bytes), bytes }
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
  if (profile.bytes !== undefined) {
    // An editor or sync client may have saved since this was read; its version is not ours to write over
    let current: Buffer | null = null
    try {
      current = fs.readFileSync(target)
    } catch {
      // Gone since
    }
    if (current === null || !current.equals(profile.bytes)) {
      throw new Error('it changed while Workscribe was editing it, so nothing was written — run workscribe init again')
    }
  }
  const temporary = `${target}.workscribe-tmp-${process.pid}`
  try {
    fs.writeFileSync(temporary, encodeProfile(profile))
    renameWithRetry(temporary, target)
  } catch (error) {
    fs.rmSync(temporary, { force: true })
    throw error
  }
}
