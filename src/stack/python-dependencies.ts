// The lines of a Python manifest (`pyproject.toml`, `requirements.txt`, `Pipfile`) that can name a dependency (WOR-173).
// A package's name also turns up in its description, keywords and comments (`description = "Fetch data with pandas"`,
// `# click to continue`), and a project's kind of work is decided by what it depends on, not by what it says about
// itself. Pure.

// The keys whose value is about the project: prose, words, people, links. Never a dependency.
const METADATA_KEY =
  /^\s*(?:name|description|summary|keywords|classifiers|authors|maintainers|readme|license|homepage|repository|documentation|urls?|long_description)\s*=(.*)$/

const TRIPLE_QUOTES = ['"""', "'''"]

/** What ends the value of a metadata key that goes on past its line (a list or a long string), or null when it ends there. */
function unfinishedValueCloser(value: string): string | null {
  const text = value.trim()
  const quote = TRIPLE_QUOTES.find((candidate) => text.startsWith(candidate))
  if (quote !== undefined) return text.indexOf(quote, quote.length) === -1 ? quote : null
  return text.startsWith('[') && !text.includes(']') ? ']' : null
}

/** The text of the manifest without its comments and the metadata of the project, one line per line kept. */
export function pythonDependencyText(text: string): string {
  const kept: string[] = []
  let closer: string | null = null
  for (const line of text.split(/\r?\n/)) {
    if (closer !== null) {
      if (line.includes(closer)) closer = null
      continue
    }
    if (/^\s*#/.test(line)) continue
    const metadata = METADATA_KEY.exec(line)
    if (metadata) {
      closer = unfinishedValueCloser(metadata[1])
      continue
    }
    kept.push(line.replace(/\s+#.*$/, ''))
  }
  return kept.join('\n')
}
