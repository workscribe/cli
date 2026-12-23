import { describe, it, expect, vi } from 'vitest'

vi.mock('../../src/utils/format', () => ({
  formatDate: vi.fn((isoString: string) => `time:${isoString}`),
}))

import {
  branchesOf,
  eventRowToPayload,
  sessionBranch,
  spanToPayload,
  sessionLocation,
  startedInOf,
  threadRepoCwd,
  threadToPayload,
  type PayloadSpan,
} from '../../src/summary/payload'
import { eventToJson } from '../../src/summary/contract/build'
import type { EventRow } from '../../src/db/types'
import { block, thread } from './contract/fixtures'

function makeEvent(overrides: Partial<EventRow> = {}): EventRow {
  return {
    id: 1,
    captured_at: '2026-08-17T09:00:00.000Z',
    command: 'git commit -m "fix: bug"',
    cwd: '/repo',
    exit_code: 0,
    duration_ms: 50,
    repo_name: 'my-app',
    branch: 'main',
    category: 'shipping',
    metadata: '{"message":"fix: bug"}',
    source: 'shell',
    file_path: null,
    ...overrides,
  }
}

function makeSpan(overrides: Partial<PayloadSpan> = {}): PayloadSpan {
  return {
    startedAt: '2026-08-17T09:00:00.000Z',
    endedAt: '2026-08-17T10:00:00.000Z',
    repoName: 'my-app',
    durationMinutes: 60,
    events: [makeEvent()],
    ...overrides,
  }
}

