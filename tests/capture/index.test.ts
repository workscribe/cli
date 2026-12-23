import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('fs', () => ({ default: { existsSync: vi.fn() } }))

vi.mock('../../src/db', () => ({
  insertEvent: vi.fn(),
  getLastEvent: vi.fn(),
  mergeRecentEdit: vi.fn(),
  getLastEventForCwd: vi.fn(),
  readStoredProjectStack: vi.fn(),
  saveStoredProjectStack: vi.fn(),
  touchStoredProjectStack: vi.fn(),
}))

vi.mock('../../src/config', () => ({ readConfig: vi.fn() }))

vi.mock('../../src/normalize/patterns', () => ({ normalizeCommand: vi.fn() }))

vi.mock('../../src/capture/filter', () => ({
  shouldFilter: vi.fn(),
  isDuplicate: vi.fn(),
}))

vi.mock('../../src/capture/redact', () => ({ redact: vi.fn() }))

vi.mock('../../src/capture/git', () => ({ getRepoContext: vi.fn() }))

vi.mock('../../src/capture/git-snapshot', () => ({
  getCommitsSince: vi.fn(),
  getCommitsDuring: vi.fn(() => []),
  latestCommitSubject: vi.fn(),
}))

vi.mock('../../src/capture/aider', () => ({ readLastAiderPrompt: vi.fn() }))

vi.mock('../../src/stack/project-files', () => ({ readProjectFiles: vi.fn() }))

vi.mock('../../src/capture/commit-message-file', () => ({ readCommitMessageFile: vi.fn() }))

vi.mock('../../src/config/registry', () => ({
  loadAIToolRegistry: vi.fn().mockReturnValue([
    { tool: 'claude', pattern: '^claude\\b', hook: 'claude-code', contextSource: 'hook' },
    { tool: 'aider', pattern: '^aider\\b', hook: null, contextSource: 'history-file' },
    { tool: 'gemini', pattern: '^gemini\\b', hook: null, contextSource: null },
    { tool: 'codex', pattern: '^codex\\b', hook: null, contextSource: null },
  ]),
}))

vi.mock('../../src/capture/hooks/overlaps', () => ({
  agentSourcesWith: vi.fn(),
  allAgentSources: vi.fn(() => ['claude-code', 'cursor', 'copilot-vscode']),
}))

vi.mock('../../src/utils/paths', () => ({ PAUSE_FLAG_PATH: '/home/user/.workscribe/paused' }))

import fs from 'fs'
import path from 'path'
import {
  insertEvent,
  getLastEvent,
  getLastEventForCwd,
  mergeRecentEdit,
  readStoredProjectStack,
  saveStoredProjectStack,
} from '../../src/db'
import { readProjectFiles } from '../../src/stack/project-files'
import { readConfig } from '../../src/config'
import { normalizeCommand } from '../../src/normalize/patterns'
import { shouldFilter, isDuplicate } from '../../src/capture/filter'
import { redact } from '../../src/capture/redact'
import { getRepoContext } from '../../src/capture/git'
import { readCommitMessageFile } from '../../src/capture/commit-message-file'
import { getCommitsDuring, getCommitsSince, latestCommitSubject } from '../../src/capture/git-snapshot'
import { readLastAiderPrompt } from '../../src/capture/aider'
import { agentSourcesWith } from '../../src/capture/hooks/overlaps'
import { captureCommand } from '../../src/capture'
import { hostPath } from '../helpers/host-path'

/** A host path written with `/`, for a command's text: to the shell a `\\` there is an escape */
const inCommand = (posixPath: string) => hostPath(posixPath).replace(/\\/g, '/')

const mockFs = fs as unknown as Record<string, ReturnType<typeof vi.fn>>
const mockInsertEvent = insertEvent as ReturnType<typeof vi.fn>
const mockReadConfig = readConfig as ReturnType<typeof vi.fn>
const mockNormalize = normalizeCommand as ReturnType<typeof vi.fn>
const mockShouldFilter = shouldFilter as ReturnType<typeof vi.fn>
const mockIsDuplicate = isDuplicate as ReturnType<typeof vi.fn>
const mockRedact = redact as ReturnType<typeof vi.fn>
const mockGetRepoContext = getRepoContext as ReturnType<typeof vi.fn>
const mockGetLastEvent = getLastEvent as ReturnType<typeof vi.fn>
const mockGetLastEventForCwd = getLastEventForCwd as ReturnType<typeof vi.fn>
const mockMergeRecentEdit = mergeRecentEdit as ReturnType<typeof vi.fn>
const mockAgentSourcesWith = agentSourcesWith as ReturnType<typeof vi.fn>
const mockReadLastAiderPrompt = readLastAiderPrompt as ReturnType<typeof vi.fn>
const mockReadStoredStack = readStoredProjectStack as ReturnType<typeof vi.fn>
const mockSaveStoredStack = saveStoredProjectStack as ReturnType<typeof vi.fn>
const mockReadProjectFiles = readProjectFiles as ReturnType<typeof vi.fn>

const BASE_CONFIG = {
  capture: { ignore: [], aiTools: true, includeAiderPrompt: true },
  redact: { extra: [] },
  git: { qualifyRepoName: false },
  projects: {},
  tickets: { pattern: '[A-Z][A-Z0-9]+-\\d+' },
}

beforeEach(() => {
  mockFs.existsSync.mockReturnValue(false) // not paused
  mockReadConfig.mockReturnValue(BASE_CONFIG)
  mockShouldFilter.mockReturnValue(false)
  mockIsDuplicate.mockReturnValue(false)
  mockGetLastEvent.mockReturnValue(undefined)
  mockGetLastEventForCwd.mockReturnValue(undefined)
  mockRedact.mockImplementation((cmd: string) => cmd)
  mockGetRepoContext.mockReturnValue({ repoName: 'myapp', branch: 'main', root: '/repo', remote: null })
  mockNormalize.mockReturnValue({ category: 'shipping', metadata: {} })
  mockReadLastAiderPrompt.mockReturnValue(null)
  mockAgentSourcesWith.mockReturnValue([])
})

describe('captureCommand — capture.aiTools kill switch', () => {
  it('inserts the event when capture.aiTools is true and category is ai_session', () => {
    mockReadConfig.mockReturnValue({ ...BASE_CONFIG, capture: { ignore: [], aiTools: true } })
    mockNormalize.mockReturnValue({ category: 'ai_session', metadata: { tool: 'claude' } })
    captureCommand({ command: 'claude', cwd: '/repo', exitCode: 0, durationMs: 100 })
    expect(mockInsertEvent).toHaveBeenCalledOnce()
  })

  it('skips ai_session events when capture.aiTools is false', () => {
    mockReadConfig.mockReturnValue({ ...BASE_CONFIG, capture: { ignore: [], aiTools: false } })
    mockNormalize.mockReturnValue({ category: 'ai_session', metadata: { tool: 'claude' } })
    captureCommand({ command: 'claude', cwd: '/repo', exitCode: 0, durationMs: 100 })
    expect(mockInsertEvent).not.toHaveBeenCalled()
  })

  it('still captures non-ai_session events when capture.aiTools is false', () => {
    mockReadConfig.mockReturnValue({
      ...BASE_CONFIG,
      capture: { ignore: [], aiTools: false, includeAiderPrompt: true },
    })
    mockNormalize.mockReturnValue({ category: 'shipping', metadata: {} })
    captureCommand({ command: 'git commit', cwd: '/repo', exitCode: 0, durationMs: 50 })
    expect(mockInsertEvent).toHaveBeenCalledOnce()
  })
})

