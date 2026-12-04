import { describe, it, expect } from 'vitest'
import { kindOfWork, ROLE_OF_NAME } from '../../src/stack/kind-of-work'
import { emptyStack } from '../../src/stack/types'
import type { ProjectStack } from '../../src/stack/types'
import { FRAMEWORK_RULES, LANGUAGE_RULES, TOOL_RULES } from '../../src/stack/vocabulary'

function stackOf({ languages = [], frameworks = [], tools = [] }: Partial<ProjectStack>): ProjectStack {
  return { languages, frameworks, tools }
}

describe('kindOfWork', () => {
  describe('the role of each framework, library and tool', () => {
    it.each([
      ['React Native', 'Mobile'],
      ['Expo', 'Mobile'],
      ['Electron', 'Desktop'],
      ['Godot', 'Game development'],
      ['Unity', 'Game development'],
      ['Unreal Engine', 'Game development'],
      ['Next.js', 'Full-stack'],
      ['Nuxt', 'Full-stack'],
      ['SvelteKit', 'Full-stack'],
      ['React', 'Frontend'],
      ['Vue', 'Frontend'],
      ['Svelte', 'Frontend'],
      ['Angular', 'Frontend'],
      ['Astro', 'Frontend'],
      ['Express', 'Backend'],
      ['Fastify', 'Backend'],
      ['NestJS', 'Backend'],
      ['Hono', 'Backend'],
      ['Koa', 'Backend'],
      ['Django', 'Backend'],
      ['Flask', 'Backend'],
      ['FastAPI', 'Backend'],
      ['Rails', 'Backend'],
      ['Laravel', 'Backend'],
      ['Spring Boot', 'Backend'],
      ['Airflow', 'Data engineering'],
      ['PySpark', 'Data engineering'],
      ['pandas', 'Data science'],
      ['scikit-learn', 'Data science'],
      ['PyTorch', 'Data science'],
      ['TensorFlow', 'Data science'],
      ['Jupyter', 'Data science'],
      ['Commander', 'CLI'],
      ['Yargs', 'CLI'],
      ['oclif', 'CLI'],
      ['Click', 'CLI'],
      ['Typer', 'CLI'],
    ])('reads the framework %s as %s', (framework, kind) => {
      expect(kindOfWork(stackOf({ frameworks: [framework] }))).toBe(kind)
    })

    it.each([
      ['dbt', 'Data engineering'],
      ['PlatformIO', 'Embedded'],
      ['Playwright', 'Test automation'],
      ['Cypress', 'Test automation'],
      ['Selenium', 'Test automation'],
    ])('reads the tool %s as %s', (tool, kind) => {
      expect(kindOfWork(stackOf({ tools: [tool] }))).toBe(kind)
    })
  })

  describe('when a project has several roles, the first in the order wins', () => {
    it.each([
      ['a mobile app with a server', ['Expo', 'Express'], 'Mobile'],
      ['a desktop app built with React', ['Electron', 'React'], 'Desktop'],
      ['Next.js with React', ['Next.js', 'React'], 'Full-stack'],
      ['React with Express', ['React', 'Express'], 'Full-stack'],
      ['SvelteKit, which brings Svelte', ['Svelte', 'SvelteKit'], 'Full-stack'],
      ['Express with Commander for its scripts', ['Express', 'Commander'], 'Backend'],
      ['pandas with Flask', ['pandas', 'Flask'], 'Backend'],
      ['pandas with Airflow', ['pandas', 'Airflow'], 'Data engineering'],
      ['pandas with Click', ['pandas', 'Click'], 'Data science'],
    ])('reads %s as %s', (_name, frameworks, kind) => {
      expect(kindOfWork(stackOf({ frameworks }))).toBe(kind)
    })

    it('reads a web app with end-to-end tests as the web app', () => {
      const stack = stackOf({ frameworks: ['React'], tools: ['Playwright', 'Vite'] })

      expect(kindOfWork(stack)).toBe('Frontend')
    })

    it('reads a Playwright-only project as test automation, whatever else it uses', () => {
      const stack = stackOf({ languages: ['TypeScript'], tools: ['Playwright', 'Docker'] })

      expect(kindOfWork(stack)).toBe('Test automation')
    })
  })

  describe('a project with no framework of a known role', () => {
    it('is infrastructure when Terraform is a tool', () => {
      expect(kindOfWork(stackOf({ tools: ['Terraform'] }))).toBe('Infrastructure')
    })

    it('is infrastructure even when the project has a language', () => {
      expect(kindOfWork(stackOf({ languages: ['TypeScript'], tools: ['Terraform', 'Docker'] }))).toBe('Infrastructure')
    })

    it.each([[['Docker']], [['GitHub Actions']], [['Docker', 'GitHub Actions', 'Make']]])(
      'is devops when %j are all there is',
      (tools) => {
        expect(kindOfWork(stackOf({ tools }))).toBe('DevOps')
      }
    )

    it('is nothing when the project has a language besides Docker and CI: an app of an unknown kind', () => {
      expect(kindOfWork(stackOf({ languages: ['TypeScript'], tools: ['Docker', 'GitHub Actions'] }))).toBeNull()
    })

    it.each([[['Make']], [['Nx']], [['Turborepo']], [['Vitest']], [['pytest']]])(
      'is nothing when the only tools are %j',
      (tools) => {
        expect(kindOfWork(stackOf({ tools }))).toBeNull()
      }
    )

    it('is nothing for a project with a language and no framework', () => {
      expect(kindOfWork(stackOf({ languages: ['Go'] }))).toBeNull()
    })

    it('is nothing for an empty stack', () => {
      expect(kindOfWork(emptyStack())).toBeNull()
    })

    it('is nothing for a framework the table does not know', () => {
      expect(kindOfWork(stackOf({ frameworks: ['Something New'] }))).toBeNull()
    })
  })

  describe('against the vocabulary, so one can not be changed without the other', () => {
    const vocabularyNames = new Set([...LANGUAGE_RULES, ...FRAMEWORK_RULES, ...TOOL_RULES].map((rule) => rule.name))

    it.each(Object.keys(ROLE_OF_NAME))('the role table names %s, which the vocabulary produces', (name) => {
      expect(vocabularyNames.has(name)).toBe(true)
    })

    it('has a role for every framework of the vocabulary', () => {
      const withoutRole = FRAMEWORK_RULES.map((rule) => rule.name).filter((name) => !(name in ROLE_OF_NAME))

      expect(withoutRole).toEqual([])
    })
  })
})
