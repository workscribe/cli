import { describe, it, expect } from 'vitest'
import { effectiveDirectory } from '../../src/normalize/git-directory'

describe('effectiveDirectory', () => {
  const at = (matchedStep: string) => effectiveDirectory({ matchedStep, cwd: '/r/api', platform: 'linux' })

  it.each([
    ['git -C /other commit -m x', '/other'],
    ['git -C "/a b" commit -m x', '/a b'],
    ['git -C .. -C web commit -m x', '/r/web'],
    ['git --work-tree=/w commit -m x', '/w'],
    ['git -C web --work-tree=other commit -m x', '/r/api/web/other'],
    ['git --git-dir=/s/repo/.git commit -m x', '/s/repo'],
    ['git -C ~/x commit -m x', '/r/api'],
    ['git --work-tree=$HOME/x commit -m x', '/r/api'],
    ['git commit -m x', '/r/api'],
    ['npm test', '/r/api'],
  ])('%s → %s', (step, expected) => {
    expect(at(step)).toBe(expected)
  })

  it("never follows a `cd` — every source's cwd is already where the shell ended up", () => {
    // The matched step is the commit; the cd before it is shell glue, already reflected in cwd
    expect(effectiveDirectory({ matchedStep: 'git commit -m y', cwd: '/r/web', platform: 'linux' })).toBe('/r/web')
  })
})

describe('effectiveDirectory and the dialect', () => {
  it('reads `git.exe -C` in PowerShell only, as the rules do', () => {
    expect(
      effectiveDirectory({
        matchedStep: 'git.exe -C ../web status',
        cwd: '/work/app',
        dialect: 'pwsh',
        platform: 'linux',
      })
    ).toBe('/work/web')
    expect(effectiveDirectory({ matchedStep: 'git.exe -C ../web status', cwd: '/work/app', platform: 'linux' })).toBe(
      '/work/app'
    )
  })
})
