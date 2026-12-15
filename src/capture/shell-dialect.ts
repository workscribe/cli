// Which shell wrote a captured command. The scanners that find quotes, escapes and step boundaries follow its rules: in
// PowerShell a backtick escapes and `\` is an ordinary character (a Windows path), where in a POSIX shell it is the reverse.

export type ShellDialect = 'posix' | 'pwsh'

export const POWERSHELL_DIALECT: ShellDialect = 'pwsh'

/** What every caller meant before dialects existed, and still means unless it says otherwise. */
export const DEFAULT_DIALECT: ShellDialect = 'posix'

export function isPowerShell(dialect: ShellDialect): boolean {
  return dialect === POWERSHELL_DIALECT
}

export const DIALECT_KEY = 'dialect'

/**
 * The dialect a stored row was captured in, from its `metadata` text: `pwsh` only when the row says so, `posix` for a row
 * with no key, corrupt metadata or any other value — every row stored before dialects existed, so none changes. A leaf
 * on purpose (no imports from `summary/`): the data jobs and the readers share it.
 */
export function dialectOfMetadata(rawMetadata: string | null | undefined): ShellDialect {
  if (!rawMetadata) return DEFAULT_DIALECT
  try {
    const parsed: unknown = JSON.parse(rawMetadata)
    const value =
      typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>)[DIALECT_KEY] : undefined
    return value === POWERSHELL_DIALECT ? POWERSHELL_DIALECT : DEFAULT_DIALECT
  } catch {
    return DEFAULT_DIALECT
  }
}

/** What `captureCommand` adds to a row's metadata so every reader finds its dialect again; nothing for posix. */
export function dialectMetadata(dialect: ShellDialect): { dialect?: ShellDialect } {
  return isPowerShell(dialect) ? { [DIALECT_KEY]: dialect } : {}
}

/** A row's parsed metadata without its dialect: the dialect says how to read the row and is not something to tell. */
export function withoutDialect(metadata: Record<string, unknown>): Record<string, unknown> {
  const { [DIALECT_KEY]: _dialect, ...rest } = metadata
  return rest
}
