import path from 'path'
import fs from 'fs'
import type { WorkscribeConfig } from '../config'
import { formatRepoName, parseOwnerAndRepo, type RemoteRepo } from './repo-name'
import { projectIdentity, withoutCredentials, type ProjectIdentity } from './project-identity'
import { gitOutput } from './git-run'
import { branchFromHead } from './git-head'
import { lookupByPath } from '../utils/path-key'

/** Everything known about the repo at a path — `root` and `remote` let `context` find the other name form too. */
export interface RepoContext {
  repoName: string | null
  branch: string | null
  root: string | null
  /** The `origin` remote, set only when `repoName` came from it (not an override, package.json or the folder) */
  remote: RemoteRepo | null
  /** The project the repo belongs to, however it's named — null outside a repo */
  project: ProjectIdentity | null
}

/** What git says about a folder: gone, not in a repo, or the repo's root, git folder and `origin` remote. */
export type DirectoryProbe =
  | { outcome: 'missing' | 'not-a-repo' }
  | { outcome: 'repo'; root: string; commonDir: string | null; remoteUrl: string | null }

/** The settings that decide what a repo is called. */
export type RepoNamingConfig = Pick<WorkscribeConfig, 'projects' | 'git'>

const NOT_A_REPO: RepoContext = { repoName: null, branch: null, root: null, remote: null, project: null }

/** The `origin` remote, never with a credential in it — the backfill stores it */
function remoteUrlOf(root: string): string | null {
  const url = gitOutput(['remote', 'get-url', 'origin'], root)
  return url === null ? null : withoutCredentials(url)
}

/** What one `git rev-parse` says about a folder in a work tree. */
interface RepoFacts {
  root: string
  /** The shared git folder as git printed it: relative to the folder asked about, from a subfolder */
  commonDir: string
  /** This work tree's own git folder (a linked worktree's is under the shared one), absolute */
  gitDir: string
}

const REPO_FACT_LINES = 3

/** The facts one at a time, so a newline in a path can't blur where one ends and the next begins. */
function repoFactsOneByOne(directory: string): RepoFacts | null {
  const root = gitOutput(['rev-parse', '--show-toplevel'], directory)
  const commonDir = gitOutput(['rev-parse', '--git-common-dir'], directory)
  const gitDir = gitOutput(['rev-parse', '--git-dir'], directory)
  if (root === null || commonDir === null || gitDir === null) return null
  return { root, commonDir, gitDir: path.resolve(directory, gitDir) }
}

/**
 * The root, the shared git folder and this work tree's git folder, in one call. It asks for no commit, so a repo with
 * nothing committed yet answers too. Null outside a work tree: not a repo, or a bare one. Paths come out one per line,
 * so when git answers with other than three lines a path has a newline in it, and the facts are asked one by one.
 */
function repoFacts(directory: string): RepoFacts | null {
  const output = gitOutput(['rev-parse', '--show-toplevel', '--git-common-dir', '--git-dir'], directory)
  if (output === null) return null
  const lines = output.split(/\r?\n/)
  if (lines.length !== REPO_FACT_LINES) return repoFactsOneByOne(directory)
  const [root, commonDir, gitDir] = lines
  return { root, commonDir, gitDir: path.resolve(directory, gitDir) }
}

/** The git folder every worktree of the repo shares, resolved, so two paths to one repo give one answer. */
function resolveCommonDir(directory: string, printed: string): string {
  const absolute = path.resolve(directory, printed)
  try {
    return fs.realpathSync(absolute)
  } catch {
    return absolute
  }
}

/** The repo's identity — the git folder is only looked at when there's no usable remote. */
function identityOf(directory: string, facts: RepoFacts, remoteUrl: string | null): ProjectIdentity | null {
  return (
    projectIdentity({ remoteUrl, commonDir: null }) ??
    projectIdentity({ remoteUrl, commonDir: resolveCommonDir(directory, facts.commonDir) })
  )
}

function nameFromPackageJson(root: string): string | null {
  try {
    const raw = fs.readFileSync(path.join(root, 'package.json'), 'utf-8')
    const pkg = JSON.parse(raw) as { name?: string }
    if (!pkg.name) return null
    return pkg.name.replace(/^@[^/]+\//, '')
  } catch {
    return null
  }
}

/**
 * The branch checked out, or null when detached. Read from the HEAD file, which costs no process; git is asked only
 * when the file doesn't say plainly (a reftable repo) or can't be read.
 */
function currentBranch(cwd: string, gitDir: string): string | null {
  try {
    const branch = branchFromHead(fs.readFileSync(path.join(gitDir, 'HEAD'), 'utf-8'))
    if (branch !== undefined) return branch
  } catch {
    // Unreadable: git knows
  }
  return gitOutput(['branch', '--show-current'], cwd)
}

/** The repo's name, and the remote it came from — set only when the name did come from the remote. */
function nameRepo(repo: {
  root: string
  nameOverride: string | null
  remoteUrl: string | null
  qualifyRepoName: boolean
}): Pick<RepoContext, 'repoName' | 'remote'> {
  const { root, nameOverride, remoteUrl, qualifyRepoName } = repo
  if (nameOverride !== null) return { repoName: nameOverride, remote: null }
  const remote = remoteUrl === null ? null : parseOwnerAndRepo(remoteUrl)
  if (remote) return { repoName: formatRepoName(remote, qualifyRepoName), remote }
  return { repoName: nameFromPackageJson(root) ?? path.basename(root), remote: null }
}

/**
 * The repo at `cwd`, named the way the config says: the `projects.<cwd>` override, else the `origin` remote in the
 * `git.qualifyRepoName` form, else package.json or the folder. Everything that stores or looks up a repo name uses
 * this, so shell, IDE, notes and `context` always agree.
 */
export function getRepoContext(cwd: string, config: RepoNamingConfig): RepoContext {
  const facts = repoFacts(cwd)
  if (facts === null) return NOT_A_REPO
  const { root } = facts
  // Read even when an override names the repo: the name may come from config, the identity never does
  const remoteUrl = remoteUrlOf(root)
  const naming = nameRepo({
    root,
    nameOverride: lookupByPath(config.projects, cwd) ?? null,
    remoteUrl,
    qualifyRepoName: config.git.qualifyRepoName,
  })
  return { ...naming, branch: currentBranch(cwd, facts.gitDir), root, project: identityOf(cwd, facts, remoteUrl) }
}

/** What git says about a folder now — the backfill job asks once per folder and keeps the answer. */
export function probeDirectory(directory: string): DirectoryProbe {
  if (!fs.existsSync(directory)) return { outcome: 'missing' }
  // A bare repo or a path inside `.git` has no work tree, so it isn't a repo here — as for capture
  const facts = repoFacts(directory)
  if (facts === null) return { outcome: 'not-a-repo' }
  const { root, commonDir } = facts
  return {
    outcome: 'repo',
    root,
    commonDir: resolveCommonDir(directory, commonDir),
    remoteUrl: remoteUrlOf(root),
  }
}
