import path from 'path'

// The language of a source file, by its extension (WOR-173): the file types of the files a session changed say what
// language the work was in. Markup, data and prose files (Markdown, JSON, YAML, lock files, images) have no language here,
// so a session that only edited them says nothing. Pure.

/** The languages, in the order that breaks a tie between two with as many changed files. */
const LANGUAGE_EXTENSIONS: ReadonlyArray<readonly [language: string, extensions: string[]]> = [
  ['TypeScript', ['ts', 'tsx', 'mts', 'cts']],
  ['JavaScript', ['js', 'jsx', 'mjs', 'cjs']],
  ['Python', ['py', 'pyi']],
  ['Go', ['go']],
  ['Rust', ['rs']],
  ['Ruby', ['rb']],
  ['PHP', ['php']],
  ['C#', ['cs']],
  ['Java', ['java']],
  ['Kotlin', ['kt', 'kts']],
  ['Dart', ['dart']],
  ['Swift', ['swift']],
  ['Elixir', ['ex', 'exs']],
  ['C', ['c', 'h']],
  ['C++', ['cc', 'cpp', 'cxx', 'hpp', 'hh']],
  ['SQL', ['sql']],
  ['CSS', ['css', 'scss', 'sass', 'less']],
  ['HTML', ['html', 'htm']],
]

const LANGUAGE_OF_EXTENSION = new Map(
  LANGUAGE_EXTENSIONS.flatMap(([language, extensions]) => extensions.map((extension) => [extension, language]))
)
const LANGUAGE_ORDER = LANGUAGE_EXTENSIONS.map(([language]) => language)

/** The language of a source file, or null for any other file. A dotfile (`.ts`, `.gitignore`) has no extension. */
export function languageOfPath(filePath: string): string | null {
  const extension = path.posix.extname(filePath).slice(1).toLowerCase()
  return LANGUAGE_OF_EXTENSION.get(extension) ?? null
}

/**
 * The languages of these files, each file counted once however many times it was changed: the language with the most
 * files first, ties in the table's order. Files with no language are left out.
 */
export function languagesOfPaths(filePaths: Iterable<string>): string[] {
  const counts = new Map<string, number>()
  for (const filePath of new Set(filePaths)) {
    const language = languageOfPath(filePath)
    if (language !== null) counts.set(language, (counts.get(language) ?? 0) + 1)
  }
  return [...counts.keys()].sort(
    (first, second) =>
      (counts.get(second) ?? 0) - (counts.get(first) ?? 0) ||
      LANGUAGE_ORDER.indexOf(first) - LANGUAGE_ORDER.indexOf(second)
  )
}
