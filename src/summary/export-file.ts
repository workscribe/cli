// What `export` calls its file and titles it (WOR-199): the day, and for a scoped day the scope too, so an export of one
// project never replaces the whole day's. Pure. A scope is named by its label; no label is the whole day.

const NO_SLUG = 'scope'
const MAX_SLUG_LENGTH = 60

/** The label as part of a file name: lowercase letters and digits of any alphabet, anything else between them one dash. */
function slugOf(label: string): string {
  const slug = label
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .slice(0, MAX_SLUG_LENGTH)
    .replace(/^-+|-+$/g, '')
  return slug === '' ? NO_SLUG : slug
}

/**
 * `workscribe-<date>.md`, with the scope's slug after the date when the day is scoped. Two scopes can share a slug
 * (`acme/api`, `acme-api`), so `attempt` 2, 3, … gives the next name to try (`…-acme-api-2.md`).
 */
export function exportFileName(date: string, scopeLabel?: string, attempt = 1): string {
  const parts = [
    date,
    ...(scopeLabel === undefined ? [] : [slugOf(scopeLabel)]),
    ...(attempt > 1 ? [String(attempt)] : []),
  ]
  return `workscribe-${parts.join('-')}.md`
}

/** `# Work Summary — <date>`, with the scope in parentheses when the day is scoped. */
export function exportTitle(date: string, scopeLabel?: string): string {
  return scopeLabel === undefined ? `# Work Summary — ${date}` : `# Work Summary — ${date} (${scopeLabel})`
}
