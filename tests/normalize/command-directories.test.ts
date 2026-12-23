import { describe, it, expect } from 'vitest'
import { directoriesOfCommand } from '../../src/normalize/command-directories'

const HOME = '/Users/dev'
const directories = (command: string) => directoriesOfCommand({ command, home: HOME, platform: 'linux' })

describe('directoriesOfCommand: the folders a command ran in', () => {
  it('has none for a command that never changes folder', () => {
    expect(directories('npm test')).toEqual([])
    expect(directories('git status')).toEqual([])
  })

  it('follows a cd to an absolute path, whatever joins it to the command', () => {
    expect(directories('cd /Users/dev/api && npm test')).toEqual(['/Users/dev/api'])
    expect(directories('cd /Users/dev/api; npm test')).toEqual(['/Users/dev/api'])
    expect(directories('cd /Users/dev/api || exit 1; npm test')).toEqual(['/Users/dev/api'])
  })

  it('follows a quoted path and the options a cd can take', () => {
    expect(directories('cd "/Users/dev/my api" && ls')).toEqual(['/Users/dev/my api'])
    expect(directories("cd -P '/Users/dev/api' && ls")).toEqual(['/Users/dev/api'])
    expect(directories('cd -- /Users/dev/api && ls')).toEqual(['/Users/dev/api'])
  })

  it('reads ~ as the home folder', () => {
    expect(directories('cd ~/sandbox/api && npm test')).toEqual(['/Users/dev/sandbox/api'])
    expect(directories('cd ~ && ls')).toEqual(['/Users/dev'])
  })

  it('follows the cd inside a group or after a leading setting', () => {
    expect(directories('(cd /Users/dev/api && make)')).toEqual(['/Users/dev/api'])
    expect(directories('set -e; cd /Users/dev/api && make')).toEqual(['/Users/dev/api'])
  })

  it('lists every folder in the order the command visited them', () => {
    expect(directories('cd /Users/dev/api && make && cd /Users/dev/web && make')).toEqual([
      '/Users/dev/api',
      '/Users/dev/web',
    ])
  })

  it('follows the -C of a git command, and its chain, relative to the one before', () => {
    expect(directories('git -C /Users/dev/api status')).toEqual(['/Users/dev/api'])
    expect(directories('git -C /Users/dev -C api status')).toEqual(['/Users/dev/api'])
    expect(directories('git -C ~/api log --oneline')).toEqual(['/Users/dev/api'])
  })

  it('follows an absolute --work-tree', () => {
    expect(directories('git --work-tree=/Users/dev/api status')).toEqual(['/Users/dev/api'])
  })

  it('gives null for a change of folder it cannot follow', () => {
    expect(directories('cd api && npm test')).toBeNull()
    expect(directories('cd ../api && npm test')).toBeNull()
    expect(directories('cd $REPO && npm test')).toBeNull()
    expect(directories('cd "$(git rev-parse --show-toplevel)" && npm test')).toBeNull()
    expect(directories('cd - && npm test')).toBeNull()
    expect(directories('cd && ls')).toBeNull()
    expect(directories('cd ~other/api && ls')).toBeNull()
    expect(directories('cd /Users/dev/* && ls')).toBeNull()
    expect(directories('git -C ../web status')).toBeNull()
    expect(directories('git --work-tree=web status')).toBeNull()
  })

  it('gives null when git is pointed at another repo than the folder, by --git-dir or the environment', () => {
    expect(directories('cd /Users/dev/a && git --git-dir=/Users/dev/b/.git log')).toBeNull()
    expect(directories('git --git-dir /Users/dev/b/.git log')).toBeNull()
    expect(directories('cd /Users/dev/a && GIT_DIR=/Users/dev/b/.git git log')).toBeNull()
    expect(directories('cd /Users/dev/a && GIT_WORK_TREE=/Users/dev/b git status')).toBeNull()
  })

  it('still follows a git command run with an unrelated variable set', () => {
    expect(directories('cd /Users/dev/a && GIT_PAGER=cat git log')).toEqual(['/Users/dev/a'])
  })

  it('gives null when the shell goes somewhere by a command it does not follow', () => {
    expect(directories('cd /Users/dev/a && pushd /Users/dev/b && make')).toBeNull()
    expect(directories('cd /Users/dev/a && popd')).toBeNull()
    expect(directories('builtin cd /Users/dev/a && make')).toBeNull()
    expect(directories('command cd /Users/dev/a && make')).toBeNull()
  })

  it('reads ~ in a later -C of a chain, which is not relative to the one before', () => {
    expect(directories('git -C /Users/dev/a -C ~/b status')).toEqual(['/Users/dev/b'])
    expect(directories('git -C /Users/dev/a -C ~other/b status')).toBeNull()
  })

  it('is not fooled by a path that only appears as text', () => {
    expect(directories('echo "cd /Users/dev/api"')).toEqual([])
    expect(directories('grep -rn "git -C /Users/dev/api" src')).toEqual([])
  })

  it('ignores a path that is only an argument, however absolute', () => {
    expect(directories('cat /Users/dev/api/README.md')).toEqual([])
    expect(directories('npm --prefix /Users/dev/api test')).toEqual([])
  })
})

describe('directoriesOfCommand: Windows paths', () => {
  const windows = (command: string) => directoriesOfCommand({ command, home: 'C:\\Users\\dev', platform: 'win32' })

  it('follows a cd to a drive path, in either slash', () => {
    expect(windows('cd C:/Users/dev/api && npm test')).toEqual(['C:\\Users\\dev\\api'])
  })
})