describe('eventRowToPayload', () => {
  it.each([
    ['npx vitest run 2>&1 | tail -25', 'testing'],
    ['npx vitest run | grep -E "FAIL|Tests "', 'testing'],
    ['npx vitest run || true', 'testing'],
    ['npx tsc --noEmit; echo "exit=$?"', 'building'],
  ])("reports no exit code for `%s`, whose 0 is not the %s step's", (command, category) => {
    const payload = eventRowToPayload(makeEvent({ command, category, exit_code: 0, metadata: '{}' }))

    expect(payload.exitCode).toBeNull()
  })

  it.each([
    ['npx vitest run', 'testing'],
    ['cd app && npx vitest run', 'testing'],
    ['npx tsc --noEmit && npx vitest run', 'testing'],
  ])("keeps the 0 of `%s`, which is the %s step's", (command, category) => {
    const payload = eventRowToPayload(makeEvent({ command, category, exit_code: 0, metadata: '{}' }))

    expect(payload.exitCode).toBe(0)
  })

  it('keeps a failure however the run was piped', () => {
    const row = makeEvent({ command: 'npx vitest run | tail', category: 'testing', exit_code: 1, metadata: '{}' })

    expect(eventRowToPayload(row).exitCode).toBe(1)
  })

  it('names a branch the shell expanded by the branch the command ended on', () => {
    const row = makeEvent({
      command: 'git switch -c $B main',
      category: 'versioning',
      branch: 'feat/x',
      metadata: '{}',
    })

    expect(eventRowToPayload(row).gitMoves).toEqual([{ kind: 'create-branch', branch: 'feat/x' }])
  })

  it('names a branch built from a variable the same way', () => {
    const row = makeEvent({
      command: 'git checkout -b "fix/$ID-redact" main',
      category: 'versioning',
      branch: 'fix/WOR-166-redact',
      metadata: '{}',
    })

    expect(eventRowToPayload(row).gitMoves).toEqual([{ kind: 'create-branch', branch: 'fix/WOR-166-redact' }])
  })

  it('leaves out a branch the shell expanded when the command ended on no branch', () => {
    const row = makeEvent({ command: 'git switch -c $B main', category: 'versioning', branch: null, metadata: '{}' })

    expect(eventRowToPayload(row)).not.toHaveProperty('gitMoves')
  })

  it('never names a branch from a variable when the command failed', () => {
    const row = makeEvent({
      command: 'git switch -c $B main',
      category: 'versioning',
      branch: 'main',
      exit_code: 128,
      metadata: '{}',
    })

    expect(eventRowToPayload(row)).not.toHaveProperty('gitMoves')
  })

  it('names only the last branch move by the branch the command ended on', () => {
    const row = makeEvent({
      command: 'git switch -c $A main && git switch -c $B',
      category: 'versioning',
      branch: 'feat/b',
      metadata: '{}',
    })

    expect(eventRowToPayload(row).gitMoves).toEqual([{ kind: 'create-branch', branch: 'feat/b' }])
  })

  it('keeps a branch name that is not an expansion exactly as written', () => {
    const row = makeEvent({
      command: 'git switch -c feat/y main',
      category: 'versioning',
      branch: 'feat/y',
      metadata: '{}',
    })

    expect(eventRowToPayload(row).gitMoves).toEqual([{ kind: 'create-branch', branch: 'feat/y' }])
  })

  it('drops shell expansions that were stored as package names', () => {
    const row = makeEvent({
      category: 'dependencies',
      metadata: '{"tool":"npm","packages":["$(cat","pkgs.txt)","zod","$EXTRA"],"action":"remove"}',
    })

    expect(eventRowToPayload(row).metadata).toEqual({ tool: 'npm', packages: ['zod'], action: 'remove' })
  })

  it('leaves the packages of other categories alone', () => {
    const row = makeEvent({ category: 'other', metadata: '{"packages":["$(cat"]}' })

    expect(eventRowToPayload(row).metadata).toEqual({ packages: ['$(cat'] })
  })

  it('maps the row and parses its metadata', () => {
    expect(eventRowToPayload(makeEvent())).toEqual({
      category: 'shipping',
      metadata: { message: 'fix: bug' },
      exitCode: 0,
      durationMs: 50,
      branch: 'main',
      capturedAt: '2026-08-17T09:00:00.000Z',
      source: 'shell',
    })
  })

  it('carries the agent session, only when the event has one', () => {
    expect(eventRowToPayload(makeEvent({ agent_session_id: 7 })).agentSessionId).toBe(7)
    expect(eventRowToPayload(makeEvent({ agent_session_id: null }))).not.toHaveProperty('agentSessionId')
  })

  it('reads the branch moves in a git command, so the story can tell them', () => {
    const row = makeEvent({ category: 'versioning', command: 'git switch -c feat/x', metadata: '{"branch":"feat/x"}' })

    expect(eventRowToPayload(row).gitMoves).toEqual([{ kind: 'create-branch', branch: 'feat/x' }])
  })

  it('keeps the new branch from a compound command that failed later, since the session is on it', () => {
    const row = makeEvent({ command: 'git switch -c feat/x && npm test', exit_code: 1, branch: 'feat/x' })

    expect(eventRowToPayload(row).gitMoves).toEqual([{ kind: 'create-branch', branch: 'feat/x' }])
  })

  it('reads no moves from a git command that failed, or from one that is not git', () => {
    expect(eventRowToPayload(makeEvent({ command: 'git reset --hard', exit_code: 128 }))).not.toHaveProperty('gitMoves')
    expect(eventRowToPayload(makeEvent({ command: 'npm test' }))).not.toHaveProperty('gitMoves')
  })

  it('carries no source for an event that has none', () => {
    expect(eventRowToPayload(makeEvent({ source: null }))).not.toHaveProperty('source')
  })

  it('carries the source of a command a coding agent ran', () => {
    expect(eventRowToPayload(makeEvent({ source: 'claude-code' })).source).toBe('claude-code')
  })

  it('falls back to empty metadata when the JSON is invalid', () => {
    expect(eventRowToPayload(makeEvent({ metadata: '{not json' })).metadata).toEqual({})
  })

  it.each(['null', '5', '"text"', '[1, 2]'])(
    'falls back to empty metadata when the JSON is %s, not an object',
    (raw) => {
      expect(eventRowToPayload(makeEvent({ category: 'other', metadata: raw })).metadata).toEqual({})
    }
  )

  it('falls back to empty metadata when there is none', () => {
    expect(eventRowToPayload(makeEvent({ metadata: null })).metadata).toEqual({})
  })

  it("carries an edit's line counts and last edit time through unchanged", () => {
    const edit = makeEvent({
      category: 'code_edit',
      command: '/repo/src/a.ts',
      file_path: '/repo/src/a.ts',
      source: 'vscode',
      metadata: '{"linesAdded":6,"linesRemoved":2,"lastEditAt":"2026-08-17T09:00:20.000Z"}',
    })

    expect(eventRowToPayload(edit).metadata).toEqual({
      linesAdded: 6,
      linesRemoved: 2,
      lastEditAt: '2026-08-17T09:00:20.000Z',
    })
  })

  it('lifts the hint out of other events and strips hint and tool', () => {
    const row = makeEvent({ category: 'other', metadata: '{"hint":"make deploy","tool":"make","target":"prod"}' })

    expect(eventRowToPayload(row)).toEqual({
      category: 'other',
      hint: 'make deploy',
      metadata: { target: 'prod' },
      exitCode: 0,
      durationMs: 50,
      branch: 'main',
      capturedAt: '2026-08-17T09:00:00.000Z',
      source: 'shell',
    })
  })

  it('leaves a hint in metadata for categories other than other', () => {
    const row = makeEvent({ category: 'testing', metadata: '{"hint":"vitest","tool":"npx"}' })

    expect(eventRowToPayload(row)).toEqual({
      category: 'testing',
      metadata: { hint: 'vitest', tool: 'npx' },
      exitCode: 0,
      durationMs: 50,
      branch: 'main',
      capturedAt: '2026-08-17T09:00:00.000Z',
      source: 'shell',
    })
  })
})

