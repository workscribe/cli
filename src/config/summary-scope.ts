// What `summary` shows by default (WOR-198): the work of the directory you are in, or the whole day. Pure.

export const SUMMARY_SCOPE_KEY = 'summary.scope'
export const SUMMARY_SCOPES = ['cwd', 'all'] as const
export type SummaryScope = (typeof SUMMARY_SCOPES)[number]

export function isSummaryScope(value: string): value is SummaryScope {
  return (SUMMARY_SCOPES as readonly string[]).includes(value)
}
