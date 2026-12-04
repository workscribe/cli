import { COMPOSER_JSON, PACKAGE_JSON, PYTHON_MANIFESTS } from './manifests'
import { pythonDependencyText } from './python-dependencies'
import type { ProjectFiles, Signals } from './types'

// Reads the facts a rule asks about from a project's files, each at most once. Malformed files read as empty: a
// stack that can't be read is an empty stack, never an error. Pure given `files`.

function parsedObject(text: string | null): Record<string, unknown> | null {
  if (text === null) return null
  try {
    const parsed: unknown = JSON.parse(text)
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null
  } catch {
    return null
  }
}

function keysOf(value: unknown): string[] {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? Object.keys(value) : []
}

function declaredPackages(manifest: Record<string, unknown> | null, sections: string[]): Set<string> {
  if (manifest === null) return new Set()
  return new Set(sections.flatMap((section) => keysOf(manifest[section])))
}

function memoized<Value>(compute: () => Value): () => Value {
  let cached: { value: Value } | null = null
  return () => {
    cached ??= { value: compute() }
    return cached.value
  }
}

export function createSignals(files: ProjectFiles): Signals {
  const javascriptPackages = memoized(() =>
    declaredPackages(parsedObject(files.read(PACKAGE_JSON)), ['dependencies', 'devDependencies'])
  )
  const composerPackages = memoized(() =>
    declaredPackages(parsedObject(files.read(COMPOSER_JSON)), ['require', 'require-dev'])
  )

  const textOf = (names: string[]): string =>
    names
      .filter((name) => files.names.includes(name))
      .map((name) => files.read(name) ?? '')
      .join('\n')
      .toLowerCase()
  const dependencyText = memoized(() => pythonDependencyText(textOf(PYTHON_MANIFESTS)))

  return {
    hasFile: (name) => files.names.includes(name),
    hasFileEndingWith: (suffix) => files.names.some((name) => name.endsWith(suffix)),
    hasPath: (relativePath) => files.has(relativePath),
    javascriptPackages,
    composerPackages,
    textOf,
    pythonDependencyText: dependencyText,
  }
}
