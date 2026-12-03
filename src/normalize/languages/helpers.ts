// Builders the per-language rule files share (WOR-170). Pure.
import { extractPackages } from '../dependency-metadata'
import { makeRule } from '../rule'
import type { Rule } from '../rule'

// `poetry run pytest` and `bundle exec rspec` are the tool they run: the wrapper only picks the environment
const WRAPPER = '(?:(?:poetry|pipenv|uv)\\s+run\\s+|bundle\\s+exec\\s+)?'

// Flags that take a file or a constraint instead of naming packages: `pip3 install -r requirements.txt` has no package
const FILE_INPUT_FLAGS = /\s(?:-r|--requirement|-e|--editable|-c|--constraint)(?:\s|=)/

export function wrapped(source: string): RegExp {
  return new RegExp(`^${WRAPPER}${source}`)
}

export function fixedRule(pattern: RegExp, category: string, metadata: Record<string, unknown>): Rule {
  return makeRule(pattern, category, () => ({ ...metadata }))
}

/** A rule whose first capture group is the subcommand, as in `cargo (check|doc)`. */
export function subcommandRule(pattern: RegExp, category: string, tool: string, subcommandPrefix = ''): Rule {
  return makeRule(pattern, category, (match) => ({ tool, subcommand: `${subcommandPrefix}${match[1]}` }))
}

interface ExplicitDependencyOptions {
  action?: 'remove'
  subcommand?: string
  /** Option and value pairs to ignore when reading package names, for a flag whose value `extractPackages` can't know */
  ignoredOptions?: RegExp
}

/**
 * A command that names the packages it adds or removes (`poetry add requests`): `packages` is told only when it names
 * some. A bare `install`, an update or a restore takes none, and a `-r file` form names a file, not a package.
 */
export function explicitDependencyRule(
  pattern: RegExp,
  tool: string,
  commandWords: string[],
  { action, subcommand, ignoredOptions }: ExplicitDependencyOptions = {}
): Rule {
  return makeRule(pattern, 'dependencies', (_match, command) => {
    const named = ignoredOptions ? command.replace(ignoredOptions, '') : command
    const packages = FILE_INPUT_FLAGS.test(command) ? [] : extractPackages(named, commandWords)
    return {
      tool,
      ...(subcommand ? { subcommand } : {}),
      ...(action ? { action } : {}),
      ...(packages.length > 0 ? { packages } : {}),
    }
  })
}