describe('captureCommand — Aider prompt enrichment', () => {
  it('adds prompt to metadata for history-file tools when prompt is found', () => {
    mockNormalize.mockReturnValue({ category: 'ai_session', metadata: { tool: 'aider' } })
    mockReadLastAiderPrompt.mockReturnValue('refactor the payment service')
    captureCommand({ command: 'aider', cwd: '/repo', exitCode: 0, durationMs: 100 })
    const stored = JSON.parse(mockInsertEvent.mock.calls[0][0].metadata)
    expect(stored.prompt).toBe('refactor the payment service')
  })

  it('does not add prompt when readLastAiderPrompt returns null', () => {
    mockNormalize.mockReturnValue({ category: 'ai_session', metadata: { tool: 'aider' } })
    mockReadLastAiderPrompt.mockReturnValue(null)
    captureCommand({ command: 'aider', cwd: '/repo', exitCode: 0, durationMs: 100 })
    const stored = JSON.parse(mockInsertEvent.mock.calls[0][0].metadata)
    expect(stored.prompt).toBeUndefined()
  })

  it('does not call readLastAiderPrompt when includeAiderPrompt is false', () => {
    mockReadConfig.mockReturnValue({
      ...BASE_CONFIG,
      capture: { ignore: [], aiTools: true, includeAiderPrompt: false },
    })
    mockNormalize.mockReturnValue({ category: 'ai_session', metadata: { tool: 'aider' } })
    captureCommand({ command: 'aider', cwd: '/repo', exitCode: 0, durationMs: 100 })
    expect(mockReadLastAiderPrompt).not.toHaveBeenCalled()
  })

  it('does not call readLastAiderPrompt for hook-based tools (e.g. Claude Code)', () => {
    mockNormalize.mockReturnValue({ category: 'ai_session', metadata: { tool: 'claude' } })
    captureCommand({ command: 'claude', cwd: '/repo', exitCode: 0, durationMs: 100 })
    expect(mockReadLastAiderPrompt).not.toHaveBeenCalled()
  })

  it('attaches no prompt to a tool other than Aider, even when Aider history exists', () => {
    mockReadLastAiderPrompt.mockReturnValue('refactor the payment service')
    mockNormalize.mockReturnValue({ category: 'ai_session', metadata: { tool: 'codex' } })

    captureCommand({ command: 'codex', cwd: '/repo', exitCode: 0, durationMs: 100 })

    const stored = JSON.parse(mockInsertEvent.mock.calls[0][0].metadata)
    expect(stored.prompt).toBeUndefined()
    expect(mockReadLastAiderPrompt).not.toHaveBeenCalled()
  })

  it('does not call readLastAiderPrompt for tools with no contextSource', () => {
    mockNormalize.mockReturnValue({ category: 'ai_session', metadata: { tool: 'gemini' } })
    captureCommand({ command: 'gemini', cwd: '/repo', exitCode: 0, durationMs: 100 })
    expect(mockReadLastAiderPrompt).not.toHaveBeenCalled()
  })
})

describe('captureCommand — what the agent said a command is for', () => {
  const stored = () => JSON.parse(mockInsertEvent.mock.calls[0][0].metadata)

  it('stores the intent it is given as metadata.intent', () => {
    mockNormalize.mockReturnValue({ category: 'testing', metadata: { tool: 'vitest' } })

    captureCommand({ command: 'npx vitest run', cwd: '/repo', exitCode: 0, durationMs: 50, intent: 'Run the tests' })

    expect(stored()).toEqual({ tool: 'vitest', intent: 'Run the tests' })
  })

  it('keeps the intent beside a commit message and an unclassified command hint', () => {
    mockNormalize.mockReturnValue({ category: 'shipping', metadata: { message: 'fix: x' } })
    captureCommand({ command: 'git commit -m "fix: x"', cwd: '/repo', exitCode: 0, durationMs: 5, intent: 'Commit it' })
    expect(stored()).toEqual({ message: 'fix: x', intent: 'Commit it' })

    mockInsertEvent.mockClear()
    mockNormalize.mockReturnValue({ category: 'other', metadata: {} })
    captureCommand({ command: 'make deploy', cwd: '/repo', exitCode: 0, durationMs: 5, intent: 'Deploy it' })
    expect(stored()).toMatchObject({ tool: 'make', hint: 'make deploy', intent: 'Deploy it' })
  })

  it('stores no intent key when none is given', () => {
    mockNormalize.mockReturnValue({ category: 'testing', metadata: { tool: 'vitest' } })

    captureCommand({ command: 'npx vitest run', cwd: '/repo', exitCode: 0, durationMs: 50 })

    expect(stored()).toEqual({ tool: 'vitest' })
  })
})

describe('captureCommand — hint passthrough for other events', () => {
  it('sets metadata.tool to the first token of the command', () => {
    mockNormalize.mockReturnValue({ category: 'other', metadata: {} })
    captureCommand({ command: 'nvm install v22.22.0', cwd: '/repo', exitCode: 0, durationMs: 50 })
    const stored = JSON.parse(mockInsertEvent.mock.calls[0][0].metadata)
    expect(stored.tool).toBe('nvm')
  })

  it('sets metadata.hint to the redacted command string', () => {
    mockNormalize.mockReturnValue({ category: 'other', metadata: {} })
    captureCommand({ command: 'nvm install v22.22.0', cwd: '/repo', exitCode: 0, durationMs: 50 })
    const stored = JSON.parse(mockInsertEvent.mock.calls[0][0].metadata)
    expect(stored.hint).toBe('nvm install v22.22.0')
  })

  it('truncates hint to 120 characters', () => {
    const longCmd = 'x '.repeat(100).trim() // 199 chars
    mockNormalize.mockReturnValue({ category: 'other', metadata: {} })
    captureCommand({ command: longCmd, cwd: '/repo', exitCode: 0, durationMs: 50 })
    const stored = JSON.parse(mockInsertEvent.mock.calls[0][0].metadata)
    expect(stored.hint.length).toBe(120)
  })

  it('does not add hint or tool to non-other events', () => {
    mockNormalize.mockReturnValue({ category: 'shipping', metadata: { message: 'fix: bug' } })
    captureCommand({ command: 'git commit -m "fix: bug"', cwd: '/repo', exitCode: 0, durationMs: 50 })
    const stored = JSON.parse(mockInsertEvent.mock.calls[0][0].metadata)
    expect(stored.hint).toBeUndefined()
    expect(stored.tool).toBeUndefined()
  })
})

describe('captureCommand — task_run cross-source dedup', () => {
  it('skips task_run when a shell-sourced event landed for this cwd moments ago', () => {
    mockGetLastEventForCwd.mockReturnValue({
      cwd: '/repo',
      source: null,
      captured_at: new Date().toISOString(),
    })
    captureCommand({ cwd: '/repo', exitCode: null, durationMs: null, type: 'task_run', source: 'vscode' })
    expect(mockInsertEvent).not.toHaveBeenCalled()
  })

  it('still inserts task_run when the last event for this cwd was IDE-sourced, not shell', () => {
    mockGetLastEventForCwd.mockReturnValue({
      cwd: '/repo',
      source: 'vscode',
      captured_at: new Date().toISOString(),
    })
    captureCommand({ cwd: '/repo', exitCode: null, durationMs: null, type: 'task_run', source: 'vscode' })
    expect(mockInsertEvent).toHaveBeenCalledOnce()
  })

  it('still inserts task_run when the shell-sourced event is outside the dedup window', () => {
    mockGetLastEventForCwd.mockReturnValue({
      cwd: '/repo',
      source: null,
      captured_at: new Date(Date.now() - 60_000).toISOString(),
    })
    captureCommand({ cwd: '/repo', exitCode: null, durationMs: null, type: 'task_run', source: 'vscode' })
    expect(mockInsertEvent).toHaveBeenCalledOnce()
  })

  it('still inserts task_run when there is no prior event for this cwd', () => {
    mockGetLastEventForCwd.mockReturnValue(undefined)
    captureCommand({ cwd: '/repo', exitCode: null, durationMs: null, type: 'task_run', source: 'vscode' })
    expect(mockInsertEvent).toHaveBeenCalledOnce()
  })

  it('does not apply this dedup to other IDE event types', () => {
    mockGetLastEventForCwd.mockReturnValue({
      cwd: '/repo',
      source: null,
      captured_at: new Date().toISOString(),
    })
    captureCommand({ cwd: '/repo', exitCode: null, durationMs: null, type: 'debug_start', source: 'vscode' })
    expect(mockInsertEvent).toHaveBeenCalledOnce()
  })
})

// WOR-118: the shell path once skipped git.qualifyRepoName, so shell and IDE events for one repo got different names
describe('captureCommand — repo naming', () => {
  const QUALIFIED_CONFIG = { ...BASE_CONFIG, git: { qualifyRepoName: true }, projects: { '/repo': 'my-name' } }

  beforeEach(() => {
    mockReadConfig.mockReturnValue(QUALIFIED_CONFIG)
    mockGetRepoContext.mockReturnValue({ repoName: 'acme/api', branch: 'main', root: '/repo', remote: null })
  })

  it('names shell (and AI-tool hook) events from the full config', () => {
    captureCommand({ command: 'npm test', cwd: '/repo', exitCode: 0, durationMs: 10 })

    expect(mockGetRepoContext).toHaveBeenCalledWith('/repo', QUALIFIED_CONFIG)
    expect(mockInsertEvent).toHaveBeenCalledWith(expect.objectContaining({ repo_name: 'acme/api' }))
  })

  it('names IDE events from the same config, so both paths agree', () => {
    captureCommand({ cwd: '/repo', exitCode: null, durationMs: null, type: 'task_run', source: 'vscode' })

    expect(mockGetRepoContext).toHaveBeenCalledWith('/repo', QUALIFIED_CONFIG)
    expect(mockInsertEvent).toHaveBeenCalledWith(expect.objectContaining({ repo_name: 'acme/api' }))
  })
})

