import { describe, it, expect, vi } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { applyMigrations } from '../../src/db/migrate'
import { MIGRATIONS } from '../../src/db/migrations'
import { JOBS } from '../../src/db/jobs'
import { runPendingJobs } from '../../src/db/jobs/runner'
import { getJobRow } from '../../src/db/jobs/store'
import { languageCommandsJob } from '../../src/db/jobs/language-commands'
import { readOnlyCommandsJob } from '../../src/db/jobs/read-only-commands'
import { npxFlagCommandsJob } from '../../src/db/jobs/npx-flag-commands'
import { stdinScriptCommandsJob } from '../../src/db/jobs/stdin-script-commands'
import { dropOldSessionsJob } from '../../src/db/jobs/drop-old-sessions'
import { normalizeCommand } from '../../src/normalize/patterns'
import { LANGUAGE_RULE_TABLE } from '../normalize/language-rule-table'

// The job reads commands the way capture does, which reads the user's config
vi.mock('../../src/config', () => ({ readConfig: vi.fn(() => ({ capture: { aiTools: true } })) }))
vi.mock('../../src/config/registry', () => ({ loadAIToolRegistry: vi.fn(() => []) }))

interface StoredEvent {
  command: string
  category: string
  metadata?: string | null
  exitCode?: number | null
}

function database(): DatabaseSync {
  const db = new DatabaseSync(':memory:')
  db.exec('PRAGMA foreign_keys = ON')
  applyMigrations(db, MIGRATIONS)
  return db
}

function insert(db: DatabaseSync, event: StoredEvent): number {
  const result = db
    .prepare(
      `INSERT INTO events (captured_at, command, cwd, exit_code, repo_name, branch, category, metadata, source)
       VALUES ('2026-10-28T12:00:00.000Z', ?, '/code/api', ?, 'api', 'main', ?, ?, 'zsh')`
    )
    .run(event.command, event.exitCode === undefined ? 0 : event.exitCode, event.category, event.metadata ?? null)
  return Number(result.lastInsertRowid)
}

interface StoredRow {
  category: string
  metadata: string | null
  command: string
  exit_code: number | null
}

function row(db: DatabaseSync, id: number): StoredRow {
  return db
    .prepare('SELECT category, metadata, command, exit_code FROM events WHERE id = ?')
    .get(id) as unknown as StoredRow
}

function runJob(db: DatabaseSync) {
  return runPendingJobs(db, [languageCommandsJob], { ensureBackup: () => 'ready' })
}