describe('spanToPayload', () => {
  it('maps the session for the given date', () => {
    expect(spanToPayload(makeSpan(), '2026-08-17')).toEqual({
      date: '2026-08-17',
      project: 'my-app',
      branch: 'main',
      branches: ['main'],
      startTime: 'time:2026-08-17T09:00:00.000Z',
      endTime: 'time:2026-08-17T10:00:00.000Z',
      durationMinutes: 60,
      events: [
        {
          category: 'shipping',
          metadata: { message: 'fix: bug' },
          exitCode: 0,
          durationMs: 50,
          branch: 'main',
          capturedAt: '2026-08-17T09:00:00.000Z',
          source: 'shell',
        },
      ],
      commits: [
        { hash: null, subject: 'fix: bug', committedAt: '2026-08-17T09:00:00.000Z', branch: 'main', source: 'shell' },
      ],
    })
  })

  it('has a null branch and no branches when the session has no events', () => {
    const payload = spanToPayload(makeSpan({ events: [] }), '2026-08-17')

    expect(payload.branch).toBeNull()
    expect(payload.branches).toEqual([])
  })
})

describe('sessionBranch', () => {
  it('is the latest branch the session was on, where the work was heading', () => {
    const events = ['main', 'feat/auth', 'main', 'feat/auth'].map((branch) => makeEvent({ branch }))

    expect(sessionBranch(events)).toBe('feat/auth')
  })

  it('skips later events outside a repo', () => {
    expect(sessionBranch([makeEvent({ branch: 'main' }), makeEvent({ branch: null })])).toBe('main')
  })

  it('is null when no event has a branch', () => {
    expect(sessionBranch([makeEvent({ branch: null })])).toBeNull()
    expect(sessionBranch([])).toBeNull()
  })
})

describe('spanToPayload — branch and commits', () => {
  it('takes the latest branch, and git commits passed in, each under its branch', () => {
    const events = [
      makeEvent({ id: 1, branch: 'main', captured_at: '2026-08-17T09:00:00.000Z' }),
      makeEvent({
        id: 2,
        branch: 'feat/auth',
        captured_at: '2026-08-17T09:30:00.000Z',
        category: 'testing',
        metadata: null,
      }),
    ]
    const gitCommits = [{ hash: 'a1b2c3d', subject: 'feat: add login', committedAt: '2026-08-17T10:40:00+01:00' }]

    const payload = spanToPayload(makeSpan({ events }), '2026-08-17', { gitCommits })

    expect(payload.branch).toBe('feat/auth')
    expect(payload.commits).toEqual([
      { hash: 'a1b2c3d', subject: 'feat: add login', committedAt: '2026-08-17T10:40:00+01:00', branch: 'feat/auth' },
      { hash: null, subject: 'fix: bug', committedAt: '2026-08-17T09:00:00.000Z', branch: 'main', source: 'shell' },
    ])
  })
})

describe('branchesOf', () => {
  it('lists each branch once, in the order first seen', () => {
    const events = ['main', 'feat/auth', 'main', 'fix/typo', 'feat/auth'].map((branch) => makeEvent({ branch }))

    expect(branchesOf(events)).toEqual(['main', 'feat/auth', 'fix/typo'])
  })

  it('skips events outside a repo, which have no branch', () => {
    const events = [makeEvent({ branch: null }), makeEvent({ branch: 'main' }), makeEvent({ branch: null })]

    expect(branchesOf(events)).toEqual(['main'])
  })

  it('is empty when no event has a branch', () => {
    expect(branchesOf([makeEvent({ branch: null })])).toEqual([])
  })
})

