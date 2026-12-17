// RFC §3.3 D6: the spool is never part of a copy. It holds commands before redaction, so no bug report, backup or
// export may carry it, whichever folders the layout puts it in. These fail if a change makes any of them reach for it.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'fs'
import path from 'path'

const folders = vi.hoisted(() => {
  const root = `${process.env.TMPDIR ?? '/tmp'}/spool-privacy-${process.pid}`
  return { root, data: `${root}/data`, state: `${root}/state`, spool: `${root}/state/spool` }
})

vi.mock('../../src/utils/paths', () => ({
  WORKSCRIBE_DIR: folders.data,
  DEBUG_LOG_PATH: `${folders.state}/debug.log`,
  CONFIG_PATH: `${folders.data}/config.json`,
  EXPORTS_DIR: `${folders.data}/exports`,
  BACKUPS_DIR: `${folders.data}/backups`,
  SPOOL_DIR: folders.spool,
}))
vi.mock('../../src/config', () => ({ readConfig: vi.fn() }))

import { Command } from 'commander'
import { readConfig } from '../../src/config'
import { registerBugReport } from '../../src/cli/bug-report'
import { ensureBackup } from '../../src/db/jobs/backup'
import { ingestSpool } from '../../src/capture/spool/ingest'
import { resolveDataDirs } from '../../src/utils/data-dirs'
import { isInsideFolder } from '../../src/utils/path-key'
import { createTestConfig } from '../helpers/config'
import { line, metaDatabase, NOW } from '../capture/spool/helpers'

const MARKER = 'curl -H "Authorization: Bearer SPOOLED-SECRET-MARKER" https://example.test'
const SPOOL_FILE = path.join(folders.spool, '20261205-session.jsonl')

function filesUnder(directory: string): string[] {
  if (!fs.existsSync(directory)) return []
  return fs
    .readdirSync(directory, { withFileTypes: true })
    .flatMap((entry) =>
      entry.isDirectory() ? filesUnder(path.join(directory, entry.name)) : [path.join(directory, entry.name)]
    )
}

beforeEach(() => {
  fs.rmSync(folders.root, { recursive: true, force: true })
  fs.mkdirSync(folders.spool, { recursive: true })
  fs.writeFileSync(SPOOL_FILE, line({ cmd: MARKER }))
  vi.mocked(readConfig).mockReturnValue(createTestConfig())
})

afterEach(() => fs.rmSync(folders.root, { recursive: true, force: true }))

describe('the spool is kept out of every copy (D6)', () => {
  it('is in no bug report', async () => {
    const program = new Command()
    program.exitOverride()
    registerBugReport(program)
    await program.parseAsync(['bug-report'], { from: 'user' })

    const reports = filesUnder(folders.data)
    expect(reports).toHaveLength(1)
    const report = fs.readFileSync(reports[0], 'utf-8')
    expect(report).not.toContain('SPOOLED-SECRET-MARKER')
    expect(report).not.toContain(folders.spool)
  })

  it('is in no backup, even after its records were imported', () => {
    const db = metaDatabase()
    // At the time the record says it ended, so it is imported and not expired
    const imported = ingestSpool({
      spoolDirectory: folders.spool,
      getDatabase: () => db,
      now: () => NOW,
      owner: 'test',
      capture: () => 'stored',
    })
    expect(imported.stored).toBe(1)
    // The import's own state lives in the database, so what it kept must not be the commands
    const outcome = ensureBackup(db, { directory: `${folders.data}/backups`, cliVersion: '9.9.9' })

    expect(outcome.status).toBe('created')
    const copies = filesUnder(`${folders.data}/backups`)
    expect(copies).toHaveLength(1)
    expect(fs.readFileSync(copies[0]).includes('SPOOLED-SECRET-MARKER')).toBe(false)
    expect(copies.some((copy) => copy.startsWith(folders.spool))).toBe(false)
  })

  it('has a folder that no export or backup folder holds, in every layout', () => {
    const layouts = [
      resolveDataDirs({ homeDir: '/home/dev', env: {}, exists: () => true, platform: 'linux' }),
      resolveDataDirs({ homeDir: '/home/dev', env: {}, exists: () => false, platform: 'linux' }),
      resolveDataDirs({
        homeDir: 'C:\\Users\\dev',
        env: { LOCALAPPDATA: 'C:\\Users\\dev\\AppData\\Local', APPDATA: 'C:\\Users\\dev\\AppData\\Roaming' },
        exists: () => false,
        platform: 'win32',
      }),
    ]
    for (const layout of layouts) {
      const platform = layout.stateDir.includes('\\') ? 'win32' : 'linux'
      const spool = (platform === 'win32' ? path.win32 : path.posix).join(layout.stateDir, 'spool')
      for (const copyFolder of ['exports', 'backups']) {
        const copies = (platform === 'win32' ? path.win32 : path.posix).join(layout.dataDir, copyFolder)
        expect(isInsideFolder(spool, copies, platform)).toBe(false)
        expect(isInsideFolder(copies, spool, platform)).toBe(false)
      }
    }
  })

  it('is not named by any module that writes a copy', () => {
    const copyWriters = [
      'src/cli/bug-report.ts',
      'src/cli/export.ts',
      'src/db/jobs/backup.ts',
      'src/summary/export-file.ts',
    ]
    for (const source of copyWriters) {
      const text = fs.readFileSync(path.resolve(__dirname, '../..', source), 'utf-8')
      expect(text, `${source} must not read the spool`).not.toMatch(/SPOOL_DIR|capture\/spool|['"`]spool['"`]/)
    }
  })
})

describe('the real spool folder', () => {
  it('is its own folder, not inside the exports or backups', async () => {
    const real = await vi.importActual<typeof import('../../src/utils/paths')>('../../src/utils/paths')
    expect(isInsideFolder(real.SPOOL_DIR, real.EXPORTS_DIR)).toBe(false)
    expect(isInsideFolder(real.SPOOL_DIR, real.BACKUPS_DIR)).toBe(false)
  })
})
