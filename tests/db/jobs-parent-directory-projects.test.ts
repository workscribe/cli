import { describe, it, expect, vi } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { runPendingJobs } from '../../src/db/jobs/runner'
import { JOBS } from '../../src/db/jobs'
import {
  createParentDirectoryProjectsJob,
  PARENT_DIRECTORY_PROJECTS_JOB_NAME,
} from '../../src/db/jobs/parent-directory-projects'
import { findSummaryThread } from '../../src/summary/anchors'
import { addProject, projectsDatabase } from '../helpers/projects-db'

// Migration 006 normalises stored events using the user's config — keep it off the real one
vi.mock('../../src/config', () => ({ readConfig: vi.fn(() => ({ capture: { aiTools: true } })) }))

const HOME = '/home/dev'
const PARENT = '/home/dev/sandbox/workscribe'
const CLI_ROOT = `${PARENT}/workscribe-cli`
const VSCODE_ROOT = `${PARENT}/workscribe-vscode`
const CLI = 1
const VSCODE = 2

function database(): DatabaseSync {
  const db = projectsDatabase()
  addProject(db, 'cli', CLI_ROOT)
  addProject(db, 'vscode', VSCODE_ROOT)
  db.prepare(
    "INSERT INTO agent_sessions (source, session_id, cwd, started_at, last_seen_at) VALUES ('claude-code', 's1', ?, 't', 't')"
  ).run(PARENT)
  return db
}

interface StoredEvent {
  command?: string
  cwd?: string
  filePath?: string
  projectId?: number | null
  isAgent?: boolean
  category?: string
  metadata?: string | null
}

function insertEvent(db: DatabaseSync, event: StoredEvent): number {
  const result = db
    .prepare(
      `INSERT INTO events (captured_at, command, cwd, category, metadata, file_path, project_id, agent_session_id, exit_code)
       VALUES ('2026-10-28T12:00:00.000Z', ?, ?, ?, ?, ?, ?, ?, 0)`
    )
    .run(
      event.command ?? 'npm test',
      event.cwd ?? PARENT,
      event.category ?? 'testing',
      event.metadata ?? null,
      event.filePath ?? null,
      event.projectId ?? null,
      event.isAgent === false ? null : 1
    )
  return Number(result.lastInsertRowid)
}

const job = () => createParentDirectoryProjectsJob({ homeDir: HOME })
const run = (db: DatabaseSync) => runPendingJobs(db, [job()], { ensureBackup: () => 'ready', batchSize: 2 })
const attributed = (db: DatabaseSync, id: number) =>
  (db.prepare('SELECT attributed_project_id AS id FROM events WHERE id = ?').get(id) as { id: number | null }).id

