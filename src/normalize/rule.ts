// What a classification rule is, and the two builders the rule lists share (`patterns.ts` and `languages/`).
// Pure. `NormalizedEvent` is imported as a type only, so this module and `patterns.ts` have no runtime cycle.
import type { NormalizedEvent } from './patterns'
import { dependencyMetadata } from './dependency-metadata'
import type { ShellDialect } from '../capture/shell-dialect'

/** What a rule can read besides the one-line command it matched: the step as written, and the whole command. */
export interface RuleContext {
  /** The step with its line breaks and quoting — `-m "$(cat <<'EOF' …)"` survives here */
  raw: string
  /** The whole captured command, where heredoc bodies (`-F - <<EOF`) still are */
  original: string
  /** The shell that wrote it; POSIX when missing */
  dialect?: ShellDialect
}

export interface Rule {
  match(cmd: string, context: RuleContext): NormalizedEvent | null
}

export function makeRule(
  pattern: RegExp,
  category: string,
  extract: (match: RegExpMatchArray, cmd: string, context: RuleContext) => Record<string, unknown> = () => ({})
): Rule {
  return {
    match(cmd, context) {
      const matched = cmd.match(pattern)
      if (!matched) return null
      return { category, metadata: extract(matched, cmd, context) }
    },
  }
}

/** A package-manager rule: `tool`'s packages after one of `commandWords`, with `action: 'remove'` for removals. */
export function dependencyRule(pattern: RegExp, tool: string, commandWords: string[], action?: 'remove'): Rule {
  return makeRule(pattern, 'dependencies', (_match, command) => dependencyMetadata(tool, command, commandWords, action))
}