describe('sessionLocation', () => {
  const HOME = '/Users/dev'
  const NO_OVERRIDES = { projects: {}, homeDir: HOME, platform: 'linux' as const }

  it('uses the repo name for sessions in a git repo', () => {
    expect(sessionLocation(makeSpan(), NO_OVERRIDES)).toBe('my-app')
  })

  it('falls back to the home-relative directory outside a git repo', () => {
    const session = makeSpan({
      repoName: null,
      events: [makeEvent({ repo_name: null, cwd: '/Users/dev/Downloads/scripts' })],
    })

    expect(sessionLocation(session, NO_OVERRIDES)).toBe('~/Downloads/scripts')
  })

  it('separates the folders with a backslash on Windows', () => {
    const session = makeSpan({
      repoName: null,
      events: [makeEvent({ repo_name: null, cwd: 'C:\\Users\\dev\\Downloads\\scripts' })],
    })
    const context = { projects: {}, homeDir: 'C:\\Users\\dev', platform: 'win32' as const }

    expect(sessionLocation(session, context)).toBe('~\\Downloads\\scripts')
  })

  it('shows the home directory itself as ~', () => {
    const session = makeSpan({ repoName: null, events: [makeEvent({ repo_name: null, cwd: HOME })] })

    expect(sessionLocation(session, NO_OVERRIDES)).toBe('~')
  })

  it('keeps directories outside home absolute', () => {
    const session = makeSpan({ repoName: null, events: [makeEvent({ repo_name: null, cwd: '/tmp/build' })] })

    expect(sessionLocation(session, NO_OVERRIDES)).toBe('/tmp/build')
  })

  it('names the directory most of the commands ran in', () => {
    const session = makeSpan({
      repoName: null,
      events: [
        makeEvent({ repo_name: null, cwd: '/Users/dev/notes' }),
        makeEvent({ repo_name: null, cwd: '/Users/dev/scripts' }),
        makeEvent({ repo_name: null, cwd: '/Users/dev/scripts' }),
      ],
    })

    expect(sessionLocation(session, NO_OVERRIDES)).toBe('~/scripts')
  })

  it('prefers a config.projects display name for that directory', () => {
    const session = makeSpan({ repoName: null, events: [makeEvent({ repo_name: null, cwd: '/Users/dev/scripts' })] })

    expect(sessionLocation(session, { projects: { '/Users/dev/scripts': 'Shell scripts' }, homeDir: HOME })).toBe(
      'Shell scripts'
    )
  })

  it('finds a config.projects name written with a trailing slash or `..`', () => {
    const session = makeSpan({ repoName: null, events: [makeEvent({ repo_name: null, cwd: '/Users/dev/scripts' })] })

    expect(sessionLocation(session, { projects: { '/Users/dev/scripts/': 'Shell scripts' }, homeDir: HOME })).toBe(
      'Shell scripts'
    )
    expect(sessionLocation(session, { projects: { '/Users/dev/x/../scripts': 'Shell scripts' }, homeDir: HOME })).toBe(
      'Shell scripts'
    )
  })

  it('names a directory under a home with a trailing slash, and leaves a path alone when the home is the root', () => {
    const session = makeSpan({ repoName: null, events: [makeEvent({ repo_name: null, cwd: '/Users/dev/scripts' })] })

    expect(sessionLocation(session, { projects: {}, homeDir: '/Users/dev/', platform: 'linux' as const })).toBe(
      '~/scripts'
    )
    expect(sessionLocation(session, { projects: {}, homeDir: '/' })).toBe('/Users/dev/scripts')
  })

  it('is null for a session with no repo and no events', () => {
    expect(sessionLocation(makeSpan({ repoName: null, events: [] }), NO_OVERRIDES)).toBeNull()
  })

  it('becomes the payload project', () => {
    const session = makeSpan({ repoName: null, events: [makeEvent({ repo_name: null, cwd: '/Users/dev/scripts' })] })

    expect(spanToPayload(session, '2026-08-17', { context: NO_OVERRIDES }).project).toBe('~/scripts')
  })
})

