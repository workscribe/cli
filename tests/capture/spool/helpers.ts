import { DatabaseSync } from 'node:sqlite'
import path from 'path'
import type { SpoolFileSystem } from '../../../src/capture/spool/files'
import type { SpoolRecord } from '../../../src/capture/spool/record'

export const SPOOL = '/state/spool'
const NOW = Date.parse('2026-12-05T09:30:00.000Z')

/** A spool folder in memory: names to text and a modified time, with the failures a test asks for. */
export class MemorySpool implements SpoolFileSystem {
  files = new Map<string, { text: string; modifiedAtMs: number }>()
  renameFailures = new Set<string>()
  removeFailures = false
  statFailures = new Set<string>()
  /** Reads return at most this many bytes, as a read that stops short does */
  shortReadBytes: number | null = null
  removed: string[] = []

  add(name: string, text: string, modifiedAtMs = NOW): void {
    this.files.set(path.join(SPOOL, name), { text, modifiedAtMs })
  }

  textOf(name: string): string | undefined {
    return this.files.get(path.join(SPOOL, name))?.text
  }

  names(): string[] {
    return [...this.files.keys()].map((filePath) => path.basename(filePath)).sort()
  }

  list(directory: string): string[] {
    return directory === SPOOL ? this.names() : []
  }

  stat(filePath: string) {
    if (this.statFailures.has(path.basename(filePath))) return null
    const file = this.files.get(filePath)
    return file ? { size: Buffer.byteLength(file.text), modifiedAtMs: file.modifiedAtMs } : null
  }

  rename(from: string, to: string): void {
    if (this.renameFailures.has(path.basename(from))) throw new Error('EBUSY')
    const file = this.files.get(from)
    if (!file) throw new Error('ENOENT')
    this.files.delete(from)
    this.files.set(to, file)
  }

  remove(filePath: string): void {
    if (this.removeFailures) throw new Error('EBUSY')
    this.removed.push(path.basename(filePath))
    this.files.delete(filePath)
  }

  readFailures = new Set<string>()

  readRange(filePath: string, offset: number, length: number): Buffer {
    if (this.readFailures.has(path.basename(filePath))) throw new Error('ENOENT')
    const end = offset + Math.min(length, this.shortReadBytes ?? length)
    return Buffer.from(this.files.get(filePath)?.text ?? '').subarray(offset, end)
  }
}

export function record(overrides: Partial<SpoolRecord> = {}): SpoolRecord {
  return {
    v: 1,
    id: 'session:1',
    shell: 'pwsh',
    cmd: 'npm test',
    cwd: 'C:\\Users\\dev\\api',
    ok: true,
    exit: 0,
    startedAt: '2026-12-05T09:14:02.113Z',
    endedAt: '2026-12-05T09:14:09.870Z',
    branch: 'main',
    ...overrides,
  }
}

export const line = (overrides: Partial<SpoolRecord> = {}): string => `${JSON.stringify(record(overrides))}\n`

export function metaDatabase(): DatabaseSync {
  const db = new DatabaseSync(':memory:')
  db.exec('CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)')
  return db
}

export { NOW }
