import type { ProjectStack } from './types'

// The kind of work a project is (WOR-173): frontend, backend, devops and so on, worked out from its stack alone. A
// framework, library or tool of the vocabulary (`vocabulary.ts`) has a role; the first role that applies, in
// `ROLE_PRIORITY`, names the project's kind. Pure, and data: a new technology is a line in `ROLE_OF_NAME` and a test
// row, and a test fails when a name here isn't one the vocabulary produces.

type Role =
  | 'mobile'
  | 'desktop'
  | 'game'
  | 'embedded'
  | 'fullStack'
  | 'frontend'
  | 'backend'
  | 'dataEngineering'
  | 'dataScience'
  | 'cli'
  | 'testAutomation'

const KIND_OF_ROLE: Record<Role, string> = {
  mobile: 'Mobile',
  desktop: 'Desktop',
  game: 'Game development',
  embedded: 'Embedded',
  fullStack: 'Full-stack',
  frontend: 'Frontend',
  backend: 'Backend',
  dataEngineering: 'Data engineering',
  dataScience: 'Data science',
  cli: 'CLI',
  testAutomation: 'Test automation',
}

/**
 * Which role wins when a project has several: a mobile app that also runs a server is a mobile project, a web service that
 * also has a CLI library for its scripts is a backend (WOR-173). Test automation is last: a web app with end-to-end tests
 * is the web app.
 */
const ROLE_PRIORITY: Role[] = [
  'mobile',
  'desktop',
  'game',
  'embedded',
  'fullStack',
  'frontend',
  'backend',
  'dataEngineering',
  'dataScience',
  'cli',
  'testAutomation',
]

/** The role of each framework, library and tool by the name the vocabulary gives it. */
export const ROLE_OF_NAME: Readonly<Record<string, Role>> = {
  'React Native': 'mobile',
  Expo: 'mobile',
  Electron: 'desktop',
  Godot: 'game',
  Unity: 'game',
  'Unreal Engine': 'game',
  PlatformIO: 'embedded',
  'Next.js': 'fullStack',
  Nuxt: 'fullStack',
  SvelteKit: 'fullStack',
  React: 'frontend',
  Vue: 'frontend',
  Svelte: 'frontend',
  Angular: 'frontend',
  Astro: 'frontend',
  Express: 'backend',
  Fastify: 'backend',
  NestJS: 'backend',
  Hono: 'backend',
  Koa: 'backend',
  Django: 'backend',
  Flask: 'backend',
  FastAPI: 'backend',
  Rails: 'backend',
  Laravel: 'backend',
  'Spring Boot': 'backend',
  dbt: 'dataEngineering',
  Airflow: 'dataEngineering',
  PySpark: 'dataEngineering',
  pandas: 'dataScience',
  'scikit-learn': 'dataScience',
  PyTorch: 'dataScience',
  TensorFlow: 'dataScience',
  Jupyter: 'dataScience',
  Commander: 'cli',
  Yargs: 'cli',
  oclif: 'cli',
  Click: 'cli',
  Typer: 'cli',
  Playwright: 'testAutomation',
  Cypress: 'testAutomation',
  Selenium: 'testAutomation',
}

const INFRASTRUCTURE_KIND = 'Infrastructure'
const DEVOPS_KIND = 'DevOps'
const DEVOPS_TOOLS = ['Docker', 'GitHub Actions']

function rolesOf(stack: ProjectStack): Set<Role> {
  const roles = new Set<Role>()
  for (const name of [...stack.frameworks, ...stack.tools]) {
    const role = ROLE_OF_NAME[name]
    if (role !== undefined) roles.add(role)
  }
  // A frontend framework with a backend one in the same project is a full-stack project
  if (roles.has('frontend') && roles.has('backend')) roles.add('fullStack')
  return roles
}

/** What a project with no framework of a known role is: infrastructure, devops, or nothing that can be told. */
function kindWithoutRole(stack: ProjectStack): string | null {
  if (stack.tools.includes('Terraform')) return INFRASTRUCTURE_KIND
  const hasOnlyTools = stack.languages.length === 0 && stack.frameworks.length === 0
  return hasOnlyTools && DEVOPS_TOOLS.some((tool) => stack.tools.includes(tool)) ? DEVOPS_KIND : null
}

/**
 * The kind of work of the project with this stack, or null when nothing in it says. A project with no stack has no kind:
 * the heading of such a project stays as it was.
 */
export function kindOfWork(stack: ProjectStack): string | null {
  const roles = rolesOf(stack)
  const winner = ROLE_PRIORITY.find((role) => roles.has(role))
  return winner === undefined ? kindWithoutRole(stack) : KIND_OF_ROLE[winner]
}
