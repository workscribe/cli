import { loadAIToolRegistry } from '../config/registry'
import { debugLog } from '../utils/logger'
import { classifyCompound, UNCLASSIFIED } from './compound'
import { INITIAL_RESOLUTION, movesDirectory, REFINED_CATEGORIES, refineStep } from './project-scripts/resolve'
import type { ResolutionState, ScriptResolver } from './project-scripts/resolve'
import { commitMessageOf } from './commit-message'
import { dependencyMetadata, extractPackages, INSTALL_WORDS, REMOVE_WORDS } from './dependency-metadata'
import { withoutGitGlobalOptions } from './git-invocation'
import { withoutNpxBooleanFlags } from './npx-invocation'
import { LANGUAGE_RULES } from './languages'
import { dependencyRule, makeRule } from './rule'
import type { Rule, RuleContext } from './rule'
import { isReadOnlyCommand, READ_ONLY_CATEGORY, readOnlyMetadata } from './read-only'
import { SCRIPT_SHELLS, stdinScriptInterpreters } from './stdin-scripts'
import { DEFAULT_DIALECT, isPowerShell, type ShellDialect } from '../capture/shell-dialect'
import { withoutExecutableSuffix } from '../capture/command-steps'

export interface NormalizedEvent {
  category: string
  metadata: Record<string, unknown>
  /** The step that set the category, as written (or the whole command) — for capture, never stored */
  matchedStep?: string
  /** Internal: a fallback that names a script and says nothing of it, which the project's scripts may refine (WOR-202). Never returned by `normalizeCommand`. */
  generic?: true
}

// Nx targets → categories: `nx build app`, `nx run app:test`, `nx run-many -t lint`, `nx affected --target=e2e`
const NX_TARGET_CATEGORIES: Record<string, string> = {
  build: 'building',
  test: 'testing',
  e2e: 'testing',
  lint: 'linting',
  serve: 'running',
  dev: 'running',
}
const NX_COMMAND =
  /^(?:(?:npx|pnpm|yarn|bunx)\s+)?nx\s+(?:(?:run-many|affected)\b.*?(?:-t|--targets?)[=\s]+([\w-]+)|run\s+[\w@./-]+:([\w-]+)|([\w-]+)\b)/

const nxRule: Rule = {
  match(cmd) {
    const match = cmd.match(NX_COMMAND)
    const target = match?.[1] ?? match?.[2] ?? match?.[3]
    const category = target ? NX_TARGET_CATEGORIES[target] : undefined
    return category ? { category, metadata: { tool: 'nx', target } } : null
  },
}

// Reads the step as written, because pipes and redirections decide whether a command only reads. First in the list, or
// `^git\s+` would take `git log`
const readOnlyRule: Rule = {
  match(_cmd, { raw, dialect }) {
    return isReadOnlyCommand(raw, dialect)
      ? { category: READ_ONLY_CATEGORY, metadata: readOnlyMetadata(raw, dialect) }
      : null
  },
}

// A script read from standard input (`python3 - <<'EOF'`, `cat a.py | python3 -`) is a run: its body isn't stored, so
// nothing shows that it only reads (WOR-215). Reads the step as written, for the pipe. A shell (`bash -s`) keeps the
// rule below, which files it by its own name.
const stdinScriptRule: Rule = {
  match(_cmd, { raw, dialect }) {
    const runtime = stdinScriptInterpreters(raw, dialect).find((name) => !SCRIPT_SHELLS.has(name))
    return runtime === undefined ? null : { category: 'running', metadata: { runtime, source: 'stdin' } }
  },
}

/** A rule whose result is a fallback the project's own scripts may refine: it names a script and says nothing of it. */
function genericRule(rule: Rule): Rule {
  return {
    match(command, context) {
      const result = rule.match(command, context)
      return result === null ? null : { ...result, generic: true }
    },
  }
}

// The cmdlets that change files, and their aliases and the old Windows tools. `(?![\w-])` and not `\b`: `copy-tool` is
// not `copy`. The cmdlets' names are unambiguous; the aliases are ordinary words in a POSIX shell
const POWERSHELL_FILE_CMDLETS = /^(Remove-Item|Move-Item|Copy-Item|New-Item|Rename-Item)(?![\w-])/i
const POWERSHELL_FILE_ALIASES = /^(ri|del|erase|rd|mi|move|copy|cpi|md|ni|ren|rni|xcopy|robocopy|icacls)(?![\w-])/i

