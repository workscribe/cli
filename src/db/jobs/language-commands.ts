import type { MigrationDatabase } from '../migration-types'
import type { BatchResult, DataJob, JobVerification } from './types'
import { normalizeCommand } from '../../normalize/patterns'
import { dialectOfMetadata } from '../../capture/shell-dialect'
import { isResolvedMetadata } from '../../normalize/project-scripts/resolve'
import type { NormalizedEvent } from '../../normalize/patterns'

// Moves stored Go, Rust, Python, Ruby, PHP, .NET and Java commands to the category the built-in language rules give
// them (WOR-170), and in version 2 the commands of the few everyday tools the removed `developer` profile classified
// (`npm ci`, `node --version`, `scp`, `openssl`; WOR-171). Before, only users with the language's (since removed) profile got `testing` for `dotnet test`; for
// everyone else the row is `other` (told as a hint), `running` or a generic `building` (`mvn test`). Each row is read
// the way a new capture reads it, and moves only when that gives another category: it never moves a row to `other` or to
// an AI session (a user who turned AI tools off must not get sessions from an old command), and never touches another
// category, the stored command or the exit code. That also means any candidate row that now reads differently moves,
// whatever changed its category (an older rule), not only the language rules. Grouping doesn't read `category`, so
// threads don't need rebuilding. Bump the version when the language rules change.

const JOB_NAME = 'language-commands'
const VERIFY_PAGE_SIZE = 500
const MOVABLE_CATEGORIES = ['other', 'running', 'building']
const CATEGORY_PLACEHOLDERS = MOVABLE_CATEGORIES.map(() => '?').join(', ')
const NEVER_MOVED_TO = new Set(['other', 'ai_session'])

// A cheap filter for the database: each tool a language rule names, and `go `/`uv ` with their space so they don't
// match every command that contains "go". `normalizeCommand` decides; this only keeps the scan off the rest.
const LANGUAGE_WORDS = [
  'pip',
  'python',
  'poetry',
  'pipenv',
  'conda',
  'pytest',
  'tox',
  'coverage',
  'alembic',
  'uvicorn',
  'gunicorn',
  'celery',
  'flask',
  'mypy',
  'black',
  'ruff',
  'flake8',
  'pylint',
  'isort',
  'autopep8',
  'bandit',
  'uv ',
  'go ',
  'gofmt',
  'goimports',
  'golangci-lint',
  'staticcheck',
  'revive',
  'air',
  'cargo',
  'rustup',
  'rustfmt',
  'cross ',
  'bundle',
  'gem ',
  'rspec',
  'rails',
  'rake',
  'rubocop',
  'standardrb',
  'sorbet',
  'srb',
  'steep',
  'composer',
  'php',
  'pest',
  'pint',
  'phpcs',
  'phpcbf',
  'phpstan',
  'psalm',
  'dotnet',
  'nuget',
  'gradle',
  'mvn',
  'java',
  'checkstyle',
  'spotbugs',
  // Not languages: the everyday tools built in from the former `developer` profile (WOR-171)
  'npm',
  'node',
  'scp',
  'openssl',
]
const WORD_FILTER = LANGUAGE_WORDS.map(() => 'command LIKE ?').join(' OR ')
const WORD_PATTERNS = LANGUAGE_WORDS.map((word) => `%${word}%`)

// What the old classification wrote, which the new one replaces. Any other key (`intent`, `tickets`) stays.
const CLASSIFICATION_KEYS = [
  'hint',
  'tool',
  'subcommand',
  'runtime',
  'source',
  'shell',
  'script',
  'packages',
  'action',
  'workspace',
  'target',
]

interface StoredEvent {
  id: number
  category: string
  command: string
  metadata: string | null
}

function parsedObject(metadata: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(metadata)
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null
  } catch {
    return null
  }
}

/**
 * A moved row's metadata: what a new capture would store, over whatever the old classification didn't write.
 * Metadata that can't be read is left as it is.
 */
function movedMetadata(stored: string | null, metadata: Record<string, unknown>): string {
  if (stored === null) return JSON.stringify(metadata)
  const parsed = parsedObject(stored)
  if (parsed === null) return stored
  const kept = Object.fromEntries(Object.entries(parsed).filter(([key]) => !CLASSIFICATION_KEYS.includes(key)))
  return JSON.stringify({ ...kept, ...metadata })
}

function readCandidates(db: MigrationDatabase, afterId: number, limit: number): StoredEvent[] {
  return db
    .prepare(
      `SELECT id, category, command, metadata FROM events
       WHERE id > ? AND category IN (${CATEGORY_PLACEHOLDERS}) AND (${WORD_FILTER})
       ORDER BY id LIMIT ?`
    )
    .all(afterId, ...MOVABLE_CATEGORIES, ...WORD_PATTERNS, limit) as unknown as StoredEvent[]
}

/**
 * Whether capture resolved this row through the project's own files (WOR-202). The job reads a command without them, so
 * it would read `npm run typecheck` as the generic run it is without a `package.json`, and move the row back.
 */
function isResolvedThroughProject(event: StoredEvent): boolean {
  return isResolvedMetadata(event.metadata)
}

/** What a new capture says this row is, when that is another category the job may move it to. */
function newClassification(event: StoredEvent): NormalizedEvent | null {
  if (isResolvedThroughProject(event)) return null
  const classified = normalizeCommand(event.command, { dialect: dialectOfMetadata(event.metadata) })
  const isMovable = classified.category !== event.category && !NEVER_MOVED_TO.has(classified.category)
  return isMovable ? classified : null
}

function runBatch(db: MigrationDatabase, afterId: number, limit: number): BatchResult {
  const events = readCandidates(db, afterId, limit)
  if (events.length === 0) return { lastId: null, issues: [] }
  const update = db.prepare('UPDATE events SET category = ?, metadata = ? WHERE id = ?')
  for (const event of events) {
    const classified = newClassification(event)
    if (classified) update.run(classified.category, movedMetadata(event.metadata, classified.metadata), event.id)
  }
  return { lastId: events[events.length - 1].id, issues: [] }
}

/** Nothing is removed, so a row left behind can't fail the check: the count is for `status`. */
function verify(db: MigrationDatabase): JobVerification {
  let checked = 0
  let unresolved = 0
  let afterId = 0
  for (;;) {
    const events = readCandidates(db, afterId, VERIFY_PAGE_SIZE)
    if (events.length === 0) break
    checked += events.length
    unresolved += events.filter((event) => newClassification(event) !== null).length
    afterId = events[events.length - 1].id
  }
  const notes = unresolved > 0 ? [`language commands not moved: ${unresolved}`] : []
  return { checked, resolved: checked - unresolved, unresolved, hasPassed: true, notes }
}

export const languageCommandsJob: DataJob = {
  name: JOB_NAME,
  version: 2,
  description: 'Move stored language-tool and everyday-tool commands to the category the built-in rules give them',
  // Moved rows are simply not candidates for a move any more, so a rerun has nothing to clear first
  prepare: () => undefined,
  runBatch,
  verify,
}