describe('threadRepoCwd', () => {
  it("finds the repo directory though the project's name differs from what its events were stored under", () => {
    // The project is named workscribe/movies now; its events were captured as plain movies
    const events = [
      makeEvent({ repo_name: null, cwd: '/Users/dev' }),
      makeEvent({ repo_name: null, cwd: '/Users/dev' }),
      makeEvent({ repo_name: 'movies', cwd: '/Users/dev/movies' }),
    ]

    expect(threadRepoCwd({ events })).toBe('/Users/dev/movies')
  })

  it('falls back to the most-used directory when no event was captured inside a repo', () => {
    const events = [makeEvent({ repo_name: null, cwd: '/tmp/scripts' }), makeEvent({ repo_name: null, cwd: '/tmp' })]

    expect(threadRepoCwd({ events })).toBe('/tmp/scripts')
  })

  it('is null for no events', () => {
    expect(threadRepoCwd({ events: [] })).toBeNull()
  })

  describe("with the folders of the thread's project (WOR-201)", () => {
    const projectPaths = ['/Users/dev/sandbox/workscribe/workscribe-cli']

    it('takes the most-used folder inside the project, though more events ran from the folder above it', () => {
      const events = [
        makeEvent({ cwd: '/Users/dev/sandbox/workscribe' }),
        makeEvent({ cwd: '/Users/dev/sandbox/workscribe' }),
        makeEvent({ cwd: '/Users/dev/sandbox/workscribe/workscribe-cli/src' }),
      ]

      expect(threadRepoCwd({ events, projectPaths })).toBe('/Users/dev/sandbox/workscribe/workscribe-cli/src')
    })

    it('takes a folder of the project when every event ran from the folder above it', () => {
      const events = [makeEvent({ repo_name: null, cwd: '/Users/dev/sandbox/workscribe' })]

      expect(threadRepoCwd({ events, projectPaths })).toBe('/Users/dev/sandbox/workscribe/workscribe-cli')
    })

    it("takes the folder of an event the project's own folder gave, when no event ran inside a stored folder", () => {
      // A symlinked spelling, or a repo moved since: the stored folders no longer match, but git was asked there then
      const events = [
        makeEvent({ project_id: 4, cwd: '/private/tmp/workscribe-cli' }),
        makeEvent({ project_id: null, attributed_project_id: 4, cwd: '/Users/dev/sandbox/workscribe' }),
        makeEvent({ project_id: null, attributed_project_id: 4, cwd: '/Users/dev/sandbox/workscribe' }),
      ]

      expect(threadRepoCwd({ events, projectPaths })).toBe('/private/tmp/workscribe-cli')
    })

    it('is not fooled by a folder that only shares the start of the name', () => {
      const events = [makeEvent({ cwd: '/Users/dev/sandbox/workscribe/workscribe-cli-old' })]

      expect(threadRepoCwd({ events, projectPaths })).toBe('/Users/dev/sandbox/workscribe/workscribe-cli')
    })
  })
})

describe('startedInOf: where the agent sessions of a thread started (WOR-201)', () => {
  const HOME = '/Users/dev'
  const projectPaths = ['/Users/dev/sandbox/workscribe/workscribe-cli']
  const session = (cwd: string | null) => ({ cwd })

  it('names the folder a session started in when that is outside the project', () => {
    expect(startedInOf([session('/Users/dev/sandbox/workscribe')], projectPaths, HOME)).toEqual(['workscribe/'])
  })

  it('says nothing for a session that started in the project, at its root or below it', () => {
    expect(startedInOf([session(projectPaths[0]), session(`${projectPaths[0]}/src`)], projectPaths, HOME)).toEqual([])
  })

  it('names the home folder as ~/ and the root as /', () => {
    expect(startedInOf([session(HOME), session('/')], projectPaths, HOME)).toEqual(['~/', '/'])
  })

  it('names each folder once, in the order the sessions came', () => {
    const sessions = [session('/Users/dev/b'), session('/Users/dev/a'), session('/Users/dev/b')]

    expect(startedInOf(sessions, projectPaths, HOME)).toEqual(['b/', 'a/'])
  })

  it('says nothing for a session with no folder, or for work in no project', () => {
    expect(startedInOf([session(null)], projectPaths, HOME)).toEqual([])
    expect(startedInOf([session('/Users/dev/sandbox/workscribe')], [], HOME)).toEqual([])
  })
})