describe('captureCommand — bounded stored command', () => {
  const COMMIT_THEN_SWITCH = 'git commit -F - <<EOF\nfeat: add the thing\nEOF\ngit switch -c feat/y'

  it('stores the command without its heredoc body, and checks for a duplicate on that form', () => {
    captureCommand({ command: COMMIT_THEN_SWITCH, cwd: '/repo', exitCode: 0, durationMs: 10 })

    const stored = 'git commit -F - <<EOF\nEOF\ngit switch -c feat/y'
    expect(mockInsertEvent).toHaveBeenCalledWith(expect.objectContaining({ command: stored }))
    expect(mockIsDuplicate).toHaveBeenCalledWith(stored, '/repo', undefined, undefined, expect.any(Number))
  })

  it('classifies the whole command, so a message in the heredoc is still read', () => {
    captureCommand({ command: COMMIT_THEN_SWITCH, cwd: '/repo', exitCode: 0, durationMs: 10 })

    expect(mockNormalize).toHaveBeenCalledWith(COMMIT_THEN_SWITCH, expect.anything())
  })

  it('reads the commit message from the heredoc the stored command no longer has', async () => {
    const { normalizeCommand: realNormalize } =
      await vi.importActual<typeof import('../../src/normalize/patterns')>('../../src/normalize/patterns')
    mockNormalize.mockImplementation(realNormalize)

    captureCommand({ command: COMMIT_THEN_SWITCH, cwd: '/repo', exitCode: 0, durationMs: 10 })

    const [event] = mockInsertEvent.mock.calls[0]
    expect(event.command).not.toContain('feat: add the thing')
    expect(JSON.parse(event.metadata).message).toBe('feat: add the thing')
  })

  it('checks for a duplicate on the redacted form of a command that holds a secret', () => {
    mockRedact.mockReturnValue('deploy --token=[REDACTED]')

    captureCommand({ command: 'deploy --token=FAKEVALUE', cwd: '/repo', exitCode: 0, durationMs: 10 })

    expect(mockIsDuplicate).toHaveBeenCalledWith(
      'deploy --token=[REDACTED]',
      '/repo',
      undefined,
      undefined,
      expect.any(Number)
    )
  })

  it('keeps a heredoc body out of the hint of an unclassified command', () => {
    mockNormalize.mockReturnValue({ category: 'other', metadata: {} })

    captureCommand({
      command: "cat <<'EOF' > notes.md\nthe body of the script\nEOF",
      cwd: '/repo',
      exitCode: 0,
      durationMs: 10,
    })

    const stored = JSON.parse(mockInsertEvent.mock.calls[0][0].metadata)
    expect(stored.hint).toBe("cat <<'EOF' > notes.md\nEOF")
  })

  it('bounds a command from an IDE the same way', () => {
    captureCommand({
      command: 'cat <<EOF\nbody\nEOF',
      cwd: '/repo',
      exitCode: null,
      durationMs: null,
      type: 'task_run',
    })

    expect(mockInsertEvent).toHaveBeenCalledWith(expect.objectContaining({ command: 'cat <<EOF\nEOF' }))
  })
})

describe('captureCommand — one action, one event (WOR-160)', () => {
  const AGENT_SOURCES = ['claude-code', 'cursor', 'copilot-vscode']
  const lastRow = (source: string | null) => ({
    command: 'npm test',
    cwd: '/repo',
    captured_at: new Date().toISOString(),
    source,
  })

  it('gives a shell command no merge rule while no agent shares the shell hook', () => {
    captureCommand({ command: 'npm test', cwd: '/repo', exitCode: 0, durationMs: 10 })

    expect(mockInsertEvent.mock.calls[0][0].merge).toBeUndefined()
  })

  it('has a shell command look for the rows of agents that share the shell hook', () => {
    mockAgentSourcesWith.mockImplementation((overlap: string) =>
      overlap === 'shellCommands' ? ['copilot-vscode'] : []
    )

    captureCommand({ command: 'npm test', cwd: '/repo', exitCode: 0, durationMs: 10 })

    expect(mockInsertEvent.mock.calls[0][0].merge).toEqual({ kind: 'shell-command', agentSources: ['copilot-vscode'] })
  })

  it('has an agent command always look for another agent’s copy, and for the shell row when its terminal shares the hook', () => {
    captureCommand({
      command: 'npm test',
      cwd: '/repo',
      exitCode: 0,
      durationMs: 10,
      source: 'cursor',
      overlaps: {},
    })
    captureCommand({
      command: 'npm test',
      cwd: '/repo',
      exitCode: 0,
      durationMs: 10,
      source: 'copilot-vscode',
      overlaps: { shellCommands: true },
    })

    expect(mockInsertEvent.mock.calls[0][0].merge).toEqual({
      kind: 'agent-command',
      sharesShell: false,
      agentSources: AGENT_SOURCES,
    })
    expect(mockInsertEvent.mock.calls[1][0].merge).toEqual({
      kind: 'agent-command',
      sharesShell: true,
      agentSources: AGENT_SOURCES,
    })
  })

  it('gives a command from another tool, with a source of its own, no shell rule', () => {
    mockAgentSourcesWith.mockReturnValue(['copilot-vscode'])

    captureCommand({ command: 'npm test', cwd: '/repo', exitCode: 0, durationMs: 10, source: 'aider' })

    expect(mockInsertEvent.mock.calls[0][0].merge).toBeUndefined()
  })

  it('lets a row from a source it merges with through the duplicate check', () => {
    mockAgentSourcesWith.mockReturnValue(['copilot-vscode'])
    mockGetLastEvent.mockReturnValue(lastRow('copilot-vscode'))
    mockIsDuplicate.mockReturnValue(true)

    captureCommand({ command: 'npm test', cwd: '/repo', exitCode: 0, durationMs: 10 })

    expect(mockInsertEvent).toHaveBeenCalledOnce()
  })

  it('still drops a duplicate from a source it can’t merge with', () => {
    mockGetLastEvent.mockReturnValue(lastRow('copilot-vscode'))
    mockIsDuplicate.mockReturnValue(true)

    captureCommand({ command: 'npm test', cwd: '/repo', exitCode: 0, durationMs: 10 })

    expect(mockInsertEvent).not.toHaveBeenCalled()
  })

  it('has an agent edit and an editor save look for each other', () => {
    mockAgentSourcesWith.mockImplementation((overlap: string) => (overlap === 'editorSaves' ? ['copilot-vscode'] : []))
    const edit = { cwd: '/repo', exitCode: null, durationMs: null, type: 'code_edit', file: '/repo/a.ts' }

    captureCommand({ ...edit, source: 'copilot-vscode', overlaps: { editorSaves: true } })
    captureCommand({ ...edit, source: 'vscode' })

    expect(mockInsertEvent.mock.calls[0][0].merge).toEqual({
      kind: 'agent-edit',
      sharesSaves: true,
      agentSources: AGENT_SOURCES,
    })
    expect(mockInsertEvent.mock.calls[1][0].merge).toEqual({ kind: 'editor-save', agentSources: ['copilot-vscode'] })
  })

  it('gives a save no merge rule while no agent shares the editor’s saves', () => {
    captureCommand({
      cwd: '/repo',
      exitCode: null,
      durationMs: null,
      type: 'code_edit',
      file: '/repo/a.ts',
      source: 'vscode',
    })

    expect(mockInsertEvent.mock.calls[0][0].merge).toBeUndefined()
  })
})

