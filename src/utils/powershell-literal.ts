// PowerShell reads these typographic quotes as quote characters too, so inside a single-quoted string each is doubled
const POWERSHELL_QUOTES = /['‘’‚‛]/g

/** `text` as the inside of a single-quoted PowerShell string. A line break would end the file's meaning, so it is refused. */
export function powerShellLiteral(text: string): string {
  if (/[\r\n\0]/.test(text)) throw new Error('A PowerShell hook setting can not hold a line break')
  return text.replace(POWERSHELL_QUOTES, (quote) => quote + quote)
}