describe('the parent-directory-projects job', () => {
  it('attributes an agent command that ran in one repo by an absolute cd, a ~ cd or git -C', () => {
    const db = database()
    const absolute = insertEvent(db, { command: `cd ${CLI_ROOT} && npm test` })
    const tilde = insertEvent(db, { command: 'cd ~/sandbox/workscribe/workscribe-vscode && npm test' })
    const git = insertEvent(db, { command: `git -C ${VSCODE_ROOT} status` })

    run(db)

    expect([absolute, tilde, git].map((id) => attributed(db, id))).toEqual([CLI, VSCODE, VSCODE])
  })

  it('attributes an edit by the repo that holds its file, and leaves the parent its own docs', () => {
    const db = database()
    const inRepo = insertEvent(db, {
      category: 'code_edit',
      filePath: `${CLI_ROOT}/src/main.ts`,
      command: `${CLI_ROOT}/src/main.ts`,
    })
    const parentDocs = insertEvent(db, {
      category: 'code_edit',
      filePath: `${PARENT}/docs/marketing/x.md`,
      command: `${PARENT}/docs/marketing/x.md`,
    })

    run(db)

    expect(attributed(db, inRepo)).toBe(CLI)
    expect(attributed(db, parentDocs)).toBeNull()
  })

  it('leaves with the parent a command that names two repos, an unclear one, and a sibling with a shared prefix', () => {
    const db = database()
    const two = insertEvent(db, { command: `cd ${CLI_ROOT} && make && cd ${VSCODE_ROOT} && make` })
    const variable = insertEvent(db, { command: 'cd $REPO && npm test' })
    const relative = insertEvent(db, { command: 'cd workscribe-cli && npm test' })
    const sibling = insertEvent(db, { command: `cd ${PARENT}/workscribe-cli-old && npm test` })
    const plain = insertEvent(db, { command: 'npm test' })
    const pathOnly = insertEvent(db, { command: `cat ${CLI_ROOT}/README.md` })

    run(db)

    expect([two, variable, relative, sibling, plain, pathOnly].map((id) => attributed(db, id))).toEqual([
      null,
      null,
      null,
      null,
      null,
      null,
    ])
  })

  it('only looks at agent events with no project of their own', () => {
    const db = database()
    const shell = insertEvent(db, { command: `cd ${CLI_ROOT} && npm test`, isAgent: false })
    const linked = insertEvent(db, { command: `cd ${CLI_ROOT} && npm test`, projectId: VSCODE })

    run(db)

    expect(attributed(db, shell)).toBeNull()
    expect(attributed(db, linked)).toBeNull()
  })

  it('links the tickets a commit it attributed names', () => {
    const db = database()
    const commit = insertEvent(db, {
      command: `cd ${CLI_ROOT} && git commit -m "WOR-9 tidy"`,
      category: 'shipping',
      metadata: JSON.stringify({ message: 'WOR-9 tidy' }),
    })

    run(db)

    expect(db.prepare('SELECT ticket_ref.event_id AS eventId FROM ticket_ref').all()).toEqual([{ eventId: commit }])
  })

  it('gives the same result when it runs again over every event', () => {
    const db = database()
    insertEvent(db, { command: `cd ${CLI_ROOT} && npm test` })
    insertEvent(db, { command: `git -C ${VSCODE_ROOT} log` })
    insertEvent(db, { command: 'npm test' })
    run(db)
    const first = db.prepare('SELECT id, attributed_project_id AS project FROM events ORDER BY id').all()

    db.prepare(`DELETE FROM data_jobs WHERE name = '${PARENT_DIRECTORY_PROJECTS_JOB_NAME}'`).run()
    run(db)

    expect(db.prepare('SELECT id, attributed_project_id AS project FROM events ORDER BY id').all()).toEqual(first)
  })

  it('keeps what capture attributed, and fills only the events with no attribution yet', () => {
    const db = database()
    const byCapture = insertEvent(db, { command: `cd ${CLI_ROOT} && npm test` })
    db.prepare('UPDATE events SET attributed_project_id = ? WHERE id = ?').run(VSCODE, byCapture)
    const empty = insertEvent(db, { command: `cd ${CLI_ROOT} && npm test` })

    run(db)

    expect(attributed(db, byCapture)).toBe(VSCODE)
    expect(attributed(db, empty)).toBe(CLI)
  })

  it('reports how many of the events it looked at it attributed', () => {
    const db = database()
    insertEvent(db, { command: `cd ${CLI_ROOT} && npm test` })
    insertEvent(db, { command: 'npm test' })

    const [result] = run(db).jobs

    expect(result.verification).toMatchObject({ checked: 2, resolved: 1, unresolved: 1, hasPassed: true })
    expect(result.verification?.notes.join(' ')).toContain('1 of 2')
  })

  it('is listed before the drop of the old tables, and not among the jobs threads wait for', () => {
    const names = JOBS.map((listed) => listed.name)

    expect(names.indexOf(PARENT_DIRECTORY_PROJECTS_JOB_NAME)).toBeGreaterThan(-1)
    expect(names.indexOf(PARENT_DIRECTORY_PROJECTS_JOB_NAME)).toBeLessThan(names.indexOf('drop-old-sessions'))
  })
})

describe('what attributing does to a saved summary', () => {
  const block = (events: { id: number; threadId: number }[]) => ({
    threads: [
      { id: 1, projectId: null },
      { id: 2, projectId: CLI },
    ],
    events,
  })
  const saved = (projectId: number | null, firstEventId: number) => ({
    projectId,
    firstEventId,
    lastEventId: firstEventId,
    isThreadSaved: true,
  })

  it("still attaches a summary saved for the repo's thread, whatever joined the thread", () => {
    const events = [
      { id: 10, threadId: 1 },
      { id: 11, threadId: 2 },
      { id: 12, threadId: 2 },
    ]

    expect(findSummaryThread(saved(CLI, 12), block(events))?.id).toBe(2)
  })

  it("no longer attaches one saved for the parent's thread whose first event moved to the repo", () => {
    const before = [
      { id: 10, threadId: 1 },
      { id: 11, threadId: 1 },
    ]
    const after = [
      { id: 10, threadId: 2 },
      { id: 11, threadId: 1 },
    ]

    expect(findSummaryThread(saved(null, 10), block(before))?.id).toBe(1)
    expect(findSummaryThread(saved(null, 10), block(after))).toBeNull()
  })
})

describe("the parent-directory-projects job and a row's dialect", () => {
  it('attributes no PowerShell row by its cd, whose folders are not read yet, where a POSIX row is', () => {
    const db = database()
    const powershell = insertEvent(db, { command: `cd ${CLI_ROOT} && npm test`, metadata: '{"dialect":"pwsh"}' })
    const posix = insertEvent(db, { command: `cd ${CLI_ROOT} && npm test` })
    run(db)
    expect(attributed(db, powershell)).toBeNull()
    expect(attributed(db, posix)).toBe(CLI)
  })
})