describe('captureCommand — project links', () => {
  const API_PROJECT = { identity: 'remote:github.com/acme/api', kind: 'remote' }

  beforeEach(() => {
    mockGetRepoContext.mockReturnValue({
      repoName: 'api',
      branch: 'main',
      root: '/repo',
      remote: null,
      project: API_PROJECT,
    })
  })

  it("links a shell event to the work directory's project and branch", () => {
    captureCommand({ command: 'npm test', cwd: '/repo', exitCode: 0, durationMs: 10 })

    expect(mockInsertEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        repo_name: 'api',
        dimensions: { project: { ...API_PROJECT, name: 'api', root: '/repo' }, branch: 'main', files: [] },
      })
    )
  })

  it('redacts a command from an IDE, even when it also names a file', () => {
    mockRedact.mockReturnValue('run --password=[REDACTED]')

    captureCommand({
      command: 'run --password=FAKEVALUE',
      cwd: '/repo',
      exitCode: null,
      durationMs: null,
      type: 'task_run',
      file: '/repo/src/a.ts',
    })

    expect(mockInsertEvent).toHaveBeenCalledWith(
      expect.objectContaining({ command: 'run --password=[REDACTED]', file_path: '/repo/src/a.ts' })
    )
  })

  it("stores an edit's line counts", () => {
    captureCommand({
      cwd: '/repo',
      exitCode: null,
      durationMs: null,
      type: 'code_edit',
      file: '/repo/src/a.ts',
      source: 'vscode',
      linesAdded: 3,
      linesRemoved: 1,
    })

    expect(mockMergeRecentEdit).toHaveBeenCalledWith(
      expect.objectContaining({
        filePath: '/repo/src/a.ts',
        cwd: '/repo',
        source: 'vscode',
        counts: { linesAdded: 3, linesRemoved: 1 },
        windowMs: 30_000,
      })
    )
    expect(mockInsertEvent).toHaveBeenCalledWith(
      expect.objectContaining({ metadata: '{"linesAdded":3,"linesRemoved":1}' })
    )
  })

  it('stores unknown counts as null when the sender gave none', () => {
    captureCommand({ cwd: '/repo', exitCode: null, durationMs: null, type: 'code_edit', file: '/repo/src/a.ts' })

    expect(mockMergeRecentEdit).toHaveBeenCalledWith(expect.objectContaining({ source: null }))
    expect(mockInsertEvent).toHaveBeenCalledWith(
      expect.objectContaining({ metadata: '{"linesAdded":null,"linesRemoved":null}' })
    )
  })

  it('stores nothing new when the edit merged into a recent one', () => {
    mockMergeRecentEdit.mockReturnValueOnce(true)

    captureCommand({ cwd: '/repo', exitCode: null, durationMs: null, type: 'code_edit', file: '/repo/src/a.ts' })

    expect(mockInsertEvent).not.toHaveBeenCalled()
  })

  it('keeps other editor events without metadata, and never merges them', () => {
    captureCommand({ cwd: '/repo', exitCode: null, durationMs: null, type: 'debug_start', file: '/repo/src/a.ts' })

    expect(mockMergeRecentEdit).not.toHaveBeenCalled()
    expect(mockInsertEvent).toHaveBeenCalledWith(expect.objectContaining({ metadata: null }))
  })

  it('stores a save with no command under its path, without redacting it', () => {
    captureCommand({ cwd: '/repo', exitCode: null, durationMs: null, type: 'code_edit', file: '/repo/src/a.ts' })

    expect(mockRedact).not.toHaveBeenCalled()
    expect(mockInsertEvent).toHaveBeenCalledWith(expect.objectContaining({ command: '/repo/src/a.ts' }))
  })

  it('links an editor save to its file, keeping the text columns as before', () => {
    captureCommand({ cwd: '/repo', exitCode: null, durationMs: null, type: 'code_edit', file: '/repo/src/a.ts' })

    expect(mockInsertEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        repo_name: 'api',
        file_path: '/repo/src/a.ts',
        dimensions: expect.objectContaining({ files: [{ relativePath: 'src/a.ts', action: 'save' }] }),
      })
    )
  })
})

// WOR-144: the tickets an event names go with it to the writer, which links them with its project
describe('captureCommand — tickets', () => {
  const CLI_PROJECT = { identity: 'remote:github.com/workscribe/cli', kind: 'remote' }

  beforeEach(() => {
    mockGetRepoContext.mockReturnValue({
      repoName: 'cli',
      branch: 'feat/WOR-123-context-file-details',
      root: '/repo',
      remote: null,
      project: CLI_PROJECT,
    })
  })

  it("passes a shell commit's tickets from its branch and its message", () => {
    mockNormalize.mockReturnValue({ category: 'shipping', metadata: { message: 'WOR-7 fix the redirect' } })

    captureCommand({ command: 'git commit -m "WOR-7 fix the redirect"', cwd: '/repo', exitCode: 0, durationMs: 10 })

    expect(mockInsertEvent).toHaveBeenCalledWith(
      expect.objectContaining({ tickets: { branch: ['WOR-123'], commits: ['WOR-7'] } })
    )
  })

  it("passes an editor save's branch ticket, and none for a save in another repo", () => {
    captureCommand({ cwd: '/repo', exitCode: null, durationMs: null, type: 'code_edit', file: '/repo/src/a.ts' })
    expect(mockInsertEvent).toHaveBeenLastCalledWith(
      expect.objectContaining({ tickets: { branch: ['WOR-123'], commits: [] } })
    )

    // A file outside the open folder's repo: its branch isn't linked, so it names no ticket
    mockGetRepoContext.mockReturnValue({ repoName: null, branch: 'feat/WOR-123-x', root: null, remote: null })
    captureCommand({ cwd: '/elsewhere', exitCode: null, durationMs: null, type: 'code_edit', file: '/other/b.ts' })
    expect(mockInsertEvent).toHaveBeenLastCalledWith(expect.objectContaining({ tickets: { branch: [], commits: [] } }))
  })

  it('uses the default pattern when config.json has no tickets section', () => {
    mockReadConfig.mockReturnValue({ ...BASE_CONFIG, tickets: undefined })

    captureCommand({ command: 'npm test', cwd: '/repo', exitCode: 0, durationMs: 10 })

    expect(mockInsertEvent).toHaveBeenCalledWith(
      expect.objectContaining({ tickets: { branch: ['WOR-123'], commits: [] } })
    )
  })
})

// WOR-143: a hook command records the agent conversation it came from
describe('captureCommand — agent sessions', () => {
  const CONVERSATION = { source: 'claude-code', sessionId: 'conversation-1' }

  it('passes the agent session on with a shell command', () => {
    captureCommand({ command: 'npm test', cwd: '/repo', exitCode: 0, durationMs: 10, agentSession: CONVERSATION })

    expect(mockInsertEvent).toHaveBeenCalledWith(expect.objectContaining({ agentSession: CONVERSATION }))
  })

  it('passes none with a shell command that came without one', () => {
    captureCommand({ command: 'npm test', cwd: '/repo', exitCode: 0, durationMs: 10 })

    expect(mockInsertEvent).toHaveBeenCalledWith(expect.objectContaining({ agentSession: undefined }))
  })

  it("links an agent's edit to its session, and passes it to the merge", () => {
    captureCommand({
      cwd: '/repo',
      exitCode: null,
      durationMs: null,
      type: 'code_edit',
      file: '/repo/src/a.ts',
      source: 'claude-code',
      agentSession: CONVERSATION,
    })

    expect(mockMergeRecentEdit).toHaveBeenCalledWith(expect.objectContaining({ agentSession: CONVERSATION }))
    expect(mockInsertEvent).toHaveBeenCalledWith(expect.objectContaining({ agentSession: CONVERSATION }))
  })

  it('links an editor save to no session', () => {
    captureCommand({ cwd: '/repo', exitCode: null, durationMs: null, type: 'code_edit', file: '/repo/src/a.ts' })

    expect(mockInsertEvent).toHaveBeenCalledWith(expect.objectContaining({ agentSession: undefined }))
  })
})

