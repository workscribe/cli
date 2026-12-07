import { execSync, spawnSync } from 'child_process'

const GIT_TIMEOUT_MS = 3000
const MS_PER_SECOND = 1000
// Reflog times are whole seconds. A second before the start keeps a commit made in the same second the session began
// (`git commit -m x && claude`); anything earlier is left out.
const START_MARGIN_MS = MS_PER_SECOND
// What git prints, exit 0, when a `HEAD@{time}` falls before the reflog's first entry: it then answers with that entry
const REFLOG_TOO_SHORT = 'only goes back to'
// git translates its warnings; the check above only works on the untranslated text
const UNTRANSLATED_GIT = { LC_ALL: 'C', LANGUAGE: 'C' }

/**
 * Returns commit subject lines for all commits made between `sha` and HEAD.
 * Returns an empty array if sha is empty, HEAD hasn't moved, or git fails.
 */
export function getCommitsSince(sha: string, cwd: string): string[] {
  if (!sha) return []
  try {
    const out = execSync(`git log ${sha}..HEAD --format=%s`, { cwd, timeout: GIT_TIMEOUT_MS }).toString().trim()
    return out ? out.split('\n').filter(Boolean) : []
  } catch {
    return []
  }
}

/** A time as git reads it inside `HEAD@{…}`: UTC, to the second. */
function gitTime(time: Date): string {
  return `${time.toISOString().slice(0, 19).replace('T', ' ')} +0000`
}

function floorToSecond(time: Date): Date {
  return new Date(Math.floor(time.getTime() / MS_PER_SECOND) * MS_PER_SECOND)
}

function ceilToSecond(time: Date): Date {
  return new Date(Math.ceil(time.getTime() / MS_PER_SECOND) * MS_PER_SECOND)
}

/**
 * The subjects of the commits HEAD moved through between `start` and `end`, read from git's reflog: what an AI
 * session run in the terminal committed, without the hook asking git before every command. Empty — never a guess —
 * when git fails or times out, the repo keeps no reflog, or the reflog doesn't reach back to `start`. That includes a
 * repo created during the session: its reflog starts after `start`, and listing "everything since the first entry"
 * would also list commits from before the session, so it lists none (an accepted gap, unlike `--git-before`).
 */
export function getCommitsDuring({ start, end }: { start: Date; end: Date }, cwd: string): string[] {
  const from = gitTime(new Date(floorToSecond(start).getTime() - START_MARGIN_MS))
  const to = gitTime(ceilToSecond(end))
  const result = spawnSync('git', ['log', '--format=%s', `HEAD@{${from}}..HEAD@{${to}}`], {
    cwd,
    timeout: GIT_TIMEOUT_MS,
    encoding: 'utf-8',
    env: { ...process.env, ...UNTRANSLATED_GIT },
  })
  if (result.error || result.status !== 0 || (result.stderr ?? '').includes(REFLOG_TOO_SHORT)) return []
  return result.stdout.split('\n').filter(Boolean)
}

/** The subject of the commit `HEAD` points to, or null when git can't say (no repo, no commits, too slow). */
export function latestCommitSubject(cwd: string): string | null {
  try {
    const subject = execSync('git log -1 --format=%s', { cwd, timeout: GIT_TIMEOUT_MS }).toString().trim()
    return subject === '' ? null : subject
  } catch {
    return null
  }
}
