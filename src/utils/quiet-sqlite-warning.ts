// Node prints "SQLite is an experimental feature" the first time node:sqlite loads. The shebang flag that hides it
// is ignored by npm's Windows `.cmd`/`.ps1` shims, so it is filtered here, before the CLI loads. This file imports
// nothing: it has to run before anything that reaches node:sqlite.

const SQLITE_WARNING_PREFIX = 'SQLite'
const EXPERIMENTAL_WARNING = 'ExperimentalWarning'

function warningType(rest: unknown[]): unknown {
  const [typeOrOptions] = rest
  return typeof typeOrOptions === 'object' && typeOrOptions !== null
    ? (typeOrOptions as { type?: unknown }).type
    : typeOrOptions
}

function isSqliteExperimentalWarning(warning: unknown, rest: unknown[]): boolean {
  const message = warning instanceof Error ? warning.message : String(warning)
  const type = warning instanceof Error ? warning.name : warningType(rest)
  return type === EXPERIMENTAL_WARNING && message.startsWith(SQLITE_WARNING_PREFIX)
}

type EmitWarning = (warning: unknown, ...warningArguments: unknown[]) => void
type FilteredEmitWarning = EmitWarning & { isQuietSqliteWarning?: true }

const emitWarning = process.emitWarning as FilteredEmitWarning

// A `warning` event listener can't stop the default printing, so the emit itself is wrapped. Only this one warning
// is dropped; every other goes to the original function unchanged. Evaluated twice, it wraps once.
if (!emitWarning.isQuietSqliteWarning) {
  const quietSqliteWarning: FilteredEmitWarning = (warning, ...warningArguments) => {
    if (isSqliteExperimentalWarning(warning, warningArguments)) return
    emitWarning.call(process, warning, ...warningArguments)
  }
  quietSqliteWarning.isQuietSqliteWarning = true
  process.emitWarning = quietSqliteWarning as typeof process.emitWarning
}