// WOR-127: a commit belongs to the repo it was made in, which isn't always where the command was typed
describe('captureCommand — where the work happened', () => {
  function capturedWith(command: string, matchedStep: string, source?: string) {
    mockNormalize.mockReturnValue({ category: 'shipping', metadata: { message: 'x' }, matchedStep })
    captureCommand({ command, cwd: '/r/api', exitCode: 0, durationMs: 10, source })
    return vi.mocked(getRepoContext).mock.calls.at(-1)?.[0]
  }

  it('credits a `git -C` commit to that directory, and keeps the cwd the command ran in', () => {
    expect(capturedWith('git -C ../web commit -m x', 'git -C ../web commit -m x')).toBe(hostPath('/r/web'))
    expect(mockInsertEvent).toHaveBeenCalledWith(expect.objectContaining({ cwd: '/r/api' }))
  })

  it("doesn't follow a leading `cd` for any source — cwd is already where the shell ended up", () => {
    expect(capturedWith('cd /r/web && git commit -m x', 'git commit -m x', 'claude-code')).toBe('/r/api')
    expect(capturedWith('cd /r/web && git commit -m x', 'git commit -m x')).toBe('/r/api')
  })

  it('reads a `-F <file>` message from the work directory, redacted, and never stores the path', () => {
    mockNormalize.mockReturnValue({
      category: 'shipping',
      metadata: { message: null, messageFile: 'msg.txt' },
      matchedStep: 'git -C ../web commit -F msg.txt',
    })
    vi.mocked(readCommitMessageFile).mockReturnValue('feat: from a file')

    captureCommand({ command: 'git -C ../web commit -F msg.txt', cwd: '/r/api', exitCode: 0, durationMs: 10 })

    expect(readCommitMessageFile).toHaveBeenCalledWith('msg.txt', hostPath('/r/web'))
    const stored = JSON.parse(vi.mocked(mockInsertEvent).mock.calls[0][0].metadata as string)
    expect(stored).toEqual({ message: 'feat: from a file' })
  })

  it("redacts an AI session's commit subjects, with the configured patterns", () => {
    mockReadConfig.mockReturnValue({ ...BASE_CONFIG, redact: { extra: ['INTERNAL'] } })
    mockNormalize.mockReturnValue({ category: 'ai_session', metadata: { tool: 'claude' }, matchedStep: 'claude' })
    vi.mocked(getCommitsSince).mockReturnValue(['set --password=FAKEVALUE'])
    mockRedact.mockImplementation((text: string, extra: string[]) =>
      extra.includes('INTERNAL') ? text.replace('FAKEVALUE', '[REDACTED]') : text
    )

    captureCommand({ command: 'claude', cwd: '/r/api', exitCode: 0, durationMs: 10, gitBefore: 'abc123' })

    const stored = JSON.parse(mockInsertEvent.mock.calls[0][0].metadata as string) as { commits: string[] }
    expect(stored.commits).toEqual(['set --password=[REDACTED]'])
  })

  it('passes the configured patterns to an Aider prompt', () => {
    mockReadConfig.mockReturnValue({ ...BASE_CONFIG, redact: { extra: ['INTERNAL'] } })
    mockNormalize.mockReturnValue({ category: 'ai_session', metadata: { tool: 'aider' } })

    captureCommand({ command: 'aider', cwd: '/repo', exitCode: 0, durationMs: 10 })

    expect(mockReadLastAiderPrompt).toHaveBeenCalledWith('/repo', ['INTERNAL'])
  })

  it("looks for an AI session's commits in the work directory", () => {
    mockNormalize.mockReturnValue({ category: 'ai_session', metadata: { tool: 'claude' }, matchedStep: 'claude' })
    vi.mocked(getCommitsSince).mockReturnValue([])

    captureCommand({ command: 'claude', cwd: '/r/api', exitCode: 0, durationMs: 10, gitBefore: 'abc123' })

    expect(getCommitsSince).toHaveBeenCalledWith('abc123', '/r/api')
  })

  describe('from the reflog, for a hook that sends no HEAD before the command (WOR-224)', () => {
    const NOW = new Date('2026-01-01T10:00:40.000Z')
    const SESSION_DURATION_MS = 20_000
    const session = { command: 'claude', cwd: '/r/api', exitCode: 0 }

    beforeEach(() => {
      vi.useFakeTimers()
      vi.setSystemTime(NOW)
      vi.mocked(getCommitsDuring).mockReturnValue([])
      mockNormalize.mockReturnValue({ category: 'ai_session', metadata: { tool: 'claude' }, matchedStep: 'claude' })
    })
    afterEach(() => {
      vi.useRealTimers()
    })

    it('asks for the session run, from the capture time back by its duration', () => {
      captureCommand({ ...session, durationMs: SESSION_DURATION_MS })

      expect(getCommitsDuring).toHaveBeenCalledWith({ start: new Date('2026-01-01T10:00:20.000Z'), end: NOW }, '/r/api')
      expect(getCommitsSince).not.toHaveBeenCalled()
    })

    it('ends the range at the time it stores for the event', () => {
      captureCommand({ ...session, durationMs: SESSION_DURATION_MS })

      const { end } = vi.mocked(getCommitsDuring).mock.calls[0][0]
      expect(mockInsertEvent.mock.calls[0][0].captured_at).toBe(end.toISOString())
    })

    it('stores the commits, redacted', () => {
      mockReadConfig.mockReturnValue({ ...BASE_CONFIG, redact: { extra: ['INTERNAL'] } })
      vi.mocked(getCommitsDuring).mockReturnValue(['set --password=FAKEVALUE'])
      mockRedact.mockImplementation((text: string, extra: string[]) =>
        extra.includes('INTERNAL') ? text.replace('FAKEVALUE', '[REDACTED]') : text
      )

      captureCommand({ ...session, durationMs: SESSION_DURATION_MS })

      const stored = JSON.parse(mockInsertEvent.mock.calls[0][0].metadata as string) as { commits: string[] }
      expect(stored.commits).toEqual(['set --password=[REDACTED]'])
    })

    it('prefers the HEAD an older hook sent', () => {
      vi.mocked(getCommitsSince).mockReturnValue([])

      captureCommand({ ...session, durationMs: SESSION_DURATION_MS, gitBefore: 'abc123' })

      expect(getCommitsSince).toHaveBeenCalledWith('abc123', '/r/api')
      expect(getCommitsDuring).not.toHaveBeenCalled()
    })

    it.each([null, Number.NaN, -5])('asks for nothing when the duration is %s', (durationMs) => {
      captureCommand({ ...session, durationMs })

      expect(getCommitsDuring).not.toHaveBeenCalled()
      expect(getCommitsSince).not.toHaveBeenCalled()
      expect(mockInsertEvent.mock.calls[0][0].metadata).not.toContain('commits')
    })

    it('asks for nothing for a command that is not an AI session', () => {
      mockNormalize.mockReturnValue({ category: 'testing', metadata: {} })

      captureCommand({ command: 'npm test', cwd: '/r/api', exitCode: 0, durationMs: SESSION_DURATION_MS })

      expect(getCommitsDuring).not.toHaveBeenCalled()
    })
  })
})

describe('captureCommand — the commit check, for a source that reports no failure', () => {
  const commit = { command: 'git commit -m "fix: bug"', cwd: '/repo', exitCode: null, durationMs: null }

  beforeEach(() => {
    mockNormalize.mockReturnValue({ category: 'shipping', metadata: { message: 'fix: bug' } })
  })

  it('stores -1 for a commit HEAD does not show, so it never reads as committed', () => {
    vi.mocked(latestCommitSubject).mockReturnValue('an earlier commit')

    captureCommand({ ...commit, verifyCommit: true })

    expect(mockInsertEvent.mock.calls[0][0].exit_code).toBe(-1)
  })

  it('leaves a commit that landed unknown', () => {
    vi.mocked(latestCommitSubject).mockReturnValue('fix: bug')

    captureCommand({ ...commit, verifyCommit: true })

    expect(mockInsertEvent.mock.calls[0][0].exit_code).toBeNull()
  })

  it('checks a reported 0 as well, since it may cover a call whose commit was rejected', () => {
    vi.mocked(latestCommitSubject).mockReturnValue('an earlier commit')

    captureCommand({ ...commit, exitCode: 0, verifyCommit: true })

    expect(mockInsertEvent.mock.calls[0][0].exit_code).toBe(-1)
  })

  it('keeps a reported 0 for a commit that landed', () => {
    vi.mocked(latestCommitSubject).mockReturnValue('fix: bug')

    captureCommand({ ...commit, exitCode: 0, verifyCommit: true })

    expect(mockInsertEvent.mock.calls[0][0].exit_code).toBe(0)
  })

  it('never asks git for a source that did not turn it on', () => {
    captureCommand(commit)

    expect(latestCommitSubject).not.toHaveBeenCalled()
    expect(mockInsertEvent.mock.calls[0][0].exit_code).toBeNull()
  })

  it('never asks git about a command that is not a commit', () => {
    mockNormalize.mockReturnValue({ category: 'testing', metadata: {} })

    captureCommand({ ...commit, command: 'npm test', verifyCommit: true })

    expect(latestCommitSubject).not.toHaveBeenCalled()
  })
})