/** A rule that applies only to a PowerShell command: the words it matches mean something else in a POSIX shell. */
function inPowerShell(rule: Rule): Rule {
  return {
    match(command, context) {
      return isPowerShell(context.dialect ?? DEFAULT_DIALECT) ? rule.match(command, context) : null
    },
  }
}

const BASE_RULES: Rule[] = [
  readOnlyRule,
  stdinScriptRule,

  // ─── Git operations ───────────────────────────────────────────────────────
  makeRule(/^git\s+commit\b/, 'shipping', (_m, _cmd, { raw, original, dialect }) => {
    // Read from the step as written, so quoting and multi-line heredoc messages survive (see git-invocation.ts)
    const commitMessage = commitMessageOf(raw, original, dialect)
    const message = commitMessage?.subject ?? null
    return commitMessage?.messageFile ? { message, messageFile: commitMessage.messageFile } : { message }
  }),

  makeRule(/^git\s+push\b/, 'shipping', (_m, cmd) => {
    // Flags (-u, --force, …) aren't the remote or branch: `git push -u origin main` → origin/main
    const positional = cmd
      .split(/\s+/)
      .slice(2)
      .filter((part) => !part.startsWith('-'))
    return { remote: positional[0] ?? 'origin', branch: positional[1] ?? null }
  }),

  makeRule(/^git\s+(pull|fetch)\b/, 'versioning', (_m, cmd) => {
    const parts = cmd.split(/\s+/)
    return { subcommand: parts[1], remote: parts[2] ?? 'origin' }
  }),

  makeRule(/^git\s+(checkout|switch)\b/, 'versioning', (_m, cmd) => {
    const parts = cmd.split(/\s+/)
    const branch = parts.find((part) => !part.startsWith('-') && part !== 'git' && part !== parts[1])
    return { branch: branch ?? null }
  }),

  makeRule(/^git\s+(merge|rebase)\b/, 'shipping', (_m, cmd) => {
    const parts = cmd.split(/\s+/)
    return { subcommand: parts[1], target: parts[2] ?? null }
  }),

  makeRule(/^git\s+stash\b/, 'versioning', (_m, cmd) => {
    const parts = cmd.split(/\s+/)
    return { subcommand: parts[2] ?? 'push' }
  }),

  makeRule(/^git\s+/, 'versioning', (_m, cmd) => {
    const parts = cmd.split(/\s+/)
    return { subcommand: parts[1] ?? null }
  }),

  // ─── Releasing ────────────────────────────────────────────────────────────
  makeRule(/^npm\s+publish\b/, 'releasing', () => ({ tool: 'npm' })),
  makeRule(/^cargo\s+publish\b/, 'releasing', () => ({ tool: 'cargo' })),
  makeRule(/^gem\s+push\b/, 'releasing', () => ({ tool: 'gem' })),
  makeRule(/^docker\s+push\b/, 'releasing', (_m, cmd) => ({ tool: 'docker', image: cmd.split(/\s+/)[2] ?? null })),
  makeRule(/^gh\s+release\b/, 'releasing', (_m, cmd) => ({ tool: 'gh', subcommand: cmd.split(/\s+/)[2] ?? null })),
  makeRule(/^fly\s+(deploy|launch)\b/, 'releasing', (match) => ({ tool: 'fly', subcommand: match[1] })),
  makeRule(/^vercel\s+(deploy|build|--prod)\b/, 'releasing', () => ({ tool: 'vercel' })),
  makeRule(/^netlify\s+deploy\b/, 'releasing', () => ({ tool: 'netlify' })),
  makeRule(/^railway\s+up\b/, 'releasing', () => ({ tool: 'railway' })),
  makeRule(/^wrangler\s+deploy\b/, 'releasing', () => ({ tool: 'wrangler' })),

  // ─── Dependencies ─────────────────────────────────────────────────────────
  dependencyRule(/^npm\s+(install|i|add)\b/, 'npm', INSTALL_WORDS),

  // `yarn workspace web add zod` — the workspace is the word after `workspace`
  makeRule(/^yarn\s+workspace\s+(\S+)\s+(add|remove)\b/, 'dependencies', (match, command) => ({
    ...dependencyMetadata('yarn', command, [match[2]], match[2] === 'remove' ? 'remove' : undefined),
    workspace: match[1],
  })),

  // `pnpm --filter web add zod`, `pnpm -F web add zod`, `pnpm -r add zod` — options before the subcommand
  makeRule(
    /^pnpm\s+(?:(?:--filter|-F)\s+\S+|--filter=\S+|-r|--recursive)\s+(add|install|i|remove|rm|uninstall|un)\b/,
    'dependencies',
    (match, command) =>
      REMOVE_WORDS.includes(match[1])
        ? dependencyMetadata('pnpm', command, REMOVE_WORDS, 'remove')
        : dependencyMetadata('pnpm', command, INSTALL_WORDS)
  ),

  // `yarn install` takes no packages; `pnpm install <pkg>` / `pnpm i <pkg>` adds them, like `add`
  dependencyRule(/^yarn\s+(install|add)\b/, 'yarn', ['add']),
  dependencyRule(/^pnpm\s+(install|i|add)\b/, 'pnpm', INSTALL_WORDS),
  dependencyRule(/^bun\s+(install|i|add)\b/, 'bun', INSTALL_WORDS),

  makeRule(/^pip\s+(install)\b/, 'dependencies', (_match, command) => ({
    tool: 'pip',
    packages: extractPackages(command, ['install']),
  })),

  makeRule(/^cargo\s+add\b/, 'dependencies', (_match, command) => ({
    tool: 'cargo',
    packages: extractPackages(command, ['add']),
  })),

  makeRule(/^(brew)\s+install\b/, 'dependencies', (_match, command) => ({
    tool: 'brew',
    packages: extractPackages(command, ['install']),
  })),

  makeRule(/^go\s+get\b/, 'dependencies', (_match, command) => ({
    tool: 'go',
    packages: extractPackages(command, ['get']),
  })),

  dependencyRule(/^npm\s+(uninstall|remove|rm|un)\b/, 'npm', REMOVE_WORDS, 'remove'),

  // npm's everyday subcommands, built in from the former `developer` profile (WOR-171). `ci` and `link` take no packages here
  makeRule(/^npm\s+(ci|link)(?![\w-])/, 'dependencies', (match) => ({ tool: 'npm', subcommand: match[1] })),
  makeRule(/^npm\s+pack(?![\w-])/, 'releasing', () => ({ tool: 'npm', subcommand: 'pack' })),
  makeRule(/^npm\s+version(?![\w-])/, 'versioning', () => ({ tool: 'npm', subcommand: 'version' })),
  makeRule(/^npm\s+(audit|outdated|ls)(?![\w-])/, 'exploring', (match) => ({ tool: 'npm', subcommand: match[1] })),

  makeRule(/^(yarn|pnpm)\s+(remove|rm|uninstall|un)\b/, 'dependencies', (match, command) =>
    dependencyMetadata(match[1], command, REMOVE_WORDS, 'remove')
  ),

  dependencyRule(/^bun\s+(remove|rm)\b/, 'bun', REMOVE_WORDS, 'remove'),

  makeRule(/^pip\s+uninstall\b/, 'dependencies', (_match, command) => ({
    tool: 'pip',
    packages: extractPackages(command, ['uninstall']),
    action: 'remove',
  })),

  // Runtime version managers
  makeRule(/^nvm\b/, 'dependencies', (_m, cmd) => ({ tool: 'nvm', subcommand: cmd.split(/\s+/)[1] ?? null })),
  makeRule(/^(fnm|volta)\b/, 'dependencies', (m, cmd) => ({ tool: m[1], subcommand: cmd.split(/\s+/)[1] ?? null })),
  makeRule(/^(rbenv|pyenv|asdf)\b/, 'dependencies', (m, cmd) => ({
    tool: m[1],
    subcommand: cmd.split(/\s+/)[1] ?? null,
  })),

  // ─── Nx (before the package-manager rules, which would read `pnpm nx` as `pnpm`) ─
  nxRule,

  // ─── Language tools (before the generic mvn/gradle and python rules below) ──
  ...LANGUAGE_RULES,

  // ─── Tests ────────────────────────────────────────────────────────────────
  makeRule(/^npm\s+(test|run\s+test)\b/, 'testing', () => ({ tool: 'npm' })),
  makeRule(/^yarn\s+test\b/, 'testing', () => ({ tool: 'yarn' })),
  makeRule(/^pnpm\s+test\b/, 'testing', () => ({ tool: 'pnpm' })),
  makeRule(/^bun\s+test\b/, 'testing', () => ({ tool: 'bun' })),
  makeRule(/^(jest|vitest)\b/, 'testing', (match) => ({ tool: match[1] })),
  // End-to-end runners (WOR-202): `playwright test`, `cypress run`, bare as a package script has them, or through npx
  makeRule(/^(?:npx\s+)?(playwright\s+test|cypress\s+run)\b/, 'testing', (match) => ({ tool: match[1].split(' ')[0] })),
  makeRule(/^pytest\b/, 'testing', () => ({ tool: 'pytest' })),
  makeRule(/^go\s+test\b/, 'testing', () => ({ tool: 'go' })),
  makeRule(/^cargo\s+test\b/, 'testing', () => ({ tool: 'cargo' })),
  makeRule(/^rspec\b/, 'testing', () => ({ tool: 'rspec' })),
  makeRule(/^(php\s+)?phpunit\b/, 'testing', () => ({ tool: 'phpunit' })),

  // ─── Build ────────────────────────────────────────────────────────────────
  makeRule(/^npm\s+run\s+build\b/, 'building', () => ({ tool: 'npm' })),
  makeRule(/^(yarn|pnpm)\s+build\b/, 'building', (match) => ({ tool: match[1] })),
  makeRule(/^bun\s+run\s+build\b/, 'building', () => ({ tool: 'bun' })),
  makeRule(/^(make|gmake)\b/, 'building', (match) => ({ tool: match[1] })),
  makeRule(/^cargo\s+build\b/, 'building', () => ({ tool: 'cargo' })),
  makeRule(/^go\s+build\b/, 'building', () => ({ tool: 'go' })),
  makeRule(/^docker\s+build\b/, 'building', () => ({ tool: 'docker' })),
  makeRule(/^(mvn|gradle)\b/, 'building', (match) => ({ tool: match[1] })),
  makeRule(/^openssl(?![\w-])/, 'building', () => ({ tool: 'openssl' })),

  // ─── Dev server / running ─────────────────────────────────────────────────
  makeRule(/^npm\s+run\s+(dev|start|serve)\b/, 'running', (_m, cmd) => ({
    tool: 'npm',
    script: cmd.split(/\s+/)[2],
  })),
  makeRule(/^(yarn|pnpm)\s+(dev|start)\b/, 'running', (match) => ({ tool: match[1], script: match[2] })),
  makeRule(/^bun\s+run\s+(dev|start|serve)\b/, 'running', (_m, cmd) => ({
    tool: 'bun',
    script: cmd.split(/\s+/)[2],
  })),

  // ─── Infrastructure ───────────────────────────────────────────────────────
  makeRule(/^ssh\b/, 'infrastructure', (_m, cmd) => {
    const parts = cmd.split(/\s+/)
    return { tool: 'ssh', target: parts[parts.length - 1] }
  }),

  makeRule(/^scp(?![\w-])/, 'infrastructure', () => ({ tool: 'scp' })),

  makeRule(/^kubectl\b/, 'infrastructure', (_m, cmd) => {
    const parts = cmd.split(/\s+/)
    return { tool: 'kubectl', subcommand: parts[1] ?? null }
  }),

  makeRule(/^(helm|terraform|pulumi)\b/, 'infrastructure', (m, cmd) => {
    const parts = cmd.split(/\s+/)
    return { tool: m[1], subcommand: parts[1] ?? null }
  }),

  makeRule(/^docker\s+(run|compose|ps|stop|start|rm|exec)\b/, 'infrastructure', (_m, cmd) => {
    const parts = cmd.split(/\s+/)
    return { tool: 'docker', subcommand: parts[1] }
  }),

  makeRule(/^(aws|gcloud|az)\b/, 'infrastructure', (m, cmd) => {
    const parts = cmd.split(/\s+/)
    return { tool: m[1], subcommand: parts[1] ?? null }
  }),

  // ─── Database ─────────────────────────────────────────────────────────────
  makeRule(/^(psql|pgcli)\b/, 'database', (m) => ({ tool: m[1] })),
  makeRule(/^(mysql|mycli)\b/, 'database', (m) => ({ tool: m[1] })),
  makeRule(/^sqlite3\b/, 'database', () => ({ tool: 'sqlite3' })),
  makeRule(/^(mongosh|mongo)\b/, 'database', (m) => ({ tool: m[1] })),
  makeRule(/^redis-cli\b/, 'database', () => ({ tool: 'redis-cli' })),

  // ─── npx ─────────────────────────────────────────────────────────────────
  makeRule(/^npx\s+(jest|vitest|mocha|ava|tap)\b/, 'testing', (_m, cmd) => ({
    tool: cmd.split(/\s+/)[1],
  })),
  makeRule(/^(?:npx\s+)?tsc\b/, 'building', () => ({ tool: 'tsc' })),
  makeRule(/^npx\s+(eslint|tslint|biome)\b/, 'linting', (_m, cmd) => ({
    tool: cmd.split(/\s+/)[1],
  })),
  makeRule(/^npx\s+(prettier|dprint)\b/, 'linting', (_m, cmd) => ({
    tool: cmd.split(/\s+/)[1],
  })),
  makeRule(/^npx\s+\S+/, 'running', (_m, cmd) => ({
    tool: cmd.split(/\s+/)[1],
  })),

  // ─── Scripts ──────────────────────────────────────────────────────────────
  makeRule(/^(bash|sh|zsh|fish)\s+\S+/, 'running', (match) => ({ shell: match[1] })),
  // A PowerShell script or command run from PowerShell; a POSIX shell may have a `pwsh` too, so only its own dialect
  inPowerShell(makeRule(/^(pwsh|powershell)\s+\S+/i, 'running', (match) => ({ shell: match[1].toLowerCase() }))),
  makeRule(/^node\s+\S+\.(?:js|mjs|cjs)\b/, 'running', () => ({ runtime: 'node' })),
  // Any other `node …` (`node --version`, a bare `node`): `node -e` is a read, which the read-only rule decides first
  makeRule(/^node(?![\w-])/, 'running', () => ({ runtime: 'node' })),
  makeRule(/^python3?\s+\S+\.py\b/, 'running', () => ({ runtime: 'python' })),

  // ─── Linting / code quality ───────────────────────────────────────────────
  makeRule(/^(eslint|tslint|biome)\b/, 'linting', (match) => ({ tool: match[1] })),
  makeRule(/^(prettier|dprint)\b/, 'linting', (match) => ({ tool: match[1] })),

  // ─── generic run scripts ──────────────────────────────────────────────────
  genericRule(
    makeRule(/^npm\s+run\s+\S+/, 'running', (_m, cmd) => ({
      tool: 'npm',
      script: cmd.split(/\s+/)[2],
    }))
  ),

  genericRule(
    makeRule(/^bun\s+run\s+\S+/, 'running', (_m, cmd) => ({
      tool: 'bun',
      script: cmd.split(/\s+/)[2],
    }))
  ),

  // ─── File operations ──────────────────────────────────────────────────────
  makeRule(/^(cp|rsync)\b/, 'files', (match) => ({ tool: match[1] })),
  makeRule(/^(mv)\b/, 'files', () => ({ tool: 'mv' })),
  makeRule(/^(rm|rmdir)\b/, 'files', (match) => ({ tool: match[1] })),
  makeRule(/^(mkdir|touch|ln)\b/, 'files', (match) => ({ tool: match[1] })),
  makeRule(/^(chmod|chown|chgrp)\b/, 'files', (match) => ({ tool: match[1] })),
  // PowerShell: the cmdlets' names are unambiguous, so any dialect; the aliases and the old Windows tools (`del`, `copy`,
  // `move`, `md`, `ren`…) are ordinary words elsewhere
  makeRule(POWERSHELL_FILE_CMDLETS, 'files', (match) => ({ tool: match[1].toLowerCase() })),
  inPowerShell(makeRule(POWERSHELL_FILE_ALIASES, 'files', (match) => ({ tool: match[1].toLowerCase() }))),

  // ─── Environment ──────────────────────────────────────────────────────────
  makeRule(/^export\s+\w+=/, 'files', (_m, cmd) => {
    const varName = cmd.match(/^export\s+(\w+)=/)?.[1] ?? null
    return { variable: varName }
  }),
  makeRule(/^source\s+/, 'files', () => ({})),
  inPowerShell(makeRule(/^\$env:(\w+)\s*=/i, 'files', (match) => ({ variable: match[1] }))),
]