describe('threadToPayload: where its sessions started', () => {
  const projectPaths = ['/Users/dev/workscribe-cli']
  const agentSession = (cwd: string | null) => ({
    id: 1,
    source: 'claude-code',
    sessionId: 's',
    startedAt: '2026-08-17T09:00:00.000Z',
    lastSeenAt: '2026-08-17T09:30:00.000Z',
    endedAt: null,
    cwd,
    recap: null,
    recaps: [],
  })
  const payloadFor = (cwd: string | null) =>
    threadToPayload(
      thread([makeEvent({ cwd: '/Users/dev' })], { projectPaths, agentSessions: [agentSession(cwd)] }),
      block([]),
      { context: { projects: {}, homeDir: '/Users/dev' } }
    )

  it('says where the session started when that is outside the project', () => {
    expect(payloadFor('/Users/dev/workscribe').startedIn).toEqual(['workscribe/'])
  })

  it('says nothing when it started in the project, or in no known folder', () => {
    expect(payloadFor('/Users/dev/workscribe-cli').startedIn).toBeUndefined()
    expect(payloadFor(null).startedIn).toBeUndefined()
  })
})

describe('threadToPayload: what its project is made of (WOR-172)', () => {
  const context = { projects: {}, homeDir: '/Users/dev' }
  const stack = { languages: ['Go'], frameworks: [], tools: ['Docker'] }

  it("carries the project's stack for the story to use", () => {
    const payload = threadToPayload(thread([makeEvent({ cwd: '/Users/dev/api' })], { stack }), block([]), { context })

    expect(payload.stack).toEqual(stack)
  })

  it('carries the kind of work and the languages worked out from the stack', () => {
    const stack = { languages: ['TypeScript'], frameworks: ['Commander'], tools: [] }

    const payload = threadToPayload(thread([makeEvent({ cwd: '/Users/dev/api' })], { stack }), block([]), { context })

    expect(payload).toMatchObject({ kindOfWork: 'CLI', languages: ['TypeScript'] })
    expect(payload).not.toHaveProperty('languagesCorrected')
  })

  it("carries a person's correction, and marks the languages as corrected", () => {
    const stack = { languages: ['TypeScript'], frameworks: ['Commander'], tools: [] }
    const projectStack = { '/Users/dev/api': { kind: 'Backend', languages: 'Go' } }

    const payload = threadToPayload(
      thread([makeEvent({ cwd: '/Users/dev/api' })], { stack, projectPaths: ['/Users/dev/api'] }),
      block([]),
      { context: { ...context, projectStack } }
    )

    expect(payload).toMatchObject({ kindOfWork: 'Backend', languages: ['Go'], languagesCorrected: true })
  })

  it('adds none of the label fields for a project with nothing to say, so its payload is as it was', () => {
    const payload = threadToPayload(thread([makeEvent({ cwd: '/Users/dev/api' })], { stack: null }), block([]), {
      context,
    })

    expect(Object.keys(payload)).not.toEqual(expect.arrayContaining(['kindOfWork']))
    expect(payload).not.toHaveProperty('languages')
    expect(payload).not.toHaveProperty('languagesCorrected')
  })

  it('carries null when the stack was never detected', () => {
    const payload = threadToPayload(thread([makeEvent({ cwd: '/Users/dev/api' })], { stack: null }), block([]), {
      context,
    })

    expect(payload.stack).toBeNull()
  })
})

describe('spanToPayload: what was read', () => {
  const exploring = makeEvent({
    id: 2,
    category: 'exploring',
    command: 'cat src/a.ts',
    cwd: '/repo',
    metadata: '{"tool":"cat"}',
  })
  const resolver = { repoRootOf: () => '/repo', ignoredAmong: () => new Set<string>() }

  it('gives no event a read list unless the caller can tell which paths git ignores', () => {
    const payload = spanToPayload(makeSpan({ events: [makeEvent(), exploring] }), '2026-08-17')

    expect(payload.events.some((event) => 'reads' in event)).toBe(false)
  })

  it('gives the exploring events what they read, and no other event', () => {
    const span = makeSpan({ events: [makeEvent(), exploring] })

    const payload = spanToPayload(span, '2026-08-17', { readPaths: resolver })

    expect(payload.events.map((event) => event.reads)).toEqual([undefined, ['src/a.ts']])
  })

  it('gives an event no reads in a repository git cannot check', () => {
    const unverifiable = { repoRootOf: () => '/repo', ignoredAmong: () => null }

    const payload = spanToPayload(makeSpan({ events: [exploring] }), '2026-08-17', { readPaths: unverifiable })

    expect(payload.events[0]).not.toHaveProperty('reads')
  })

  it('never puts reads on a payload built from a row alone, which is what the contracts use', () => {
    expect(eventRowToPayload(exploring)).not.toHaveProperty('reads')
  })
})