describe('captureCommand — excluded folders', () => {
  const excludedConfig = {
    ...BASE_CONFIG,
    capture: { ...BASE_CONFIG.capture, excludePaths: [hostPath('/work/client')] },
  }

  beforeEach(() => {
    mockReadConfig.mockReturnValue(excludedConfig)
  })

  it('stores nothing for a shell command run in an excluded folder', () => {
    captureCommand({ command: 'npm test', cwd: hostPath('/work/client/src'), exitCode: 0, durationMs: 50 })

    expect(mockInsertEvent).not.toHaveBeenCalled()
    expect(mockGetRepoContext).not.toHaveBeenCalled()
  })

  it('stores nothing for an editor save in an excluded folder', () => {
    captureCommand({
      cwd: hostPath('/work/client'),
      exitCode: null,
      durationMs: null,
      type: 'code_edit',
      file: hostPath('/work/client/a.ts'),
    })

    expect(mockInsertEvent).not.toHaveBeenCalled()
  })

  it('stores nothing for an agent edit to a file under an excluded folder, from another folder', () => {
    captureCommand({
      cwd: hostPath('/work'),
      exitCode: null,
      durationMs: null,
      type: 'code_edit',
      file: hostPath('/work/client/a.ts'),
      source: 'claude-code',
      agentSession: { source: 'claude-code', sessionId: 'abc' },
    })

    expect(mockInsertEvent).not.toHaveBeenCalled()
  })

  it('stores nothing for an agent command run in an excluded folder', () => {
    captureCommand({
      command: 'npm test',
      cwd: hostPath('/work/client'),
      exitCode: 0,
      durationMs: 50,
      source: 'claude-code',
      agentSession: { source: 'claude-code', sessionId: 'abc' },
    })

    expect(mockInsertEvent).not.toHaveBeenCalled()
  })

  it('stores nothing while paused, excluded or not', () => {
    mockFs.existsSync.mockReturnValue(true)

    captureCommand({ command: 'npm test', cwd: '/work/other', exitCode: 0, durationMs: 50 })

    expect(mockInsertEvent).not.toHaveBeenCalled()
    expect(mockReadConfig).not.toHaveBeenCalled()
  })

  it('stores nothing for a command that names an excluded folder', () => {
    captureCommand({
      command: `cd ${inCommand('/work/client')} && npm test`,
      cwd: hostPath('/work'),
      exitCode: 0,
      durationMs: 50,
    })

    expect(mockInsertEvent).not.toHaveBeenCalled()
  })

  it('stores nothing for a git command that worked in an excluded folder through -C', () => {
    mockNormalize.mockReturnValue({ category: 'versioning', metadata: {}, matchedStep: 'git -C /work/client status' })

    captureCommand({ command: 'git -C ../client status', cwd: '/work/other', exitCode: 0, durationMs: 50 })

    expect(mockInsertEvent).not.toHaveBeenCalled()
  })

  it('still stores the same events anywhere else', () => {
    captureCommand({ command: 'npm test', cwd: '/work/client-old', exitCode: 0, durationMs: 50 })
    captureCommand({
      cwd: '/work/other',
      exitCode: null,
      durationMs: null,
      type: 'code_edit',
      file: '/work/other/a.ts',
    })

    expect(mockInsertEvent).toHaveBeenCalledTimes(2)
  })
})

// WOR-201: an agent's hook reports the folder its session started in, so a `cd <repo> && …` has no project of its own
describe('captureCommand — an agent command run from a folder above its repo', () => {
  const CONVERSATION = { source: 'claude-code', sessionId: 'conversation-1' }
  const API = { identity: 'remote:github.com/acme/api', kind: 'remote' as const }
  const OUTSIDE = { repoName: null, branch: null, root: null, remote: null, project: null }
  const API_DIR = hostPath('/Users/dev/api')
  const WEB_DIR = hostPath('/Users/dev/web')
  const inApi = { repoName: 'api', branch: 'main', root: API_DIR, remote: null, project: API }

  /** Git knows `/Users/dev/api` and nothing else, as with a session started in `/Users/dev`. */
  function parentFolderWithOneRepo() {
    mockGetRepoContext.mockImplementation((directory: string) => (directory === API_DIR ? inApi : OUTSIDE))
  }
  const run = (command: string, options: Record<string, unknown> = {}) =>
    captureCommand({ command, cwd: '/Users/dev', exitCode: 0, durationMs: 10, agentSession: CONVERSATION, ...options })

  it("attributes the command to the repo it went into, and leaves the event's own links alone", () => {
    parentFolderWithOneRepo()

    run(`cd ${inCommand('/Users/dev/api')} && npm test`)

    const [event] = mockInsertEvent.mock.calls[0]
    expect(event.attributedProject).toEqual({
      identity: API.identity,
      kind: 'remote',
      name: 'api',
      root: API_DIR,
    })
    expect(event).toMatchObject({ repo_name: null, branch: null, cwd: '/Users/dev' })
    expect(event.dimensions.project).toBeNull()
  })

  it('reads the tickets its commit message names, as for any event', () => {
    parentFolderWithOneRepo()
    mockNormalize.mockReturnValue({ category: 'shipping', metadata: { message: 'WOR-9 tidy' } })

    run(`cd ${inCommand('/Users/dev/api')} && git commit -m "WOR-9 tidy"`)

    expect(mockInsertEvent.mock.calls[0][0].tickets).toEqual({ branch: [], commits: ['WOR-9'] })
  })

  it('asks git once for a folder the command goes into more than once', () => {
    parentFolderWithOneRepo()

    run(`cd ${inCommand('/Users/dev/api')} && make && cd ${inCommand('/Users/dev/api')} && make`)

    const asked = mockGetRepoContext.mock.calls.filter(([directory]) => directory === API_DIR)
    expect(asked).toHaveLength(1)
  })

  it('does not attribute a command that names two repos', () => {
    mockGetRepoContext.mockImplementation((directory: string) =>
      directory === API_DIR
        ? inApi
        : directory === WEB_DIR
          ? { ...inApi, project: { ...API, identity: 'remote:github.com/acme/web' } }
          : OUTSIDE
    )

    run(`cd ${inCommand('/Users/dev/api')} && make && cd ${inCommand('/Users/dev/web')} && make`)

    expect(mockInsertEvent.mock.calls[0][0].attributedProject).toBeUndefined()
  })

  it('does not attribute a command that does not change folder, or one in a folder that is no repo', () => {
    parentFolderWithOneRepo()

    run('npm test')
    run('cd /tmp && ls')

    expect(mockInsertEvent.mock.calls.map(([event]) => event.attributedProject)).toEqual([undefined, undefined])
  })

  it('never attributes an event that is not an agent’s', () => {
    parentFolderWithOneRepo()

    run(`cd ${inCommand('/Users/dev/api')} && npm test`, { agentSession: undefined })

    expect(mockInsertEvent.mock.calls[0][0].attributedProject).toBeUndefined()
  })

  it('leaves alone an event whose own folder is in a repo', () => {
    mockGetRepoContext.mockReturnValue(inApi)

    run(`cd ${inCommand('/Users/dev/api')} && npm test`, { cwd: '/Users/dev/api' })

    expect(mockInsertEvent.mock.calls[0][0].attributedProject).toBeUndefined()
  })

  it('drops the event when the folder it went into is excluded from capture', () => {
    parentFolderWithOneRepo()
    mockReadConfig.mockReturnValue({
      ...BASE_CONFIG,
      capture: { ...BASE_CONFIG.capture, excludePaths: [API_DIR] },
    })

    run(`cd ${inCommand('/Users/dev/api')} && npm test`)

    expect(mockInsertEvent).not.toHaveBeenCalled()
  })
})

