import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest'

// Real SQLite and the real capture path, like threads-database.test.ts: a spool a hook wrote becomes events with the
// recorded time, branch and dialect. The data folder points at a temp folder before the modules load.
const temp = vi.hoisted(async () => {
  const fs = await import('fs')
  const os = await import('os')
  const path = await import('path')
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'workscribe-spool-'))
  return { directory, databasePath: path.join(directory, 'workscribe.db'), spool: path.join(directory, 'spool') }
})
vi.mock('../../../src/utils/paths', async () => {
  const { directory, databasePath, spool } = await temp
  return {
    WORKSCRIBE_DIR: directory,
    DB_PATH: databasePath,
    SPOOL_DIR: spool,
    PAUSE_FLAG_PATH: `${directory}/paused`,
    CONFIG_PATH: `${directory}/config.json`,
  }
})
vi.mock('../../../src/config', async () => {
  const { createTestConfig } = await import('../../helpers/config')
  return { readConfig: vi.fn(() => createTestConfig()) }
})
vi.mock('../../../src/config/registry', () => ({ loadAIToolRegistry: vi.fn(() => []) }))

import fs from 'fs'
import path from 'path'
import { captureCommand } from '../../../src/capture'
import { getDb } from '../../../src/db'
import { runSpoolIngest } from '../../../src/cli/spool-ingest'
import { readConfig } from '../../../src/config'
import { createTestConfig } from '../../helpers/config'
import { line, record } from './helpers'

interface StoredEvent {
  command: string
  captured_at: string
  branch: string | null
  exit_code: number | null
  duration_ms: number | null
  category: string
  metadata: string | null
}

let spoolDirectory: string
beforeAll(async () => {
  // The records ended on the 5th: a record older than 24 hours is dropped, so the clock is that afternoon
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-05T11:00:00.000Z') })
  spoolDirectory = (await temp).spool
  fs.mkdirSync(spoolDirectory, { recursive: true })
})
afterAll(async () => {
  vi.useRealTimers()
  // Closed first: Windows won't delete a database file that is open
  getDb().close()
  fs.rmSync((await temp).directory, { recursive: true, force: true })
})

const events = (): StoredEvent[] =>
  getDb()
    .prepare('SELECT command, captured_at, branch, exit_code, duration_ms, category, metadata FROM events ORDER BY id')
    .all() as unknown as StoredEvent[]

function write(name: string, text: string): void {
  fs.writeFileSync(path.join(spoolDirectory, name), text)
}

