import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'

// The real normalizer and the real disk, with the database, the config and git stood in for: what capture stores for a
// command that runs one of the project's scripts (WOR-202)

vi.mock('../../src/db', () => ({
  insertEvent: vi.fn(),
  getLastEvent: vi.fn(),
  mergeRecentEdit: vi.fn(),
  getLastEventForCwd: vi.fn(),
  readStoredProjectStack: vi.fn(() => null),
  saveStoredProjectStack: vi.fn(),
  touchStoredProjectStack: vi.fn(),
}))
vi.mock('../../src/config', () => ({ readConfig: vi.fn() }))
vi.mock('../../src/config/registry', () => ({ loadAIToolRegistry: vi.fn(() => []) }))
vi.mock('../../src/capture/git', () => ({ getRepoContext: vi.fn() }))
vi.mock('../../src/utils/paths', () => ({ PAUSE_FLAG_PATH: '/nonexistent/workscribe-paused' }))

import { insertEvent } from '../../src/db'
import { readConfig } from '../../src/config'
import { getRepoContext } from '../../src/capture/git'
import { captureCommand } from '../../src/capture'

const mockInsertEvent = insertEvent as ReturnType<typeof vi.fn>
const mockReadConfig = readConfig as ReturnType<typeof vi.fn>
const mockGetRepoContext = getRepoContext as ReturnType<typeof vi.fn>

const SCRIPTS = {
  lint: 'eslint .',
  typecheck: 'tsc --noEmit',
  'test:e2e': 'playwright test',
  e2e: 'cypress run --browser chrome',
  release: 'release-it',
}

let base: string
let project: string

function config(excludePaths: string[] = []) {
  return {
    capture: { ignore: [], aiTools: true, includeAiderPrompt: true, excludePaths },
    redact: { extra: [] },
    git: { qualifyRepoName: false },
    projects: {},
    tickets: { pattern: '[A-Z][A-Z0-9]+-\\d+' },
  }
}

beforeEach(() => {
  base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'resolve-scripts-')))
  project = path.join(base, 'project')
  fs.mkdirSync(path.join(project, '.git'), { recursive: true })
  fs.writeFileSync(path.join(project, 'package.json'), JSON.stringify({ name: 'app', scripts: SCRIPTS }))
  mockReadConfig.mockReturnValue(config())
  mockGetRepoContext.mockReturnValue({ repoName: 'app', branch: 'main', root: project, remote: null, project: null })
})

afterEach(() => {
  vi.restoreAllMocks()
  fs.rmSync(base, { recursive: true, force: true })
})

function capture(command: string, cwd = project) {
  captureCommand({ command, cwd, exitCode: 0, durationMs: 10 })
}

function stored() {
  const [event] = mockInsertEvent.mock.calls[0]
  return { category: event.category as string, metadata: JSON.parse(event.metadata ?? '{}') as Record<string, unknown> }
}

describe('captureCommand — a command that runs a script of the project (WOR-202)', () => {
  it.each([
    ['npm run lint', 'linting', 'npm', 'lint'],
    ['npm run typecheck', 'building', 'npm', 'typecheck'],
    ['yarn lint', 'linting', 'yarn', 'lint'],
    ['pnpm run test:e2e', 'testing', 'pnpm', 'test:e2e'],
    ['npm run e2e', 'testing', 'npm', 'e2e'],
    ['bun run typecheck', 'building', 'bun', 'typecheck'],
  ])('stores %s as %s, with the manager, the script and the file it came from', (command, category, tool, script) => {
    capture(command)

    expect(stored()).toEqual({ category, metadata: { tool, script, resolvedFrom: 'package.json' } })
  })

  it('reads the project from a folder inside it', () => {
    fs.mkdirSync(path.join(project, 'src', 'deep'), { recursive: true })

    capture('npm run lint', path.join(project, 'src', 'deep'))

    expect(stored().category).toBe('linting')
  })

  it('stores nothing of the script’s text', () => {
    capture('npm run lint')

    expect(JSON.stringify(mockInsertEvent.mock.calls[0][0])).not.toContain('eslint')
  })

  describe('a command it leaves as the rules say', () => {
    it('is a script whose body says too little: release-it is still running', () => {
      capture('npm run release')

      expect(stored()).toEqual({ category: 'running', metadata: { tool: 'npm', script: 'release' } })
    })

    it('is a yarn script the project does not have: other, with its hint and tool', () => {
      capture('yarn missing')

      const { category, metadata } = stored()
      expect(category).toBe('other')
      expect(metadata).toMatchObject({ tool: 'yarn', hint: 'yarn missing' })
    })

    it('is a command the rules already know: npm test is testing whatever the project says', () => {
      fs.writeFileSync(path.join(project, 'package.json'), JSON.stringify({ scripts: { test: 'eslint .' } }))

      capture('npm test')

      expect(stored().category).toBe('testing')
      expect(stored().metadata).not.toHaveProperty('resolvedFrom')
    })

    it('runs where there is no package.json in reach', () => {
      fs.rmSync(path.join(project, 'package.json'))

      capture('npm run lint')

      expect(stored().category).toBe('running')
    })

    it.each([
      ['cd web && yarn lint'],
      ['(cd web && npm run lint)'],
      ['npm run lint --prefix web'],
      ['pnpm -F web lint'],
    ])('may have run in another folder: %s', (command) => {
      capture(command)

      expect(stored().metadata).not.toHaveProperty('resolvedFrom')
    })
  })

  describe('what is read', () => {
    it('is nothing for a command that does not run a script', () => {
      const readFile = vi.spyOn(fs, 'readFileSync')

      capture('git status')
      capture('npx tsc --noEmit')

      expect(readFile).not.toHaveBeenCalled()
    })

    it('is nothing in a folder capture.excludePaths excludes: the command is not stored either', () => {
      mockReadConfig.mockReturnValue(config([project]))
      const readFile = vi.spyOn(fs, 'readFileSync')

      capture('npm run lint')

      expect(mockInsertEvent).not.toHaveBeenCalled()
      expect(readFile).not.toHaveBeenCalledWith(path.join(project, 'package.json'), expect.anything())
    })

    it('is only the nearest package.json, which a symlink makes unreadable', () => {
      fs.rmSync(path.join(project, 'package.json'))
      fs.writeFileSync(path.join(base, 'elsewhere.json'), JSON.stringify({ scripts: SCRIPTS }))
      fs.symlinkSync(path.join(base, 'elsewhere.json'), path.join(project, 'package.json'))

      capture('npm run lint')

      expect(stored().category).toBe('running')
    })
  })

  it('never fails the capture when the file can not be read', () => {
    fs.rmSync(path.join(project, 'package.json'))
    fs.mkdirSync(path.join(project, 'package.json'))

    expect(() => capture('npm run lint')).not.toThrow()
    expect(mockInsertEvent).toHaveBeenCalledTimes(1)
    expect(stored().category).toBe('running')
  })
})
