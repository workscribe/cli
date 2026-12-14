import { spawnSync } from 'child_process'
import { gitOutput } from './git-run'

const GIT_TIMEOUT_MS = 3000
const MS_PER_SECOND = 1000
// Reflog times are whole seconds. A second before the start keeps a commit made in the same second the session began
// (`git commit -m x && claude`); anything earlier is left out.
const START_MARGIN_MS = MS_PER_SECOND
// What `--git-before` holds: an object name, as `git rev-parse HEAD` prints it. Anything else could be read by git as an
// option (`--output=…`), so it's never passed on.
const REVISION_OBJECT_NAME = /^[0-9a-f]{4,64}$/i
// What git prints, exit 0, when a `HEAD@{time}` falls before the reflog's first entry: it then answers with that entry
const REFLOG_TOO_SHORT = 'only goes back to'
// git translates its warnings; the check above only works on the untranslated text
const UNTRANSLATED_GIT = { LC_ALL: 'C', LANGUAGE: 'C' }

/**
 * Returns commit subject lines for all commits made between `sha` and HEAD.
 * Returns an empty array if sha isn't an object name, HEAD hasn't moved, or git fails.
 */
export function getCommitsSince(sha: string, cwd: string): string[] {
  if (!REVISION_OBJECT_NAME.test(sha)) return []
  const output = gitOutput(['log', `${sha}..HEAD`, '--format=%s'], cwd, GIT_TIMEOUT_MS)
  return output?.split(/\r?\n/).filter(Boolean) ?? []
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
  return result.stdout.split(/\r?\n/).filter(Boolean)
}

/** The subject of the commit `HEAD` points to, or null when git can't say (no repo, no commits, too slow). */
export function latestCommitSubject(cwd: string): string | null {
  return gitOutput(['log', '-1', '--format=%s'], cwd, GIT_TIMEOUT_MS)
}
