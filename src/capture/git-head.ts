// What a repo's HEAD file says about the branch, without asking git (pure). Only a plain answer is trusted: anything
// else returns undefined and the caller asks git, so an odd repo gets git's answer rather than a guess.

const BRANCH_REFERENCE = /^ref: refs\/heads\/(.+)$/
// A SHA-1 or SHA-256 object name: HEAD holds one when it's detached
const OBJECT_NAME = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/i
// What a reftable repo keeps in HEAD (`ref: refs/heads/.invalid`): the real value lives in the ref storage
const REFTABLE_PLACEHOLDER = '.invalid'

/**
 * The branch HEAD points to, `null` when it's detached, or `undefined` when the file doesn't say plainly (a
 * reftable repo, or something unreadable).
 */
export function branchFromHead(content: string): string | null | undefined {
  const line = content.trim()
  const branch = BRANCH_REFERENCE.exec(line)?.[1]
  if (branch !== undefined) return branch === REFTABLE_PLACEHOLDER ? undefined : branch
  return OBJECT_NAME.test(line) ? null : undefined
}
