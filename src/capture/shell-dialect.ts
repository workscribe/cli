// Which shell wrote a captured command. The scanners that find quotes, escapes and step boundaries follow its rules: in
// PowerShell a backtick escapes and `\` is an ordinary character (a Windows path), where in a POSIX shell it is the reverse.

export type ShellDialect = 'posix' | 'pwsh'

export const POWERSHELL_DIALECT: ShellDialect = 'pwsh'

/** What every caller meant before dialects existed, and still means unless it says otherwise. */
export const DEFAULT_DIALECT: ShellDialect = 'posix'

export function isPowerShell(dialect: ShellDialect): boolean {
  return dialect === POWERSHELL_DIALECT
}
