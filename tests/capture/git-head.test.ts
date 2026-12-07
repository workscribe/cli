import { describe, it, expect } from 'vitest'
import { branchFromHead } from '../../src/capture/git-head'

const SHA1 = '8cb853d1f0e3c6b9a7d2e4f5a6b7c8d9e0f1a2b3'
const SHA256 = SHA1 + '0123456789abcdef01234567'

describe('branchFromHead', () => {
  it('reads the branch HEAD points to', () => {
    expect(branchFromHead('ref: refs/heads/main\n')).toBe('main')
  })

  it('keeps the slashes of a branch name', () => {
    expect(branchFromHead('ref: refs/heads/feat/WOR-225-git-calls\n')).toBe('feat/WOR-225-git-calls')
  })

  it('reads a CRLF line ending', () => {
    expect(branchFromHead('ref: refs/heads/main\r\n')).toBe('main')
  })

  it.each([
    ['a SHA-1 object name', SHA1],
    ['a SHA-256 object name', SHA256],
  ])('reads %s as a detached HEAD', (_name, objectName) => {
    expect(branchFromHead(`${objectName}\n`)).toBeNull()
  })

  it("can't tell for a reftable repo's placeholder", () => {
    expect(branchFromHead('ref: refs/heads/.invalid\n')).toBeUndefined()
  })

  it.each([
    ['empty', ''],
    ['garbage', 'not a head'],
    ['a reference outside the branches', 'ref: refs/remotes/origin/main\n'],
    ['a short object name', 'abc123\n'],
    ['an object name with extra text', `${SHA1} extra\n`],
  ])("can't tell for %s", (_name, content) => {
    expect(branchFromHead(content)).toBeUndefined()
  })
})
