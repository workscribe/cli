import { shellWords } from '../../capture/shell-syntax'
import { DEFAULT_DIALECT, type ShellDialect } from '../../capture/shell-dialect'

// Which package script a command runs (WOR-202): `npm run lint`, `yarn lint`, `pnpm run typecheck`, `bun run build`. Pure.
// Only a command whose script is certainly the nearest `package.json`'s is an invocation: any option that names another
// folder or workspace (`--prefix api`, `-F web`, `--cwd`) makes it none, since the file read would be the wrong one.

export type ScriptManager = 'npm' | 'pnpm' | 'yarn' | 'bun'

export interface ScriptInvocation {
  manager: ScriptManager
  script: string
}

const MANAGERS: readonly ScriptManager[] = ['npm', 'pnpm', 'yarn', 'bun']

function isScriptManager(word: string | undefined): word is ScriptManager {
  return MANAGERS.some((manager) => manager === word)
}

// Options that don't change which project's script runs, or how it is found
const HARMLESS_OPTIONS = new Set(['-s', '--silent', '--if-present', '--color', '--no-color', '--no-progress'])

// Options that move the command to another folder, workspace or set of projects, however they are spelled
const DIRECTORY_OPTIONS = new Set([
  '--prefix',
  '-C',
  '--dir',
  '--cwd',
  '-w',
  '--workspace',
  '--workspaces',
  '-ws',
  '--ws',
  '-W',
  '--workspace-root',
  '--include-workspace-root',
  '-F',
  '--filter',
  '--filter-prod',
  '-r',
  '--recursive',
  '--parallel',
  '--stream',
])

// What `pnpm <word>` and `yarn <word>` are when the word is a command of the manager and not a script of the project
const BUILT_IN_COMMANDS = new Set([
  'install',
  'i',
  'add',
  'remove',
  'rm',
  'uninstall',
  'un',
  'update',
  'up',
  'upgrade',
  'upgrade-interactive',
  'publish',
  'pack',
  'link',
  'unlink',
  'exec',
  'dlx',
  'create',
  'init',
  'config',
  'cache',
  'audit',
  'outdated',
  'ls',
  'list',
  'why',
  'info',
  'version',
  'login',
  'logout',
  'whoami',
  'workspace',
  'workspaces',
  'rebuild',
  'prune',
  'dedupe',
  'store',
  'env',
  'help',
  'set',
  'global',
  'import',
  'patch',
  'patch-commit',
  'fetch',
  'licenses',
  'bin',
  'root',
  'setup',
  'self-update',
  'node',
  'constraints',
  'plugin',
  'run-script',
  'team',
  'tag',
  'owner',
  'access',
  'bugs',
  'docs',
  'npm',
  'explain',
  'unplug',
  'approve-builds',
  'view',
])

// Built-ins of pnpm that yarn doesn't have: `yarn deploy` is a script of the project, `pnpm deploy` is not
const PNPM_ONLY_COMMANDS = new Set(['deploy'])

function isBuiltInCommand(manager: ScriptManager, word: string): boolean {
  return BUILT_IN_COMMANDS.has(word) || (manager === 'pnpm' && PNPM_ONLY_COMMANDS.has(word))
}

const LEADING_ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/
// A short option with its value glued on (`-Fweb`, `-Cweb`, `-wweb`), which names another folder or workspace
const GLUED_DIRECTORY_OPTION = /^-[FCw]\S/
// A name the shell would expand, or a path: not a script of the project
const NOT_A_SCRIPT_NAME = /[$`()/\\]|^-/

function optionName(word: string): string {
  const equals = word.indexOf('=')
  return word.startsWith('-') && equals > 0 ? word.slice(0, equals) : word
}

/** Whether these words (the ones after the script's name, up to `--`) hold an option that names another project. */
function movesToAnotherProject(words: string[]): boolean {
  const end = words.indexOf('--')
  return (end === -1 ? words : words.slice(0, end)).some(
    (word) => DIRECTORY_OPTIONS.has(optionName(word)) || GLUED_DIRECTORY_OPTION.test(word)
  )
}

/** The script name after the manager's words: `run lint`, `run -s lint`, `lint`. Null when there is none we can trust. */
function scriptNameOf(manager: ScriptManager, words: string[]): string | null {
  let index = 0
  // Options before the command word: harmless ones are skipped, any other one (a value we can't read, a directory) ends it
  const skipOptions = (): boolean => {
    while (index < words.length && words[index].startsWith('-') && words[index] !== '--') {
      if (!HARMLESS_OPTIONS.has(words[index])) return false
      index++
    }
    return true
  }
  if (!skipOptions() || index >= words.length) return null
  const first = words[index]
  const isRunWord = first === 'run' || (manager === 'npm' && first === 'run-script')
  if (isRunWord) {
    index++
    if (!skipOptions() || index >= words.length) return null
  } else if (manager === 'npm' || manager === 'bun' || isBuiltInCommand(manager, first)) {
    return null // `npm` and `bun` need `run`; `yarn install` and `pnpm add` are not scripts
  }
  const name = words[index]
  return NOT_A_SCRIPT_NAME.test(name) ? null : name
}

/** The package script a simple command runs, or null when it isn't one, or can't be told which project's it is. */
export function scriptInvocationOf(command: string, dialect: ShellDialect = DEFAULT_DIALECT): ScriptInvocation | null {
  const words = shellWords(command, dialect).map(({ word }) => word)
  while (words.length > 0 && LEADING_ASSIGNMENT.test(words[0])) words.shift()
  const manager = words.shift()
  if (!isScriptManager(manager)) return null
  if (movesToAnotherProject(words)) return null
  const script = scriptNameOf(manager, words)
  return script === null ? null : { manager, script }
}
