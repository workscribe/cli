import { describe, it, expect, vi } from 'vitest'
import { movesDirectory } from '../../../src/normalize/project-scripts/resolve'
import { normalizeCommand } from '../../../src/normalize/patterns'
import type { ScriptResolver } from '../../../src/normalize/project-scripts/resolve'

// The rules and the project's scripts, with no config or AI-tool registry from the machine running the tests
vi.mock('../../../src/config/registry', () => ({ loadAIToolRegistry: vi.fn(() => []) }))
vi.mock('../../../src/config', () => ({ readConfig: vi.fn(() => ({ capture: { aiTools: true } })) }))

/** A project whose package.json has these scripts. */
function project(scripts: Record<string, string>): ScriptResolver {
  return { readScript: (name) => (Object.hasOwn(scripts, name) ? scripts[name] : null) }
}

const SCRIPTS = {
  lint: 'eslint .',
  typecheck: 'tsc --noEmit',
  'test:e2e': 'playwright test',
  deploy: 'vercel --prod',
  migrate: 'psql -f schema.sql',
  release: 'release-it',
  push: 'git push origin main',
  status: 'git status',
  inspect: 'cat package.json',
  format: 'prettier --write .',
  check: 'npm run lint && npm run typecheck',
  all: 'npm run check',
  loop: 'npm run loop',
  ping: 'npm run pong',
  pong: 'npm run ping',
  one: 'npm run two',
  two: 'npm run three',
  three: 'npm run four',
  four: 'npm run lint',
  tail: 'eslint . | tail -5',
  chain: 'cd web && npm run lint',
  unknown: 'frobnicate --all',
  unit: 'mocha',
  e2e: 'playwright test --project=chromium',
  cy: 'cypress run',
  mixed: 'frobnicate --all && eslint .',
  bundle: 'vite build',
}

function resolved(command: string, scripts: Record<string, string> = SCRIPTS) {
  return normalizeCommand(command, { resolver: project(scripts) })
}