describe('importing a spool through the capture path', () => {
  it('stores each record with the time it ended, its branch, its exit and its dialect', () => {
    write(
      '20261205-a.jsonl',
      line({
        cmd: 'Get-ChildItem src',
        cwd: spoolDirectory,
        branch: 'feat/WOR-9-x',
        endedAt: '2026-12-05T09:14:09.870Z',
      }) +
        line({
          cmd: 'npm test',
          cwd: spoolDirectory,
          ok: false,
          exit: 1,
          branch: null,
          endedAt: '2026-12-05T09:20:00.000Z',
        }) +
        line({
          shell: 'bash',
          cmd: 'git status',
          cwd: spoolDirectory,
          branch: 'main',
          endedAt: '2026-12-05T09:30:00.000Z',
        })
    )

    const result = runSpoolIngest({ spoolDirectory, budgetMs: 5000 })

    expect(result).toMatchObject({ stored: 3, remaining: 0 })
    const [listing, tests, status] = events()
    expect(listing).toMatchObject({
      command: 'Get-ChildItem src',
      captured_at: '2026-12-05T09:14:09.870Z',
      branch: 'feat/WOR-9-x',
      category: 'exploring',
      duration_ms: 7757,
    })
    expect(JSON.parse(listing.metadata ?? '{}')).toMatchObject({ dialect: 'pwsh' })
    expect(tests).toMatchObject({ exit_code: 1, branch: null, captured_at: '2026-12-05T09:20:00.000Z' })
    expect(status.captured_at).toBe('2026-12-05T09:30:00.000Z')
    expect(JSON.parse(status.metadata ?? '{}')).not.toHaveProperty('dialect')
    expect(fs.readdirSync(spoolDirectory)).toEqual([])
  })

  it('imports a record older than the newest row, and a replay stores nothing twice', () => {
    const before = events().length
    write('20261205-b.jsonl', line({ cmd: 'make build', cwd: spoolDirectory, endedAt: '2026-12-05T08:00:00.000Z' }))

    runSpoolIngest({ spoolDirectory, budgetMs: 5000 })
    runSpoolIngest({ spoolDirectory, budgetMs: 5000 })

    const stored = events()
    expect(stored).toHaveLength(before + 1)
    expect(stored.at(-1)).toMatchObject({ command: 'make build', captured_at: '2026-12-05T08:00:00.000Z' })
  })

  it('keeps the same command from two sessions that ended minutes apart, and drops a real duplicate', () => {
    const before = events().length
    write('20261205-c.jsonl', line({ cmd: 'echo shared', cwd: spoolDirectory, endedAt: '2026-12-05T10:00:00.000Z' }))
    write('20261205-d.jsonl', line({ cmd: 'echo shared', cwd: spoolDirectory, endedAt: '2026-12-05T10:05:00.000Z' }))
    write('20261205-e.jsonl', line({ cmd: 'echo shared', cwd: spoolDirectory, endedAt: '2026-12-05T10:05:02.000Z' }))

    runSpoolIngest({ spoolDirectory, budgetMs: 5000 })

    expect(
      events()
        .slice(before)
        .map((event) => event.captured_at)
    ).toEqual(['2026-12-05T10:00:00.000Z', '2026-12-05T10:05:00.000Z'])
  })

  it('does nothing while capture.spool is off, and the files wait', () => {
    vi.mocked(readConfig).mockReturnValueOnce({
      ...createTestConfig(),
      capture: { ...createTestConfig().capture, spool: false },
    })
    write('20261205-f.jsonl', line({ cmd: 'waits', cwd: spoolDirectory }))

    expect(runSpoolIngest({ spoolDirectory, budgetMs: 5000 })).toBeNull()
    expect(fs.readdirSync(spoolDirectory)).toEqual(['20261205-f.jsonl'])
    fs.rmSync(path.join(spoolDirectory, '20261205-f.jsonl'))
  })

  it('stores a record with no branch by asking git, which finds none in a folder that is no repo', () => {
    write(
      '20261205-g.jsonl',
      `${JSON.stringify({ ...record({ cmd: 'make lint-all', cwd: spoolDirectory, endedAt: '2026-12-05T10:30:00.000Z' }), branch: undefined })}\n`
    )

    runSpoolIngest({ spoolDirectory, budgetMs: 5000 })

    expect(events().at(-1)).toMatchObject({ command: 'make lint-all', branch: null })
  })

  it('stores a record that ended in the future as ending now', () => {
    write('20261205-h.jsonl', line({ cmd: 'make future', cwd: spoolDirectory, endedAt: '2026-12-05T12:00:00.000Z' }))

    runSpoolIngest({ spoolDirectory, budgetMs: 5000 })

    expect(events().at(-1)).toMatchObject({ command: 'make future', captured_at: '2026-12-05T11:00:00.000Z' })
  })

  it('stores a replayed record once, even when another event was stored after it', () => {
    const before = events().length
    const replayed = line({ cmd: 'make replayed', cwd: spoolDirectory, endedAt: '2026-12-05T10:40:00.000Z' })
    write('20261205-i.jsonl', replayed)
    runSpoolIngest({ spoolDirectory, budgetMs: 5000 })
    captureCommand({ command: 'make live', cwd: spoolDirectory, exitCode: 0, durationMs: 5 })

    // The cursor of a crash that came between storing the record and moving it: the same record is spooled again
    write('20261205-j.jsonl', replayed)
    runSpoolIngest({ spoolDirectory, budgetMs: 5000 })

    expect(
      events()
        .slice(before)
        .map((event) => event.command)
    ).toEqual(['make replayed', 'make live'])
  })

  it('leaves the spool alone while capture is paused, and imports it once it is resumed', () => {
    const before = events().length
    const pauseFlag = path.join(path.dirname(spoolDirectory), 'paused')
    write('20261205-k.jsonl', line({ cmd: 'make paused', cwd: spoolDirectory, endedAt: '2026-12-05T10:50:00.000Z' }))
    fs.writeFileSync(pauseFlag, '')

    expect(runSpoolIngest({ spoolDirectory, budgetMs: 5000 })).toBeNull()
    expect(fs.readdirSync(spoolDirectory)).toEqual(['20261205-k.jsonl'])

    fs.rmSync(pauseFlag)
    runSpoolIngest({ spoolDirectory, budgetMs: 5000 })

    expect(
      events()
        .slice(before)
        .map((event) => event.command)
    ).toEqual(['make paused'])
  })
})