describe('language-commands job', () => {
  it.each([
    ['cargo clippy', 'other', 'linting'],
    ['dotnet test', 'other', 'testing'],
    ['go mod tidy', 'other', 'dependencies'],
    ['poetry run pytest', 'running', 'testing'],
    ['mvn test', 'building', 'testing'],
    ['python3 manage.py migrate', 'running', 'building'],
    ['cd api && ./gradlew test', 'other', 'testing'],
  ])('moves %s from %s to %s', (command, stored, expected) => {
    const db = database()
    const event = insert(db, { command, category: stored, metadata: '{"hint":"x","tool":"y"}' })

    runJob(db)

    expect(row(db, event).category).toBe(expected)
  })

  // The job looks only at rows whose command contains a tool word: a language rule whose tool is missing from that
  // list would classify new commands and silently skip the stored ones
  it.each(Object.entries(LANGUAGE_RULE_TABLE))(
    'reaches every %s command a language rule classifies',
    (_language, rows) => {
      const db = database()
      const events = rows.map(([command]) => insert(db, { command, category: 'other' }))

      runJob(db)

      const moved = events.map((event) => row(db, event).category)
      expect(moved).toEqual(rows.map(([, category]) => category))
    }
  )

  // The everyday tools the removed developer profile classified (WOR-171) are in the job's word filter too
  it.each([
    ['npm ci', 'dependencies'],
    ['npm link', 'dependencies'],
    ['npm pack', 'releasing'],
    ['npm version patch', 'versioning'],
    ['npm audit', 'exploring'],
    ['npm outdated', 'exploring'],
    ['npm ls --depth=0', 'exploring'],
    ['node --version', 'running'],
    ['scp build.tar.gz deploy@host:/srv', 'infrastructure'],
    ['openssl rand -hex 16', 'building'],
  ])('moves the everyday tool command %s from other to %s', (command, expected) => {
    const db = database()
    const event = insert(db, { command, category: 'other', metadata: '{"hint":"x","tool":"y"}' })

    runJob(db)

    expect(row(db, event).category).toBe(expected)
  })

  it('stores what a new capture would, so capture and the job agree', () => {
    const db = database()
    const command = 'poetry remove requests'
    const event = insert(db, { command, category: 'other', metadata: '{"hint":"poetry remove","tool":"poetry"}' })

    runJob(db)

    const { category, metadata } = normalizeCommand(command)
    expect(row(db, event).category).toBe(category)
    expect(JSON.parse(row(db, event).metadata ?? '{}')).toEqual(metadata)
    expect(metadata).toMatchObject({ action: 'remove', packages: ['requests'] })
  })

  it('drops the hint and tool of the old classification and keeps the other keys', () => {
    const db = database()
    const event = insert(db, {
      command: 'python3 manage.py migrate',
      category: 'running',
      metadata: '{"runtime":"python","tool":"python3","intent":"apply migrations","tickets":["WOR-1"]}',
    })

    runJob(db)

    expect(JSON.parse(row(db, event).metadata ?? '{}')).toEqual({
      subcommand: 'migrate',
      intent: 'apply migrations',
      tickets: ['WOR-1'],
    })
  })

  it('gives a row with no metadata the new classification, and leaves unreadable metadata as it is', () => {
    const db = database()
    const bare = insert(db, { command: 'cargo clippy', category: 'other', metadata: null })
    const broken = insert(db, { command: 'cargo check', category: 'other', metadata: '{not json' })

    runJob(db)

    expect(row(db, bare)).toMatchObject({ category: 'linting', metadata: '{"tool":"clippy"}' })
    expect(row(db, broken)).toMatchObject({ category: 'building', metadata: '{not json' })
  })

  it.each([
    ['cargo clippy', 'testing'],
    ['cargo clippy', 'dependencies'],
    ['cargo clippy', 'linting'],
    ['dotnet test', 'shipping'],
    ['cargo clippy', 'exploring'],
  ])('leaves %s alone in %s: only other, running and building rows move', (command, category) => {
    const db = database()
    const event = insert(db, { command, category, metadata: '{"tool":"x"}' })

    runJob(db)

    expect(row(db, event).category).toBe(category)
    expect(row(db, event).metadata).toBe('{"tool":"x"}')
  })

  it.each([
    ['frobnicate --all', 'other'],
    ['python3 app.py', 'running'],
    ['make build', 'building'],
    ['git log --oneline', 'other'],
  ])('leaves %s in %s: a row the rules would not move stays', (command, category) => {
    const db = database()
    const event = insert(db, { command, category, metadata: '{"tool":"x"}' })

    runJob(db)

    expect(row(db, event)).toMatchObject({ category, metadata: '{"tool":"x"}' })
  })

  it('never moves a row to other', () => {
    const db = database()
    const event = insert(db, { command: 'java --version', category: 'running', metadata: '{"tool":"java"}' })

    runJob(db)

    expect(row(db, event).category).toBe('running')
  })

  it('never changes the stored command or exit code', () => {
    const db = database()
    const event = insert(db, { command: 'cargo test | tail', category: 'other', exitCode: 101 })
    const lint = insert(db, { command: 'cargo clippy -- -D warnings', category: 'other', exitCode: 1 })

    runJob(db)

    expect(row(db, event)).toMatchObject({ command: 'cargo test | tail', exit_code: 101 })
    expect(row(db, lint)).toMatchObject({ command: 'cargo clippy -- -D warnings', exit_code: 1, category: 'linting' })
  })

  it('handles every row across batches, and passes its check', () => {
    const db = database()
    const events = Array.from({ length: 1200 }, () =>
      insert(db, { command: 'dotnet test', category: 'other', metadata: '{"hint":"dotnet test","tool":"dotnet"}' })
    )

    const result = runJob(db)

    expect(row(db, events[events.length - 1]).category).toBe('testing')
    expect(result.jobs.map((job) => job.name)).toEqual([languageCommandsJob.name])
    expect(getJobRow(db, languageCommandsJob.name)?.status).toBe('done')
    expect(languageCommandsJob.verify(db)).toMatchObject({ unresolved: 0, hasPassed: true })
  })

  it('changes nothing when it runs again', () => {
    const db = database()
    const moved = insert(db, { command: 'cargo clippy', category: 'other', metadata: '{"tool":"cargo"}' })
    const left = insert(db, { command: 'frobnicate cargo', category: 'other', metadata: '{"tool":"frobnicate"}' })
    runJob(db)
    const before = [row(db, moved), row(db, left)]

    languageCommandsJob.runBatch(db, 0, 100)

    expect([row(db, moved), row(db, left)]).toEqual(before)
  })

  describe('a row capture resolved through the project’s package.json (WOR-202)', () => {
    const RESOLVED = '{"tool":"npm","script":"typecheck","resolvedFrom":"package.json"}'

    it('is left alone: the job reads the command without the project’s files and would move it back', () => {
      const db = database()
      const event = insert(db, { command: 'npm run typecheck', category: 'building', metadata: RESOLVED })

      runJob(db)

      expect(row(db, event)).toMatchObject({ category: 'building', metadata: RESOLVED })
    })

    it('is counted as nothing left to move', () => {
      const db = database()
      insert(db, { command: 'npm run typecheck', category: 'building', metadata: RESOLVED })

      expect(languageCommandsJob.verify(db)).toMatchObject({ unresolved: 0, hasPassed: true })
    })

    it('does not make the job leave a row without it alone: the same command unresolved still moves', () => {
      const db = database()
      const event = insert(db, { command: 'npm ci', category: 'other', metadata: '{"tool":"npm","hint":"npm ci"}' })

      runJob(db)

      expect(row(db, event).category).toBe('dependencies')
    })

    it.each([
      ['read-only-commands', readOnlyCommandsJob],
      ['npx-flag-commands', npxFlagCommandsJob],
      ['stdin-script-commands', stdinScriptCommandsJob],
    ])('is left alone by the %s job as well', (_name, job) => {
      const db = database()
      const event = insert(db, { command: 'npm run typecheck', category: 'building', metadata: RESOLVED })

      runPendingJobs(db, [job], { ensureBackup: () => 'ready' })

      expect(row(db, event)).toMatchObject({ category: 'building', metadata: RESOLVED })
    })
  })

  it('is listed before drop-old-sessions, so a stuck check there cannot keep it from running', () => {
    const names = JOBS.map((job) => job.name)

    expect(names).toContain(languageCommandsJob.name)
    expect(names.indexOf(languageCommandsJob.name)).toBeLessThan(names.indexOf(dropOldSessionsJob.name))
  })
})

describe("language-commands job and a row's dialect", () => {
  it('moves a PowerShell row by the rules of its `.exe` name, which a row with no dialect would not match', () => {
    const db = database()
    const powershell = insert(db, { command: 'cargo.exe clippy', category: 'other', metadata: '{"dialect":"pwsh"}' })
    const posix = insert(db, { command: 'cargo.exe clippy', category: 'other' })
    runJob(db)
    expect(row(db, powershell).category).not.toBe('other')
    expect(JSON.parse(row(db, powershell).metadata ?? '{}')).toMatchObject({ dialect: 'pwsh' })
    expect(row(db, posix).category).toBe('other')
  })
})
