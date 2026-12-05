import { describe, it, expect, vi } from 'vitest'
import fs from 'fs'
import path from 'path'
import { normalizeCommand } from '../../../src/normalize/patterns'
import { packageScript } from '../../../src/normalize/project-scripts/package-scripts'

// The rules and the project's scripts, with no config or AI-tool registry from the machine running the tests
vi.mock('../../../src/config/registry', () => ({ loadAIToolRegistry: vi.fn(() => []) }))
vi.mock('../../../src/config', () => ({ readConfig: vi.fn(() => ({ capture: { aiTools: true } })) }))

// The measurement on other stacks (WOR-202): realistic `package.json` scripts of the Node stacks people run, and what
// `npm run <script>` is filed as without and with the project's files. Where a command stays `running`, no rule knows
// the tool its script runs (`next lint`, `turbo run lint`, `release-it`, `vsce`): those are the candidates for a rule, not
// something resolution can fix.

const FIXTURES = path.join(__dirname, '../../fixtures/project-scripts')

/** The category each `npm run <script>` is filed as once its script is read; the second is what it is filed as without. */
const EXPECTED: Record<string, Record<string, [category: string, withoutFiles: string]>> = {
  'next-app': {
    dev: ['running', 'running'],
    build: ['building', 'building'],
    start: ['running', 'running'],
    lint: ['running', 'running'], // `next lint`: no rule
    typecheck: ['building', 'running'],
    test: ['testing', 'testing'],
    'test:e2e': ['testing', 'testing'],
    format: ['linting', 'running'],
    'db:migrate': ['running', 'running'], // `prisma migrate deploy`: no rule
    postinstall: ['running', 'running'],
  },
  'vite-library': {
    dev: ['running', 'running'],
    build: ['building', 'building'],
    preview: ['running', 'running'],
    test: ['testing', 'testing'],
    lint: ['linting', 'running'],
    typecheck: ['building', 'running'],
    release: ['building', 'running'], // `npm run build && npm publish`: the build is the more telling step
    prepublishOnly: ['building', 'running'],
  },
  'express-api': {
    dev: ['running', 'running'],
    start: ['running', 'running'],
    build: ['building', 'building'],
    test: ['testing', 'testing'],
    lint: ['linting', 'running'],
    migrate: ['running', 'running'], // `knex migrate:latest`: no rule
    'docker:build': ['building', 'running'],
    check: ['testing', 'running'],
  },
  'nest-api': {
    build: ['building', 'building'],
    format: ['linting', 'running'],
    start: ['running', 'running'],
    'start:dev': ['running', 'running'],
    lint: ['linting', 'running'],
    test: ['testing', 'testing'],
    'test:e2e': ['testing', 'testing'],
    typecheck: ['building', 'running'],
  },
  'cra-app': {
    start: ['running', 'running'],
    build: ['building', 'building'],
    test: ['testing', 'testing'],
    lint: ['linting', 'running'],
    typecheck: ['building', 'running'],
    e2e: ['testing', 'running'],
  },
  'turbo-monorepo': {
    build: ['building', 'building'],
    dev: ['running', 'running'],
    lint: ['running', 'running'], // `turbo run lint`: no rule
    test: ['testing', 'testing'],
    format: ['linting', 'running'],
    typecheck: ['running', 'running'], // `turbo run typecheck`: no rule
    release: ['running', 'running'],
  },
  'astro-docs': {
    dev: ['running', 'running'],
    build: ['building', 'building'],
    preview: ['running', 'running'],
    check: ['running', 'running'], // `astro check`: no rule
    lint: ['linting', 'running'],
    test: ['testing', 'testing'],
  },
  'cli-tsup': {
    build: ['building', 'building'],
    dev: ['running', 'running'],
    test: ['testing', 'testing'],
    lint: ['linting', 'running'],
    typecheck: ['building', 'running'],
    release: ['running', 'running'], // `release-it`: no rule
    prepare: ['running', 'running'],
    verify: ['testing', 'running'],
  },
  'vscode-extension': {
    'vscode:prepublish': ['building', 'running'],
    compile: ['building', 'running'],
    watch: ['building', 'running'],
    lint: ['linting', 'running'],
    pretest: ['building', 'running'],
    test: ['testing', 'testing'],
    package: ['running', 'running'], // `vsce package`: no rule
    publish: ['running', 'running'],
  },
}

function scriptsOf(stack: string): { text: string; names: string[] } {
  const text = fs.readFileSync(path.join(FIXTURES, stack, 'package.json'), 'utf-8')
  return { text, names: Object.keys((JSON.parse(text) as { scripts: object }).scripts) }
}

function filedAs(stack: string, script: string, withFiles: boolean): string {
  const { text } = scriptsOf(stack)
  const resolver = { readScript: (name: string) => packageScript(text, name) }
  return normalizeCommand(`npm run ${script}`, withFiles ? { resolver } : {}).category
}

describe('the corpus of Node stacks (WOR-202)', () => {
  it('has a fixture for every stack that is expected, and an expectation for every script of each', () => {
    const stacks = fs.readdirSync(FIXTURES).sort()

    expect(stacks).toEqual(Object.keys(EXPECTED).sort())
    for (const stack of stacks) expect(scriptsOf(stack).names.sort()).toEqual(Object.keys(EXPECTED[stack]).sort())
  })

  describe.each(Object.entries(EXPECTED))('%s', (stack, scripts) => {
    it.each(Object.entries(scripts))(
      'files npm run %s as expected, with and without the files',
      (script, [withFiles, without]) => {
        expect([filedAs(stack, script, true), filedAs(stack, script, false)]).toEqual([withFiles, without])
      }
    )
  })

  describe('what resolving does across the corpus', () => {
    const all = Object.entries(EXPECTED).flatMap(([stack, scripts]) =>
      Object.entries(scripts).map(([script, [withFiles, without]]) => ({ stack, script, withFiles, without }))
    )

    it('never changes a command the rules already know: what was not generic keeps its category', () => {
      const changed = all.filter((entry) => entry.without !== entry.withFiles)

      expect(changed.every((entry) => entry.without === 'running')).toBe(true)
    })

    it('refines 25 of the 69 scripts: over a third of the corpus, and over half of what was generic', () => {
      const generic = all.filter((entry) => entry.without === 'running' && !['dev', 'start'].includes(entry.script))
      const refined = all.filter((entry) => entry.without !== entry.withFiles)

      expect(all).toHaveLength(69)
      expect(refined).toHaveLength(25)
      expect(generic).toHaveLength(40)
      expect(refined.length / generic.length).toBeGreaterThan(0.6)
    })

    it('ends in a specific category for every refinement, from the list a script may refine into', () => {
      const allowed = new Set([
        'testing',
        'building',
        'linting',
        'releasing',
        'dependencies',
        'infrastructure',
        'database',
      ])

      expect(
        all.filter((entry) => entry.without !== entry.withFiles).every((entry) => allowed.has(entry.withFiles))
      ).toBe(true)
    })
  })
})
