import { createSignals } from './signals'
import { emptyStack } from './types'
import type { ProjectFiles, ProjectStack, Signals, StackRule } from './types'
import { FRAMEWORK_RULES, LANGUAGE_RULES, TOOL_RULES } from './vocabulary'

// Detects a project's stack from the marker files and dependency names of its root folder (WOR-172), with no network
// and without keeping anything but names from the fixed vocabulary. Pure given `files`.

// Only languages are capped. Frameworks and tools are bounded by the vocabulary itself, and a cap would drop the entry
// that decides a project's kind of work (WOR-173): a Docker or CI tool pushed out by five test tools, a Commander past
// the fifth framework.
const MAX_LANGUAGES = 5

/** The names of the rules that match, once each: two rules may name the same thing (`selenium` in Python and in JavaScript). */
function namesMatching(rules: StackRule[], signals: Signals): string[] {
  return [...new Set(rules.filter((rule) => rule.matches(signals)).map((rule) => rule.name))]
}

/**
 * The stack of the project whose root is `files`. Each list follows the vocabulary's order, and languages are capped at
 * `MAX_LANGUAGES`. A folder the vocabulary doesn't know gives an empty stack, and so does one whose
 * files can't be read: this never throws.
 */
export function detectStack(files: ProjectFiles): ProjectStack {
  try {
    const signals = createSignals(files)
    return {
      languages: namesMatching(LANGUAGE_RULES, signals).slice(0, MAX_LANGUAGES),
      frameworks: namesMatching(FRAMEWORK_RULES, signals),
      tools: namesMatching(TOOL_RULES, signals),
    }
  } catch {
    return emptyStack()
  }
}