describe('normalizeCommand with the scripts of the project', () => {
  describe('a generic step is filed by what its script runs', () => {
    it.each([
      ['npm run lint', 'linting'],
      ['npm run typecheck', 'building'],
      ['npm run test:e2e', 'testing'],
      ['npm run deploy', 'releasing'],
      ['npm run migrate', 'database'],
      ['npm run format', 'linting'],
      ['yarn lint', 'linting'],
      ['yarn run typecheck', 'building'],
      ['yarn test:e2e', 'testing'],
      ['pnpm lint', 'linting'],
      ['pnpm run deploy', 'releasing'],
      ['bun run lint', 'linting'],
      ['bun run typecheck', 'building'],
    ])('files %s as %s', (command, category) => {
      expect(resolved(command).category).toBe(category)
    })

    it('keeps the manager, the script and the file it came from, and nothing of the body', () => {
      expect(resolved('npm run lint').metadata).toEqual({ tool: 'npm', script: 'lint', resolvedFrom: 'package.json' })
      expect(resolved('yarn lint').metadata).toEqual({ tool: 'yarn', script: 'lint', resolvedFrom: 'package.json' })
      expect(resolved('pnpm run typecheck').metadata).toEqual({
        tool: 'pnpm',
        script: 'typecheck',
        resolvedFrom: 'package.json',
      })
      expect(resolved('bun run lint').metadata).toEqual({ tool: 'bun', script: 'lint', resolvedFrom: 'package.json' })
    })

    it('names the step the command ran', () => {
      expect(resolved('npm run lint').matchedStep).toBe('npm run lint')
    })

    it('reads the command with arguments, a pipe and a redirection', () => {
      expect(resolved('npm run lint -- --fix').category).toBe('linting')
      expect(resolved('npm run lint 2>&1 | tail -20').category).toBe('linting')
      expect(resolved('CI=1 npm run typecheck').category).toBe('building')
    })
  })

  describe('a step the rules already know is never refined', () => {
    it.each([
      ['npm test', 'testing'],
      ['npm run test', 'testing'],
      ['yarn test', 'testing'],
      ['pnpm test', 'testing'],
      ['npm run build', 'building'],
      ['yarn build', 'building'],
      ['npm run dev', 'running'],
      ['npm run start', 'running'],
      ['yarn dev', 'running'],
      ['pnpm start', 'running'],
    ])('keeps %s as %s even when the project has a script of that name', (command, category) => {
      const scripts = { test: 'eslint .', build: 'eslint .', dev: 'eslint .', start: 'eslint .' }

      expect(resolved(command, scripts).category).toBe(category)
    })
  })

  describe('a tool in a script is read as npm runs it, with node_modules/.bin on the path', () => {
    it.each([
      ['npm run unit', 'testing'],
      ['npm run e2e', 'testing'],
      ['npm run cy', 'testing'],
      ['npm run mixed', 'linting'],
    ])('files %s as %s', (command, category) => {
      expect(resolved(command).category).toBe(category)
    })

    it('does not take a tool nothing knows for the generic npx run, which a script may not become', () => {
      expect(resolved('npm run bundle').category).toBe('running')
    })

    it('reads a command typed in a terminal as the rules say, not as npx would run it', () => {
      expect(normalizeCommand('mocha').category).toBe('other')
      expect(normalizeCommand('playwright test').category).toBe('testing')
    })
  })

  describe('a body that says too little leaves the step as it was', () => {
    it.each([
      ['npm run release', 'running'],
      ['npm run push', 'running'],
      ['npm run status', 'running'],
      ['npm run inspect', 'running'],
      ['npm run unknown', 'running'],
      ['npm run missing', 'running'],
      ['yarn release', 'other'],
      ['yarn push', 'other'],
      ['yarn missing', 'other'],
      ['pnpm unknown', 'other'],
    ])('leaves %s as %s', (command, category) => {
      expect(resolved(command).category).toBe(category)
    })

    it('leaves the metadata of the step as the rules gave it', () => {
      expect(resolved('npm run release').metadata).toEqual({ tool: 'npm', script: 'release' })
      expect(resolved('yarn release').metadata).toEqual({})
    })
  })

  describe('a script that runs other scripts', () => {
    it('files `check`, which runs lint and typecheck, by its most telling step', () => {
      expect(resolved('npm run check').category).toBe('building')
    })

    it('follows a chain of three scripts', () => {
      expect(resolved('npm run all').category).toBe('building')
    })

    it('stops after three levels: a fourth script is left as it was', () => {
      expect(resolved('npm run one').category).toBe('running')
    })

    it('stops at a script that calls itself', () => {
      expect(resolved('npm run loop').category).toBe('running')
    })

    it('stops at two scripts that call each other', () => {
      expect(resolved('npm run ping').category).toBe('running')
    })

    it('reads a body that pipes into another command', () => {
      expect(resolved('npm run tail').category).toBe('linting')
    })

    it('does not follow a script that a body calls after changing folder', () => {
      expect(resolved('npm run chain').category).toBe('running')
    })
  })

  describe('a compound command', () => {
    it('is filed by its most telling step once each step is refined', () => {
      expect(resolved('npm run lint && npm run typecheck').category).toBe('building')
    })

    it('refines each step, so a step that is not generic still takes part', () => {
      expect(resolved('yarn lint && npm test').category).toBe('testing')
    })

    it('leaves two steps that can not be resolved as they were', () => {
      expect(resolved('yarn unknown && yarn missing').category).toBe('other')
    })

    it('tells the step that was refined, as written', () => {
      expect(resolved('npm run lint && yarn typecheck').matchedStep).toBe('yarn typecheck')
    })
  })

  describe('a command that may have run elsewhere', () => {
    it.each([
      ['cd web && npm run lint'],
      ['cd web; yarn lint'],
      ['pushd web && pnpm lint'],
      ['popd && npm run lint'],
      ['(cd web && npm run lint)'],
      ['npm run lint --prefix web'],
      ['pnpm -F web lint'],
      ['yarn --cwd web lint'],
    ])('is not resolved: %s', (command) => {
      const result = resolved(command)

      expect(result.metadata).not.toHaveProperty('resolvedFrom')
      expect(['running', 'other']).toContain(result.category)
    })
  })

  describe('with no scripts to read', () => {
    it('leaves every command as the rules alone say', () => {
      const nothing: ScriptResolver = { readScript: () => null }

      expect(normalizeCommand('npm run lint', { resolver: nothing })).toEqual(normalizeCommand('npm run lint'))
      expect(normalizeCommand('yarn lint', { resolver: nothing })).toEqual(normalizeCommand('yarn lint'))
    })

    it('reads nothing for a command that is not a script', () => {
      const readScript = vi.fn(() => null)

      normalizeCommand('git status && npx tsc && make test', { resolver: { readScript } })

      expect(readScript).not.toHaveBeenCalled()
    })

    it('is what the rules say when no resolver is given', () => {
      expect(normalizeCommand('npm run lint').category).toBe('running')
      expect(normalizeCommand('yarn lint').category).toBe('other')
    })
  })

  it('never returns the internal marker of a generic result, with or without scripts', () => {
    const results = [
      normalizeCommand('npm run lint'),
      normalizeCommand('bun run lint'),
      normalizeCommand('yarn lint'),
      resolved('npm run lint'),
      resolved('npm run release'),
    ]

    expect(results.map((result) => 'generic' in result)).toEqual([false, false, false, false, false])
  })
})

describe('movesDirectory', () => {
  it.each([
    ['cd web && npm run lint'],
    ['cd web'],
    ['npm run build; cd ..; npm test'],
    ['pushd x'],
    ['popd'],
    ['(npm run lint)'],
    ['  (cd x)'],
    ['echo hi | (cd web; npm run lint)'],
    ['builtin cd web && npm run lint'],
    ['command cd web && npm run lint'],
    ['env -C web npm run lint'],
    ['{ cd web; npm run lint; }'],
  ])('is true for %s', (command) => {
    expect(movesDirectory(command)).toBe(true)
  })

  it.each([
    ['npm run lint'],
    ['npm run lint | tail'],
    ['env CI=1 npm run lint'],
    ['npm run lint -- --fix'],
    ['yarn lint && yarn typecheck'],
  ])('is false for %s', (command) => {
    expect(movesDirectory(command)).toBe(false)
  })
})
