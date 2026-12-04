import { describe, it, expect } from 'vitest'
import { detectStack } from '../../src/stack/detect'
import type { ProjectFiles } from '../../src/stack/types'

interface FakeProject {
  /** The root folder's files, by name: their text, or null for a file the detector can't read */
  files?: Record<string, string | null>
  /** Paths below the root that exist */
  paths?: string[]
}

function project({ files = {}, paths = [] }: FakeProject): ProjectFiles {
  return {
    names: Object.keys(files),
    has: (relativePath) => paths.includes(relativePath),
    read: (name) => files[name] ?? null,
  }
}

function packageJson(dependencies: string[], devDependencies: string[] = []): string {
  const toObject = (names: string[]) => Object.fromEntries(names.map((name) => [name, '^1.0.0']))
  return JSON.stringify({
    name: 'app',
    dependencies: toObject(dependencies),
    devDependencies: toObject(devDependencies),
  })
}

describe('detectStack', () => {
  describe('languages', () => {
    it.each([
      ['go.mod', 'Go'],
      ['Cargo.toml', 'Rust'],
      ['Gemfile', 'Ruby'],
      ['composer.json', 'PHP'],
      ['pyproject.toml', 'Python'],
      ['requirements.txt', 'Python'],
      ['Pipfile', 'Python'],
      ['api.csproj', 'C#'],
      ['app.sln', 'C#'],
      ['global.json', 'C#'],
      ['pom.xml', 'Java'],
      ['build.gradle', 'Java'],
      ['build.gradle.kts', 'Java'],
      ['pubspec.yaml', 'Dart'],
      ['Package.swift', 'Swift'],
      ['mix.exs', 'Elixir'],
    ])('reads %s as %s', (fileName, language) => {
      expect(detectStack(project({ files: { [fileName]: '' } })).languages).toEqual([language])
    })

    it('reads a package.json with a tsconfig.json as TypeScript', () => {
      const stack = detectStack(project({ files: { 'package.json': packageJson([]), 'tsconfig.json': '{}' } }))

      expect(stack.languages).toEqual(['TypeScript'])
    })

    it('reads a package.json that depends on typescript as TypeScript, and not also as JavaScript', () => {
      const stack = detectStack(project({ files: { 'package.json': packageJson([], ['typescript']) } }))

      expect(stack.languages).toEqual(['TypeScript'])
    })

    it('reads a package.json with neither as JavaScript', () => {
      expect(detectStack(project({ files: { 'package.json': packageJson(['left-pad']) } })).languages).toEqual([
        'JavaScript',
      ])
    })

    it('lists a project that mixes languages in the vocabulary order', () => {
      const stack = detectStack(
        project({ files: { 'go.mod': '', 'package.json': packageJson([]), 'tsconfig.json': '{}', 'Cargo.toml': '' } })
      )

      expect(stack.languages).toEqual(['TypeScript', 'Go', 'Rust'])
    })
  })

  describe('frameworks and tools from package.json', () => {
    it('reads a Next.js and TypeScript project', () => {
      const stack = detectStack(
        project({
          files: {
            'package.json': packageJson(['next', 'react', 'react-dom'], ['typescript', 'tailwindcss']),
            'tsconfig.json': '{}',
          },
        })
      )

      expect(stack).toEqual({
        languages: ['TypeScript'],
        frameworks: ['Next.js', 'React'],
        tools: ['Tailwind CSS'],
      })
    })

    it.each([
      ['react-native', 'React Native'],
      ['expo', 'Expo'],
      ['vue', 'Vue'],
      ['nuxt', 'Nuxt'],
      ['svelte', 'Svelte'],
      ['@sveltejs/kit', 'SvelteKit'],
      ['astro', 'Astro'],
      ['@angular/core', 'Angular'],
      ['express', 'Express'],
      ['fastify', 'Fastify'],
      ['@nestjs/core', 'NestJS'],
      ['electron', 'Electron'],
    ])('reads the %s dependency as %s', (packageName, framework) => {
      expect(detectStack(project({ files: { 'package.json': packageJson([packageName]) } })).frameworks).toEqual([
        framework,
      ])
    })

    it.each([
      ['vite', 'Vite'],
      ['vitest', 'Vitest'],
      ['jest', 'Jest'],
      ['@playwright/test', 'Playwright'],
      ['playwright', 'Playwright'],
      ['cypress', 'Cypress'],
    ])('reads the %s dev dependency as the tool %s', (packageName, tool) => {
      expect(detectStack(project({ files: { 'package.json': packageJson([], [packageName]) } })).tools).toEqual([tool])
    })

    it('reads a library whose only tool is vitest', () => {
      const stack = detectStack(project({ files: { 'package.json': packageJson([], ['vitest']) } }))

      expect(stack).toEqual({ languages: ['JavaScript'], frameworks: [], tools: ['Vitest'] })
    })

    it('does not take a package whose name only starts like a framework for it', () => {
      const stack = detectStack(
        project({ files: { 'package.json': packageJson(['next-auth', 'react-dom', 'vite-plugin-x']) } })
      )

      expect(stack.frameworks).toEqual([])
      expect(stack.tools).toEqual([])
    })
  })

  describe('frameworks from the text of other manifests', () => {
    it.each([
      ['pyproject.toml', 'dependencies = ["django>=4.2", "requests"]', 'Django'],
      ['requirements.txt', 'Flask==3.0.0\nrequests', 'Flask'],
      ['requirements.txt', 'fastapi[standard]>=0.110', 'FastAPI'],
      ['Pipfile', '[packages]\nflask = "*"', 'Flask'],
    ])('reads %s with %j as %s', (fileName, text, framework) => {
      expect(detectStack(project({ files: { [fileName]: text } })).frameworks).toEqual([framework])
    })

    it('does not take django-cors-headers for Django, or a longer name for FastAPI', () => {
      const stack = detectStack(project({ files: { 'requirements.txt': 'django-cors-headers==4.0\nfastapi-users' } }))

      expect(stack.frameworks).toEqual([])
    })

    it('reads pytest as a tool', () => {
      const stack = detectStack(project({ files: { 'pyproject.toml': '[tool.pytest.ini_options]\ndev = ["pytest"]' } }))

      expect(stack.tools).toEqual(['pytest'])
    })

    it('reads rails from a Gemfile', () => {
      const stack = detectStack(project({ files: { Gemfile: "source 'https://rubygems.org'\ngem 'rails', '~> 7.1'" } }))

      expect(stack).toMatchObject({ languages: ['Ruby'], frameworks: ['Rails'] })
    })

    it('reads laravel from composer.json', () => {
      const composer = JSON.stringify({ require: { php: '^8.2', 'laravel/framework': '^11.0' } })

      expect(detectStack(project({ files: { 'composer.json': composer } }))).toMatchObject({
        languages: ['PHP'],
        frameworks: ['Laravel'],
      })
    })

    it.each(['pom.xml', 'build.gradle', 'build.gradle.kts'])('reads spring-boot in %s', (fileName) => {
      const stack = detectStack(project({ files: { [fileName]: 'org.springframework.boot:spring-boot-starter-web' } }))

      expect(stack).toMatchObject({ languages: ['Java'], frameworks: ['Spring Boot'] })
    })
  })

  describe('tools from marker files', () => {
    it.each([
      [{ Dockerfile: '' }, 'Docker'],
      [{ 'docker-compose.yml': '' }, 'Docker'],
      [{ 'compose.yaml': '' }, 'Docker'],
      [{ 'main.tf': '' }, 'Terraform'],
      [{ Makefile: '' }, 'Make'],
      [{ 'nx.json': '{}' }, 'Nx'],
      [{ 'turbo.json': '{}' }, 'Turborepo'],
    ])('reads %j as %s', (files, tool) => {
      expect(detectStack(project({ files })).tools).toEqual([tool])
    })

    it('reads a .github/workflows folder as GitHub Actions', () => {
      expect(detectStack(project({ files: {}, paths: ['.github/workflows'] })).tools).toEqual(['GitHub Actions'])
    })
  })

  describe('what it can not read', () => {
    it('gives an empty stack for an empty folder', () => {
      expect(detectStack(project({}))).toEqual({ languages: [], frameworks: [], tools: [] })
    })

    it('gives an empty stack for a folder of files it does not know', () => {
      expect(detectStack(project({ files: { 'README.md': '# hi', 'notes.txt': '' } }))).toEqual({
        languages: [],
        frameworks: [],
        tools: [],
      })
    })

    it.each(['{not json', '[]', 'null', '"text"', ''])(
      'reads a malformed package.json (%j) as JavaScript with no packages',
      (text) => {
        expect(detectStack(project({ files: { 'package.json': text } }))).toEqual({
          languages: ['JavaScript'],
          frameworks: [],
          tools: [],
        })
      }
    )

    it('reads a package.json whose dependencies are not objects as having none', () => {
      const text = JSON.stringify({ dependencies: ['next'], devDependencies: 'vite' })

      expect(detectStack(project({ files: { 'package.json': text } })).frameworks).toEqual([])
    })

    it('reads a file it can not read as empty, and still lists the language its name says', () => {
      const stack = detectStack(project({ files: { 'package.json': null, 'pyproject.toml': null } }))

      expect(stack).toEqual({ languages: ['JavaScript', 'Python'], frameworks: [], tools: [] })
    })

    it('does not throw when reading a file does', () => {
      const failing: ProjectFiles = {
        names: ['package.json'],
        has: () => false,
        read: () => {
          throw new Error('disk gone')
        },
      }

      expect(detectStack(failing)).toEqual({ languages: [], frameworks: [], tools: [] })
    })
  })

  describe('a monorepo root', () => {
    it('tells only what the root says: its tooling, not its workspaces', () => {
      const stack = detectStack(
        project({ files: { 'package.json': JSON.stringify({ workspaces: ['apps/*'] }), 'turbo.json': '{}' } })
      )

      expect(stack).toEqual({ languages: ['JavaScript'], frameworks: [], tools: ['Turborepo'] })
    })
  })

  describe('limits', () => {
    it('lists at most five frameworks, in the vocabulary order', () => {
      const stack = detectStack(
        project({
          files: {
            'package.json': packageJson(
              ['next', 'react', 'react-native', 'expo', 'vue', 'nuxt', 'svelte', 'astro'],
              ['vite', 'tailwindcss', 'vitest', 'jest', 'cypress', 'playwright']
            ),
          },
        })
      )

      expect(stack.frameworks).toEqual(['Next.js', 'React', 'React Native', 'Expo', 'Vue'])
    })

    it('keeps Docker and GitHub Actions for a JavaScript project that already has five test and build tools', () => {
      const stack = detectStack(
        project({
          files: {
            'package.json': packageJson([], ['vite', 'tailwindcss', 'vitest', 'jest', 'cypress']),
            Dockerfile: '',
            Makefile: '',
          },
          paths: ['.github/workflows'],
        })
      )

      expect(stack.tools).toEqual([
        'Vite',
        'Tailwind CSS',
        'Vitest',
        'Jest',
        'Cypress',
        'Docker',
        'GitHub Actions',
        'Make',
      ])
    })

    it('lists at most eight tools', () => {
      const stack = detectStack(
        project({
          files: {
            'package.json': packageJson([], ['vite', 'tailwindcss', 'vitest', 'jest', 'cypress']),
            Dockerfile: '',
            Makefile: '',
            'nx.json': '{}',
            'turbo.json': '{}',
          },
          paths: ['.github/workflows'],
        })
      )

      expect(stack.tools).toHaveLength(8)
    })

    it('keeps only names from the vocabulary', () => {
      const stack = detectStack(
        project({ files: { 'package.json': packageJson(['secret-internal-package', 'next']) } })
      )

      expect(JSON.stringify(stack)).not.toContain('secret-internal-package')
    })
  })
})