describe('eventRowToPayload: scripts from standard input', () => {
  const script = (command: string) => eventRowToPayload(makeEvent({ category: 'running', command }))

  it('counts the scripts a command ran, whatever step set its category', () => {
    expect(script("python3 - <<'EOF'\nEOF").scripts).toBe(1)
    expect(
      eventRowToPayload(makeEvent({ category: 'linting', command: "python3 - <<'EOF'\nEOF\nnpx prettier --write src" }))
        .scripts
    ).toBe(1)
    expect(script("python3 - <<'A'\nA\npython3 - <<'B'\nB").scripts).toBe(2)
    expect(script('cat a.py | python3 -').scripts).toBe(1)
    expect(script("python3 <<'EOF'\nEOF").scripts).toBe(1)
    expect(script('python3 -I -').scripts).toBe(1)
  })

  it('has none for a command that runs no script from standard input', () => {
    expect(script('python3 -c "print(1)"')).not.toHaveProperty('scripts')
    expect(script('python3 x.py')).not.toHaveProperty('scripts')
    expect(script('npm test')).not.toHaveProperty('scripts')
  })

  it('never reaches a contract: the count is not one of the fields they copy', () => {
    const payload = script("python3 - <<'EOF'\nEOF")

    expect(payload.scripts).toBe(1)
    expect(Object.keys(eventToJson(makeEvent({ command: "python3 - <<'EOF'\nEOF" })))).not.toContain('scripts')
  })
})

describe('spanToPayload: what the agent said a command is for', () => {
  const described = makeEvent({
    category: 'running',
    command: 'npx vitest run',
    metadata: '{"tool":"vitest","intent":"Run the tests"}',
  })
  const contextWith = (showAgentRecaps: boolean | undefined) => ({
    projects: {},
    homeDir: '/home/dev',
    ...(showAgentRecaps === undefined ? {} : { showAgentRecaps }),
  })

  it('keeps the intent where recaps are shown: with capture.agentMessages on', () => {
    const payload = spanToPayload(makeSpan({ events: [described] }), '2026-08-17', { context: contextWith(true) })

    expect(payload.events[0].metadata).toEqual({ tool: 'vitest', intent: 'Run the tests' })
  })

  it('leaves it out otherwise, and everything else of the metadata in', () => {
    for (const showAgentRecaps of [false, undefined]) {
      const payload = spanToPayload(makeSpan({ events: [described] }), '2026-08-17', {
        context: contextWith(showAgentRecaps),
      })

      expect(payload.events[0].metadata).toEqual({ tool: 'vitest' })
    }
  })

  it('is the same payload for an event that has none', () => {
    const plain = makeEvent({ metadata: '{"message":"fix: bug"}' })

    const payload = spanToPayload(makeSpan({ events: [plain] }), '2026-08-17')

    expect(payload.events[0]).toEqual(eventRowToPayload(plain))
  })

  it('leaves the payload built from a row alone as it was: contracts decide for themselves', () => {
    expect(eventRowToPayload(described).metadata).toEqual({ tool: 'vitest', intent: 'Run the tests' })
  })
})

describe('spanToPayload: the recaps of each turn', () => {
  const session = {
    id: 7,
    source: 'claude-code',
    sessionId: 'conversation-1',
    startedAt: '2026-08-17T09:00:00.000Z',
    lastSeenAt: '2026-08-17T09:50:00.000Z',
    endedAt: null,
    recap: 'Latest',
    recaps: [
      { capturedAt: '2026-08-17T09:20:00.000Z', text: 'First turn' },
      { capturedAt: '2026-08-17T09:50:00.000Z', text: 'Latest' },
    ],
  }
  const agentSessionsFor = (showAgentRecaps: boolean | undefined) =>
    spanToPayload(makeSpan(), '2026-08-17', {
      agentSessions: [session],
      context: { projects: {}, homeDir: '/home/dev', ...(showAgentRecaps === undefined ? {} : { showAgentRecaps }) },
    }).agentSessions

  it('carries every turn with its time when recaps are shown', () => {
    expect(agentSessionsFor(true)).toEqual([
      {
        id: 7,
        source: 'claude-code',
        sessionId: 'conversation-1',
        lastSeenAt: '2026-08-17T09:50:00.000Z',
        recap: 'Latest',
        recaps: session.recaps,
      },
    ])
  })

  it('carries none of them, and no latest one, when they are not', () => {
    for (const shown of [false, undefined]) {
      const [payload] = agentSessionsFor(shown) ?? []

      expect(payload.recap).toBeNull()
      expect(payload).not.toHaveProperty('recaps')
    }
  })
})