function aiToolRules(): Rule[] {
  return loadAIToolRegistry().flatMap((entry) => {
    try {
      return [makeRule(new RegExp(entry.pattern), 'ai_session', () => ({ tool: entry.tool }))]
    } catch {
      debugLog('registry', `Skipping tool "${entry.tool}" — invalid pattern: ${entry.pattern}`)
      return []
    }
  })
}

// Built on first use, not at import: the AI-tool registry is read from disk, and importing this module
// (via capture, or the database's migrations) shouldn't read it
let activeRules: Rule[] | null = null

function getRules(): Rule[] {
  activeRules ??= [...BASE_RULES, ...aiToolRules()]
  return activeRules
}

function matchRules(command: string, context: RuleContext): NormalizedEvent {
  // git's own options (`-C <dir>`, `-c k=v`, `--work-tree=…`) are dropped, so the rules see `git <subcommand> …`, and so
  // are npx's boolean flags, so they see `npx <tool> …`
  const typedName = withoutExecutableSuffix(command.trim(), context.dialect)
  const flattened = withoutNpxBooleanFlags(withoutGitGlobalOptions(typedName, context.dialect).replace(/\s+/g, ' '))
  for (const rule of getRules()) {
    const result = rule.match(flattened, context)
    if (result) return result
  }
  return UNCLASSIFIED
}