// WOR-175: a file the editor or an agent created, deleted or renamed, told apart from an edit
describe('captureCommand — created, deleted and renamed files', () => {
  const inRepo = {
    repoName: 'api',
    branch: 'main',
    root: '/repo',
    remote: null,
    project: { identity: 'remote:h/api', kind: 'remote' },
  }
  const capture = (options: Record<string, unknown>) =>
    captureCommand({ cwd: '/repo', exitCode: null, durationMs: null, file: '/repo/src/a.ts', ...options })
  const stored = () => mockInsertEvent.mock.calls[0][0]

  beforeEach(() => {
    mockGetRepoContext.mockReturnValue(inRepo)
  })

  it('stores a created file as an edit whose link and metadata say it was created', () => {
    capture({ type: 'code_edit', action: 'create', source: 'vscode', linesAdded: 4, linesRemoved: 0 })

    expect(stored()).toMatchObject({ category: 'code_edit', file_path: '/repo/src/a.ts' })
    expect(JSON.parse(stored().metadata)).toEqual({ linesAdded: 4, linesRemoved: 0, action: 'create' })
    expect(stored().dimensions.files).toEqual([{ relativePath: 'src/a.ts', action: 'create' }])
  })

  it('never merges a create into an earlier edit of the same path', () => {
    capture({ type: 'code_edit', action: 'create', source: 'vscode' })

    expect(mockMergeRecentEdit).not.toHaveBeenCalled()
    expect(mockInsertEvent).toHaveBeenCalledOnce()
  })

  it('keeps an action nobody can tell as an edit: the link a save, no action in the metadata, still merged', () => {
    capture({ type: 'code_edit', action: 'explode', source: 'vscode', linesAdded: 1, linesRemoved: 1 })

    expect(mockMergeRecentEdit).toHaveBeenCalledOnce()
    expect(JSON.parse(stored().metadata)).toEqual({ linesAdded: 1, linesRemoved: 1 })
    expect(stored().dimensions.files).toEqual([{ relativePath: 'src/a.ts', action: 'save' }])
  })

  it('stores a delete as an event of its own category, linked as a delete, and never merged', () => {
    capture({ type: 'file_delete', source: 'vscode' })

    expect(mockMergeRecentEdit).not.toHaveBeenCalled()
    expect(stored()).toMatchObject({ category: 'file_delete', file_path: '/repo/src/a.ts', metadata: null })
    expect(stored().dimensions.files).toEqual([{ relativePath: 'src/a.ts', action: 'delete' }])
  })

  it('stores a rename under its new path, with the old one in its metadata, linked as a rename', () => {
    capture({ type: 'file_rename', file: '/repo/src/b.ts', from: '/repo/src/a.ts', source: 'vscode' })

    expect(stored()).toMatchObject({ category: 'file_rename', file_path: '/repo/src/b.ts' })
    expect(JSON.parse(stored().metadata)).toEqual({ from: '/repo/src/a.ts' })
    expect(stored().dimensions.files).toEqual([{ relativePath: 'src/b.ts', action: 'rename' }])
  })

  it('stores nothing for a delete or a rename that names no file', () => {
    capture({ type: 'file_delete', file: undefined })
    capture({ type: 'file_rename', file: undefined, from: '/repo/src/a.ts' })

    expect(mockInsertEvent).not.toHaveBeenCalled()
  })

  it('drops a rename whose old path, or whose new one, is in an excluded folder', () => {
    mockReadConfig.mockReturnValue({
      ...BASE_CONFIG,
      capture: { ...BASE_CONFIG.capture, excludePaths: [hostPath('/repo/secret')] },
    })

    capture({ type: 'file_rename', file: hostPath('/repo/src/b.ts'), from: hostPath('/repo/secret/a.ts') })
    capture({ type: 'file_rename', file: hostPath('/repo/secret/b.ts'), from: hostPath('/repo/src/a.ts') })
    capture({ type: 'file_delete', file: hostPath('/repo/secret/a.ts') })

    expect(mockInsertEvent).not.toHaveBeenCalled()
  })

  it('records an agent’s create with its conversation, as it does an agent’s edit', () => {
    capture({
      type: 'code_edit',
      action: 'create',
      source: 'claude-code',
      agentSession: { source: 'claude-code', sessionId: 's1' },
      overlaps: {},
    })

    expect(stored()).toMatchObject({ source: 'claude-code', agentSession: { sessionId: 's1' } })
    expect(stored().dimensions.files).toEqual([{ relativePath: 'src/a.ts', action: 'create' }])
  })
})

// WOR-175: the files a command deleted or renamed are linked to the command's own event, when its exit says it worked
const REPO = hostPath('/repo')

describe('captureCommand — files a command deleted or renamed', () => {
  const inRepo = {
    repoName: 'api',
    branch: 'main',
    root: REPO,
    remote: null,
    project: { identity: 'remote:h/api', kind: 'remote' },
  }
  const run = (command: string, options: Record<string, unknown> = {}) =>
    captureCommand({ command, cwd: REPO, exitCode: 0, durationMs: 10, ...options })
  const linked = () => mockInsertEvent.mock.calls[0][0].dimensions.files

  beforeEach(() => {
    mockGetRepoContext.mockReturnValue(inRepo)
    mockNormalize.mockReturnValue({ category: 'files', metadata: {} })
  })

  it('links a deleted file to the command, as a delete, and leaves the event as it was', () => {
    run('rm src/a.ts')

    expect(linked()).toEqual([{ relativePath: 'src/a.ts', action: 'delete' }])
    expect(mockInsertEvent).toHaveBeenCalledOnce()
    expect(mockInsertEvent.mock.calls[0][0]).toMatchObject({
      category: 'files',
      command: 'rm src/a.ts',
      file_path: null,
    })
  })

  it('links every file a command deleted, and a renamed file under its new name', () => {
    run('rm a.ts b.ts')
    run('git mv old.ts new.ts')

    expect(mockInsertEvent.mock.calls[0][0].dimensions.files).toEqual([
      { relativePath: 'a.ts', action: 'delete' },
      { relativePath: 'b.ts', action: 'delete' },
    ])
    expect(mockInsertEvent.mock.calls[1][0].dimensions.files).toEqual([{ relativePath: 'new.ts', action: 'rename' }])
  })

  it('links an agent’s command the same way, with its conversation', () => {
    run('rm a.ts', { source: 'claude-code', agentSession: { source: 'claude-code', sessionId: 's1' }, overlaps: {} })

    expect(linked()).toEqual([{ relativePath: 'a.ts', action: 'delete' }])
    expect(mockInsertEvent.mock.calls[0][0]).toMatchObject({ source: 'claude-code', agentSession: { sessionId: 's1' } })
  })

  it('links nothing when the command failed, or its exit is not known', () => {
    run('rm a.ts', { exitCode: 1 })
    run('rm a.ts', { exitCode: null })

    expect(mockInsertEvent.mock.calls.map(([event]) => event.dimensions.files)).toEqual([[], []])
  })

  it('links nothing for what a command cannot show', () => {
    run('rm -f a.ts')
    run('touch a.ts')
    run('cp a.ts b.ts')
    run('mv a.ts dir/')

    expect(mockInsertEvent.mock.calls.map(([event]) => event.dimensions.files)).toEqual([[], [], [], []])
  })

  it('links nothing for a file outside the repo of the command, or in a repo of its own inside it', () => {
    mockFs.existsSync.mockImplementation((target: string) => target === path.join(REPO, 'vendor', 'lib', '.git'))

    run('rm /elsewhere/a.ts')
    run('rm vendor/lib/a.ts')

    expect(mockInsertEvent.mock.calls.map(([event]) => event.dimensions.files)).toEqual([[], []])
  })

  it('links nothing for a command that ran outside any repo', () => {
    mockGetRepoContext.mockReturnValue({ repoName: null, branch: null, root: null, remote: null, project: null })

    run('rm a.ts')

    expect(mockInsertEvent.mock.calls[0][0].dimensions.files).toEqual([])
  })

  it('does not link a path in an excluded folder, though the command is still stored', () => {
    mockReadConfig.mockReturnValue({
      ...BASE_CONFIG,
      capture: { ...BASE_CONFIG.capture, excludePaths: [hostPath('/repo/secret')] },
    })

    run('rm a.ts secret/b.ts')

    // The command's own event is kept, as it was; only the file in the excluded folder is not linked
    expect(linked()).toEqual([{ relativePath: 'a.ts', action: 'delete' }])
  })
})

// WOR-175: a 0 for the whole line is only a delete's when every step worked
describe('captureCommand — what a compound command’s exit says of its files', () => {
  const inRepo = {
    repoName: 'api',
    branch: 'main',
    root: REPO,
    remote: null,
    project: { identity: 'remote:h/api', kind: 'remote' },
  }
  const linkedBy = (command: string) => {
    mockInsertEvent.mockClear()
    captureCommand({ command, cwd: REPO, exitCode: 0, durationMs: 10 })
    return mockInsertEvent.mock.calls[0][0].dimensions.files
  }

  beforeEach(() => {
    mockGetRepoContext.mockReturnValue(inRepo)
    mockNormalize.mockReturnValue({ category: 'files', metadata: {} })
  })

  it('links every file of a chain joined by &&, which exits 0 only when all of it worked', () => {
    expect(linkedBy('rm a.ts && git mv b.ts c.ts')).toEqual([
      { relativePath: 'a.ts', action: 'delete' },
      { relativePath: 'c.ts', action: 'rename' },
    ])
  })

  it.each([
    'rm missing.ts || echo failed',
    'rm a.ts; echo done',
    '[ -e a.ts ] || rm a.ts',
    'if [ -f a.ts ]; then rm a.ts; fi',
    'rm a.ts | tail',
    'rm a.ts &',
  ])('links nothing for %s: the 0 may be another command’s, or the rm may never have run', (command) => {
    expect(linkedBy(command)).toEqual([])
  })

  it('links at most 50 files of one command, so a huge rm does not slow capture', () => {
    const files = Array.from({ length: 80 }, (_unused, index) => `f${index}.ts`)

    expect(linkedBy(`rm ${files.join(' ')}`)).toHaveLength(50)
  })
})

