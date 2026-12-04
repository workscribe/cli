import { createSignals } from './signals'
import { emptyStack } from './types'
import type { ProjectFiles, ProjectStack, Signals, StackRule } from './types'
import { FRAMEWORK_RULES, LANGUAGE_RULES, TOOL_RULES } from './vocabulary'

// Detects a project's stack from the marker files and dependency names of its root folder (WOR-172), with no network
// and without keeping anything but names from the fixed vocabulary. Pure given `files`.

// Tools get more room than the others: a JavaScript project's test and build tools alone fill five, and Docker or CI
// would be the ones dropped
const MAX_LANGUAGES = 5
const MAX_FRAMEWORKS = 5
const MAX_TOOLS = 8

function namesMatching(rules: StackRule[], signals: Signals): string[] {
  return rules.filter((rule) => rule.matches(signals)).map((rule) => rule.name)
}

/**
 * The stack of the project whose root is `files`. Each list follows the vocabulary's order and is capped (`MAX_TOOLS` for
 * tools, five for the others). A folder the vocabulary doesn't know gives an empty stack, and so does one whose
 * files can't be read: this never throws.
 */
export function detectStack(files: ProjectFiles): ProjectStack {
  try {
    const signals = createSignals(files)
    return {
      languages: namesMatching(LANGUAGE_RULES, signals).slice(0, MAX_LANGUAGES),
      frameworks: namesMatching(FRAMEWORK_RULES, signals).slice(0, MAX_FRAMEWORKS),
      tools: namesMatching(TOOL_RULES, signals).slice(0, MAX_TOOLS),
    }
  } catch {
    return emptyStack()
  }
}