/**
 * Classifies a captured command — compound ones by their most telling step (see `./compound`). `matchedStep` says
 * which step that was, as written, so capture can tell which repo a `git -C …` step worked in.
 */
export function normalizeCommand(command: string, options: NormalizeOptions = {}): NormalizedEvent {
  const { generic: _generic, ...event } = classifyWith(command, {
    resolver: options.resolver,
    dialect: options.dialect,
    state: INITIAL_RESOLUTION,
  })
  return event
}

export interface NormalizeOptions {
  /**
   * Reads the scripts of the project the command ran in (WOR-202): a generic step that runs one, such as `npm run lint`, is
   * then filed by what the script does. Without it nothing is read and the result is what the rules alone say, as for a
   * stored command.
   */
  resolver?: ScriptResolver
  /**
   * The shell that wrote the command: POSIX unless said otherwise. A PowerShell command is split by its own rules and,
   * until it has readers of its own (WOR-232), is never read-only and has no commit message read from it.
   */
  dialect?: ShellDialect
}

/**
 * A step of a script's body, which npm runs with `node_modules/.bin` on the path: `mocha` there is what `npx mocha` is
 * anywhere else. A step no rule knows as written is tried that way, and the result is used only when it is a category a
 * script may refine a step into, so an unknown tool never becomes the generic `npx` run.
 */