describe('captureCommand — the stack of the project (WOR-172)', () => {
  const API = { identity: 'remote:github.com/acme/api', kind: 'remote' as const }
  const WEB = { identity: 'remote:github.com/acme/web', kind: 'remote' as const }
  const inApi = { repoName: 'api', branch: 'main', root: '/Users/dev/api', remote: null, project: API }
  const GO_PROJECT = { names: ['go.mod'], has: () => false, read: () => '' }
  const GO_STACK = { languages: ['Go'], frameworks: [], tools: [] }

  beforeEach(() => {
    mockGetRepoContext.mockReturnValue(inApi)
    mockReadStoredStack.mockImplementation((identity: string) => ({
      projectId: identity === API.identity ? 7 : 8,
      stack: null,
      checkedAt: null,
    }))
    mockReadProjectFiles.mockReturnValue(GO_PROJECT)
  })

  it('reads the stack of the project of a shell event once the event is stored', () => {
    captureCommand({ command: 'npm test', cwd: '/Users/dev/api', exitCode: 0, durationMs: 10 })

    expect(mockReadProjectFiles).toHaveBeenCalledWith('/Users/dev/api')
    expect(mockSaveStoredStack).toHaveBeenCalledWith(7, GO_STACK, expect.any(String))
    expect(mockInsertEvent.mock.invocationCallOrder[0]).toBeLessThan(mockSaveStoredStack.mock.invocationCallOrder[0])
  })

  it('reads the stack of the project of an editor or agent edit too', () => {
    captureCommand({
      cwd: '/Users/dev/api',
      exitCode: null,
      durationMs: null,
      type: 'code_edit',
      file: '/Users/dev/api/src/a.ts',
      source: 'vscode',
    })

    expect(mockSaveStoredStack).toHaveBeenCalledWith(7, GO_STACK, expect.any(String))
  })

  it('reads the stack of the project an agent command is attributed to, as well as its own', () => {
    const OUTSIDE = { repoName: null, branch: null, root: null, remote: null, project: null }
    mockGetRepoContext.mockImplementation((directory: string) =>
      directory === hostPath('/Users/dev/web') ? { ...inApi, root: hostPath('/Users/dev/web'), project: WEB } : OUTSIDE
    )

    captureCommand({
      command: `cd ${inCommand('/Users/dev/web')} && npm test`,
      cwd: '/Users/dev',
      exitCode: 0,
      durationMs: 10,
      agentSession: { source: 'claude-code', sessionId: 'conversation-1' },
    })

    expect(mockReadProjectFiles).toHaveBeenCalledWith(hostPath('/Users/dev/web'))
    expect(mockSaveStoredStack).toHaveBeenCalledWith(8, GO_STACK, expect.any(String))
  })

  it('reads nothing when an edit merged into a recent one stored nothing new', () => {
    mockMergeRecentEdit.mockReturnValueOnce(true)

    captureCommand({
      cwd: '/Users/dev/api',
      exitCode: null,
      durationMs: null,
      type: 'code_edit',
      file: '/Users/dev/api/src/a.ts',
    })

    expect(mockInsertEvent).not.toHaveBeenCalled()
    expect(mockReadStoredStack).not.toHaveBeenCalled()
  })

  it('reads nothing for an event outside any project', () => {
    mockGetRepoContext.mockReturnValue({ repoName: null, branch: null, root: null, remote: null, project: null })

    captureCommand({ command: 'ls', cwd: '/tmp', exitCode: 0, durationMs: 10 })

    expect(mockReadStoredStack).not.toHaveBeenCalled()
    expect(mockReadProjectFiles).not.toHaveBeenCalled()
  })

  it('reads nothing for an event capture drops', () => {
    mockShouldFilter.mockReturnValue(true)

    captureCommand({ command: 'ls', cwd: '/Users/dev/api', exitCode: 0, durationMs: 10 })

    expect(mockReadStoredStack).not.toHaveBeenCalled()
  })

  it('never lets a failing stack read fail the capture', () => {
    mockReadStoredStack.mockImplementation(() => {
      throw new Error('database is locked')
    })

    expect(() =>
      captureCommand({ command: 'npm test', cwd: '/Users/dev/api', exitCode: 0, durationMs: 10 })
    ).not.toThrow()
    expect(mockInsertEvent).toHaveBeenCalledTimes(1)
  })
})

describe('captureCommand — the shell dialect', () => {
  it('reads the command in the dialect it was given and stores it, so a reader finds it again', () => {
    captureCommand({ command: 'Get-Content x', cwd: '/repo', exitCode: 0, durationMs: 5, dialect: 'pwsh' })

    expect(mockShouldFilter).toHaveBeenCalledWith('Get-Content x', [], 'pwsh')
    expect(mockNormalize).toHaveBeenCalledWith('Get-Content x', expect.objectContaining({ dialect: 'pwsh' }))
    expect(JSON.parse(mockInsertEvent.mock.calls[0][0].metadata)).toMatchObject({ dialect: 'pwsh' })
  })

  it('stores no dialect for a POSIX command, as before', () => {
    mockNormalize.mockReturnValue({ category: 'shipping', metadata: { tool: 'git' } })

    captureCommand({ command: 'git push', cwd: '/repo', exitCode: 0, durationMs: 5 })

    expect(mockNormalize).toHaveBeenCalledWith('git push', expect.objectContaining({ dialect: 'posix' }))
    expect(JSON.parse(mockInsertEvent.mock.calls[0][0].metadata)).not.toHaveProperty('dialect')
  })
})

describe('captureCommand — a command imported later', () => {
  const ENDED_AT = new Date('2026-12-05T09:14:09.870Z')

  it('is stored with the time it ended, and judged a duplicate from that time', () => {
    captureCommand({ command: 'npm test', cwd: '/repo', exitCode: 1, durationMs: 7757, capturedAt: ENDED_AT })

    expect(mockInsertEvent).toHaveBeenCalledWith(expect.objectContaining({ captured_at: '2026-12-05T09:14:09.870Z' }))
    expect(mockIsDuplicate).toHaveBeenCalledWith('npm test', '/repo', undefined, undefined, ENDED_AT.getTime())
  })

  it('takes the branch of the record, for the event, its dimensions and its ticket keys', () => {
    captureCommand({ command: 'npm test', cwd: '/repo', exitCode: 0, durationMs: 5, branch: 'feat/WOR-9-x' })

    expect(mockInsertEvent).toHaveBeenCalledWith(
      expect.objectContaining({ branch: 'feat/WOR-9-x', tickets: expect.anything() })
    )
  })

  it('stores no branch for a detached HEAD the record names, and asks git when the record says nothing', () => {
    captureCommand({ command: 'npm test', cwd: '/repo', exitCode: 0, durationMs: 5, branch: null })
    expect(mockInsertEvent).toHaveBeenLastCalledWith(expect.objectContaining({ branch: null }))

    captureCommand({ command: 'npm run lint', cwd: '/repo', exitCode: 0, durationMs: 5 })
    expect(mockInsertEvent).toHaveBeenLastCalledWith(expect.objectContaining({ branch: 'main' }))
  })

  it('asks the lookup it is given for the repo, so an import can ask each folder once', () => {
    const repoContext = vi.fn(() => ({ repoName: 'other', branch: 'dev', root: '/other', remote: null }))

    captureCommand({ command: 'npm test', cwd: '/repo', exitCode: 0, durationMs: 5, repoContext })

    expect(repoContext).toHaveBeenCalledWith('/repo')
    expect(mockGetRepoContext).not.toHaveBeenCalled()
    expect(mockInsertEvent).toHaveBeenCalledWith(expect.objectContaining({ repo_name: 'other', branch: 'dev' }))
  })

  it.each([
    ['paused', () => mockFs.existsSync.mockReturnValue(true)],
    ['filtered', () => mockShouldFilter.mockReturnValue(true)],
    ['duplicate', () => mockIsDuplicate.mockReturnValue(true)],
  ])('says it was %s', (outcome, setUp) => {
    setUp()
    expect(captureCommand({ command: 'npm test', cwd: '/repo', exitCode: 0, durationMs: 5 })).toBe(outcome)
    expect(mockInsertEvent).not.toHaveBeenCalled()
  })

  it('says it stored a command it stored', () => {
    expect(captureCommand({ command: 'npm test', cwd: '/repo', exitCode: 0, durationMs: 5 })).toBe('stored')
  })
})
