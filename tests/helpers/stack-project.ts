import type { ProjectFiles } from '../../src/stack/types'

// A project's root folder as the stack detector sees it, without a disk: shared by the stack tests.

export interface FakeProject {
  /** The root folder's files, by name: their text, or null for a file the detector can't read */
  files?: Record<string, string | null>
  /** Paths below the root that exist */
  paths?: string[]
}

export function project({ files = {}, paths = [] }: FakeProject): ProjectFiles {
  return {
    names: Object.keys(files),
    has: (relativePath) => paths.includes(relativePath),
    read: (name) => files[name] ?? null,
  }
}

/** The text of a `package.json` that depends on these packages and, as dev dependencies, on those. */
export function packageJson(dependencies: string[], devDependencies: string[] = []): string {
  const toObject = (names: string[]) => Object.fromEntries(names.map((name) => [name, '^1.0.0']))
  return JSON.stringify({
    name: 'app',
    dependencies: toObject(dependencies),
    devDependencies: toObject(devDependencies),
  })
}
