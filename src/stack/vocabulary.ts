import { COMPOSER_JSON, GEMFILE, PACKAGE_JSON, TSCONFIG_JSON } from './manifests'
import type { Signals, StackRule } from './types'

// The fixed vocabulary of languages, frameworks and tools Workscribe names (WOR-172), as data. A list's order is the
// order a stack lists its entries in. Pure. A new language or framework is a line here and a test row.

const PYTHON_MANIFESTS = ['pyproject.toml', 'requirements.txt', 'Pipfile']
const JVM_MANIFESTS = ['pom.xml', 'build.gradle', 'build.gradle.kts']
const COMPOSE_FILES = ['docker-compose.yml', 'docker-compose.yaml', 'compose.yml', 'compose.yaml']
const MAKEFILES = ['Makefile', 'makefile', 'GNUmakefile']

function escapeForPattern(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * Whether a manifest's text names a Python package: after the start of a line, whitespace, a quote or a bracket, and
 * before a version, an extra or the end, so `django` is found in `Django>=4` and `"django"` but not in `django-cors`.
 * A word in a description can still match (a limit of reading text, accepted).
 */
function mentionsPythonPackage(text: string, packageName: string): boolean {
  const pattern = new RegExp(`(?:^|[\\s"',\\[])${escapeForPattern(packageName)}(?=$|[\\s"'<>=!~;,\\]\\[(.])`, 'm')
  return pattern.test(text)
}

function fileRule(name: string, fileNames: string[]): StackRule {
  return { name, matches: (signals) => fileNames.some((fileName) => signals.hasFile(fileName)) }
}

function javascriptPackageRule(name: string, packageNames: string[]): StackRule {
  return {
    name,
    matches: (signals) => packageNames.some((packageName) => signals.javascriptPackages().has(packageName)),
  }
}

function pythonPackageRule(name: string, packageName: string): StackRule {
  return { name, matches: (signals) => mentionsPythonPackage(signals.textOf(PYTHON_MANIFESTS), packageName) }
}

function hasTypeScript(signals: Signals): boolean {
  return signals.hasFile(TSCONFIG_JSON) || signals.javascriptPackages().has('typescript')
}

export const LANGUAGE_RULES: StackRule[] = [
  { name: 'TypeScript', matches: hasTypeScript },
  { name: 'JavaScript', matches: (signals) => signals.hasFile(PACKAGE_JSON) && !hasTypeScript(signals) },
  fileRule('Python', PYTHON_MANIFESTS),
  fileRule('Go', ['go.mod']),
  fileRule('Rust', ['Cargo.toml']),
  fileRule('Ruby', [GEMFILE]),
  fileRule('PHP', [COMPOSER_JSON]),
  {
    name: 'C#',
    matches: (signals) =>
      signals.hasFileEndingWith('.csproj') || signals.hasFileEndingWith('.sln') || signals.hasFile('global.json'),
  },
  fileRule('Java', JVM_MANIFESTS),
  fileRule('Dart', ['pubspec.yaml']),
  fileRule('Swift', ['Package.swift']),
  fileRule('Elixir', ['mix.exs']),
]

export const FRAMEWORK_RULES: StackRule[] = [
  javascriptPackageRule('Next.js', ['next']),
  javascriptPackageRule('React', ['react']),
  javascriptPackageRule('React Native', ['react-native']),
  javascriptPackageRule('Expo', ['expo']),
  javascriptPackageRule('Vue', ['vue']),
  javascriptPackageRule('Nuxt', ['nuxt']),
  javascriptPackageRule('Svelte', ['svelte']),
  javascriptPackageRule('SvelteKit', ['@sveltejs/kit']),
  javascriptPackageRule('Astro', ['astro']),
  javascriptPackageRule('Angular', ['@angular/core']),
  javascriptPackageRule('Express', ['express']),
  javascriptPackageRule('Fastify', ['fastify']),
  javascriptPackageRule('NestJS', ['@nestjs/core']),
  javascriptPackageRule('Electron', ['electron']),
  pythonPackageRule('Django', 'django'),
  pythonPackageRule('Flask', 'flask'),
  pythonPackageRule('FastAPI', 'fastapi'),
  { name: 'Rails', matches: (signals) => /gem\s+['"]rails['"]/.test(signals.textOf([GEMFILE])) },
  { name: 'Laravel', matches: (signals) => signals.composerPackages().has('laravel/framework') },
  { name: 'Spring Boot', matches: (signals) => signals.textOf(JVM_MANIFESTS).includes('spring-boot') },
]

export const TOOL_RULES: StackRule[] = [
  javascriptPackageRule('Vite', ['vite']),
  javascriptPackageRule('Tailwind CSS', ['tailwindcss']),
  javascriptPackageRule('Vitest', ['vitest']),
  javascriptPackageRule('Jest', ['jest']),
  javascriptPackageRule('Playwright', ['@playwright/test', 'playwright']),
  javascriptPackageRule('Cypress', ['cypress']),
  pythonPackageRule('pytest', 'pytest'),
  fileRule('Docker', ['Dockerfile', ...COMPOSE_FILES]),
  { name: 'GitHub Actions', matches: (signals) => signals.hasPath('.github/workflows') },
  { name: 'Terraform', matches: (signals) => signals.hasFileEndingWith('.tf') },
  fileRule('Make', MAKEFILES),
  fileRule('Nx', ['nx.json']),
  fileRule('Turborepo', ['turbo.json']),
]