function matchScriptStep(simple: string, context: RuleContext): NormalizedEvent {
  const event = matchRules(simple, context)
  if (event.category !== UNCLASSIFIED.category) return event
  const asNpx = matchRules(`npx ${simple}`, { ...context, raw: `npx ${context.raw}` })
  return REFINED_CATEGORIES.has(asNpx.category) ? asNpx : event
}

interface ClassifyOptions {
  resolver?: ScriptResolver
  dialect?: ShellDialect
  state: ResolutionState
  /** The command is the body of a package script, whose steps may name tools the way `node_modules/.bin` does */
  isScriptBody?: boolean
}

function classifyWith(
  command: string,
  { resolver, dialect = DEFAULT_DIALECT, state, isScriptBody = false }: ClassifyOptions
): NormalizedEvent {
  // A command that changes folder first may not have run where the hook says, so no project file is read for it
  // A package script is looked up the way POSIX shells run it; a PowerShell command reads no project file
  const activeResolver =
    resolver !== undefined && !isPowerShell(dialect) && !movesDirectory(command) ? resolver : undefined
  const refine = activeResolver
    ? (event: NormalizedEvent, simpleCommand: string) =>
        refineStep(event, simpleCommand, {
          resolver: activeResolver,
          dialect,
          state,
          classifyBody: (body, nextState) =>
            classifyWith(body, { resolver, dialect, state: nextState, isScriptBody: true }),
        })
    : undefined
  const match = isScriptBody ? matchScriptStep : matchRules
  return classifyCompound(command, (simple, raw) => match(simple, { raw, original: command, dialect }), refine, dialect)
}