describe('spanToPayload: which files an edit may be named by', () => {
  const editOf = (filePath: string) =>
    makeEvent({ id: 3, category: 'code_edit', command: '', cwd: '/repo', file_path: filePath })
  const checked = (ignored: string[]) => ({
    repoRootOf: () => '/repo',
    ignoredAmong: (_root: string, paths: string[]) => new Set(paths.filter((candidate) => ignored.includes(candidate))),
  })

  it('names an edit by its path in the repository when git was asked', () => {
    const payload = spanToPayload(makeSpan({ events: [editOf('/repo/src/a.ts')] }), '2026-08-17', {
      readPaths: checked([]),
    })

    expect(payload.events[0].changedPath).toBe('src/a.ts')
  })

  it('leaves an edit of a file git ignores out of the story altogether', () => {
    const payload = spanToPayload(makeSpan({ events: [editOf('/repo/docs/plan/x.md')] }), '2026-08-17', {
      readPaths: checked(['docs/plan/x.md']),
    })

    expect(payload.events).toEqual([])
  })

  it('does not list a branch, or say anything of a session, whose only work was on files git ignores', () => {
    const payload = spanToPayload(makeSpan({ events: [editOf('/repo/docs/plan/x.md')] }), '2026-08-17', {
      readPaths: checked(['docs/plan/x.md']),
    })

    expect(payload.branches).toEqual([])
    expect(payload.branch).toBeNull()
    expect(payload.commits).toEqual([])
  })

  it('gives an edit no name when git was not asked, as `context` and a payload built from a row alone do', () => {
    const payload = spanToPayload(makeSpan({ events: [editOf('/repo/src/a.ts')] }), '2026-08-17')

    expect(payload.events[0]).not.toHaveProperty('changedPath')
    expect(eventRowToPayload(editOf('/repo/src/a.ts'))).not.toHaveProperty('changedPath')
  })
})

describe('eventRowToPayload: the files an event created, deleted or renamed (WOR-175)', () => {
  it('never carries the old path of a rename, nor any file path for a delete or a rename', () => {
    const rename = makeEvent({
      category: 'file_rename',
      file_path: '/repo/src/new.ts',
      metadata: '{"from":"/repo/src/old.ts"}',
    })
    const deleted = makeEvent({ category: 'file_delete', file_path: '/repo/src/gone.ts', metadata: null })

    const payloads = [eventRowToPayload(rename), eventRowToPayload(deleted)]

    expect(JSON.stringify(payloads)).not.toContain('/repo/src')
    expect(payloads[0]).not.toHaveProperty('filePath')
    expect(payloads[1]).not.toHaveProperty('filePath')
    expect(payloads[0].metadata).toEqual({})
  })

  it('keeps the path of an edit, and the action of a create, as before', () => {
    const created = eventRowToPayload(
      makeEvent({
        category: 'code_edit',
        file_path: '/repo/src/new.ts',
        metadata: '{"linesAdded":3,"linesRemoved":0,"action":"create"}',
      })
    )

    expect(created.filePath).toBe('/repo/src/new.ts')
    expect(created.metadata).toEqual({ linesAdded: 3, linesRemoved: 0, action: 'create' })
  })

  it('keeps a from that is not a rename’s old path', () => {
    expect(eventRowToPayload(makeEvent({ category: 'versioning', metadata: '{"from":"main"}' })).metadata).toEqual({
      from: 'main',
    })
  })
})

describe("eventRowToPayload and a row's dialect", () => {
  it('reads a PowerShell row as PowerShell: its git moves are not read yet, and its dialect is never told', () => {
    const command = 'git switch -c feat/x'
    const powershell = eventRowToPayload(
      makeEvent({ command, category: 'versioning', metadata: '{"dialect":"pwsh","tool":"git"}' })
    )
    const posix = eventRowToPayload(makeEvent({ command, category: 'versioning', metadata: '{"tool":"git"}' }))

    expect(posix.gitMoves).toBeDefined()
    expect(powershell.gitMoves).toBeUndefined()
    expect(powershell.metadata).toEqual({ tool: 'git' })
  })

  it('gives no credit to the 0 of a PowerShell line with structure that POSIX would credit', () => {
    const command = 'npm test; Write-Host done'
    const powershell = eventRowToPayload(
      makeEvent({ command, category: 'testing', exit_code: 0, metadata: '{"dialect":"pwsh"}' })
    )
    expect(powershell.exitCode).toBeNull()
  })
})
