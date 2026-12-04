// What a project is made of (WOR-172): names from a fixed vocabulary, never file contents, versions or dependency lists.

export interface ProjectStack {
  languages: string[]
  frameworks: string[]
  tools: string[]
}

/** A stack with nothing in it: a readable project folder with none of the markers the vocabulary knows. */
export function emptyStack(): ProjectStack {
  return { languages: [], frameworks: [], tools: [] }
}

/**
 * What the detector may look at in a project's root folder — injected, so the detector stays pure and tests describe a
 * project without a disk. `names` is the folder's listing; `read` gives a named file's text, or null when it is missing,
 * unreadable or too large.
 */
export interface ProjectFiles {
  names: string[]
  /** Whether a path below the root exists (`.github/workflows`), without listing it */
  has(relativePath: string): boolean
  read(name: string): string | null
  /**
   * The files `read` was asked for that exist but were not read: a link, one too large, one unreadable. The stack found
   * without them is partial, so the caller must not trust it as the project's. Absent when the files can't be refused.
   */
  refusedNames?(): string[]
}

/** The facts a rule asks about, each read at most once per detection. */
export interface Signals {
  hasFile(name: string): boolean
  hasFileEndingWith(suffix: string): boolean
  hasPath(relativePath: string): boolean
  /** The package names `package.json` declares as dependencies or dev dependencies */
  javascriptPackages(): ReadonlySet<string>
  /** The package names `composer.json` requires */
  composerPackages(): ReadonlySet<string>
  /** The lower-cased text of the named files that exist, joined */
  textOf(names: string[]): string
  /** The lower-cased text of the Python manifests that can name a dependency: no comments, no description or keywords */
  pythonDependencyText(): string
}

export interface StackRule {
  name: string
  matches(signals: Signals): boolean
}
