import { describe, it, expect } from 'vitest'
import { fileOperationsOf } from '../../src/normalize/file-operations'

const HOME = '/Users/dev'
const CWD = '/Users/dev/api'
const operations = (command: string, isDirectory: (path: string) => boolean = () => false) =>
  fileOperationsOf({ command, cwd: CWD, home: HOME, isDirectory, platform: 'linux' })

describe('fileOperationsOf: what a command shows it did to a file', () => {
  describe('rm', () => {
    it('deletes each literal path it names, absolute or relative to where it ran', () => {
      expect(operations('rm a.ts src/b.ts')).toEqual([
        { action: 'delete', path: '/Users/dev/api/a.ts' },
        { action: 'delete', path: '/Users/dev/api/src/b.ts' },
      ])
      expect(operations('rm /Users/dev/api/c.ts ~/notes.txt')).toEqual([
        { action: 'delete', path: '/Users/dev/api/c.ts' },
        { action: 'delete', path: '/Users/dev/notes.txt' },
      ])
    })

    it('reads a quoted path, and what follows a -- as a path', () => {
      expect(operations('rm "my file.ts"')).toEqual([{ action: 'delete', path: '/Users/dev/api/my file.ts' }])
      expect(operations('rm -- -odd-name')).toEqual([{ action: 'delete', path: '/Users/dev/api/-odd-name' }])
    })

    it('accepts -v, which changes nothing about what was removed', () => {
      expect(operations('rm -v a.ts')).toEqual([{ action: 'delete', path: '/Users/dev/api/a.ts' }])
    })

    it.each([
      ['-f hides whether the file was there', 'rm -f a.ts'],
      ['-r hides whether the path was a directory', 'rm -r build'],
      ['-rf, both', 'rm -rf build'],
      ['-R', 'rm -R build'],
      ['-d removes a directory', 'rm -d empty'],
      ['-i may be declined with exit 0', 'rm -i a.ts'],
      ['--force', 'rm --force a.ts'],
      ['--recursive', 'rm --recursive build'],
    ])('records nothing for a flag that hides what happened: %s', (_why, command) => {
      expect(operations(command)).toEqual([])
    })

    it('records the paths it can read and skips a glob, a variable or a substitution among them', () => {
      expect(operations('rm a.ts *.log $FILE "$(ls)" b.ts')).toEqual([
        { action: 'delete', path: '/Users/dev/api/a.ts' },
        { action: 'delete', path: '/Users/dev/api/b.ts' },
      ])
    })

    it('skips ~user, which is another person’s folder', () => {
      expect(operations('rm ~other/file.txt')).toEqual([])
    })
  })

  describe('mv', () => {
    it('renames a file to the one destination named, and says where it came from', () => {
      expect(operations('mv old.ts new.ts')).toEqual([
        { action: 'rename', path: '/Users/dev/api/new.ts', from: '/Users/dev/api/old.ts' },
      ])
    })

    it.each([
      ['a destination that ends in a slash', 'mv a.ts dir/'],
      ['more than one source', 'mv a.ts b.ts dir'],
      ['no destination', 'mv a.ts'],
      ['-n, which may move nothing', 'mv -n a.ts b.ts'],
      ['-f', 'mv -f a.ts b.ts'],
      ['-i', 'mv -i a.ts b.ts'],
      ['-t, which names the destination first', 'mv -t dir a.ts'],
      ['-T', 'mv -T a b'],
      ['a glob source', 'mv *.ts dir'],
    ])('records nothing for %s', (_why, command) => {
      expect(operations(command)).toEqual([])
    })

    it('records nothing when the destination is a directory: the file may have moved into it, or a directory was renamed', () => {
      const isDirectory = (path: string) => path === '/Users/dev/api/dir'

      expect(operations('mv a.ts dir', isDirectory)).toEqual([])
      expect(operations('mv a.ts other', isDirectory)).toHaveLength(1)
    })
  })

  describe('git rm and git mv', () => {
    it('deletes what git rm names and renames what git mv moves', () => {
      expect(operations('git rm a.ts b.ts')).toEqual([
        { action: 'delete', path: '/Users/dev/api/a.ts' },
        { action: 'delete', path: '/Users/dev/api/b.ts' },
      ])
      expect(operations('git mv old.ts new.ts')).toEqual([
        { action: 'rename', path: '/Users/dev/api/new.ts', from: '/Users/dev/api/old.ts' },
      ])
    })

    it.each([
      ['--cached keeps the file', 'git rm --cached a.ts'],
      ['-r', 'git rm -r dir'],
      ['-f', 'git rm -f a.ts'],
      ['--ignore-unmatch', 'git rm --ignore-unmatch a.ts'],
      ['-n, a dry run', 'git rm -n a.ts'],
      ['-n on mv', 'git mv -n a.ts b.ts'],
      ['-k on mv, which skips what fails', 'git mv -k a.ts b.ts'],
    ])('records nothing for %s', (_why, command) => {
      expect(operations(command)).toEqual([])
    })

    it('follows an absolute -C, and skips a relative path then', () => {
      expect(operations('git -C /Users/dev/web rm /Users/dev/web/a.ts')).toEqual([
        { action: 'delete', path: '/Users/dev/web/a.ts' },
      ])
      expect(operations('git -C /Users/dev/web rm a.ts')).toEqual([])
    })
  })

  describe('what git reads as more than a path', () => {
    it.each([
      ['a pathspec from the repo root', 'git rm :/a.ts'],
      ['an exclusion pathspec', "git rm ':!a.ts'"],
      ['a magic pathspec', "git rm ':(glob)src/*.ts'"],
      ['a pathspec in git mv', 'git mv :/a.ts b.ts'],
    ])('records nothing for %s', (_why, command) => {
      expect(operations(command)).toEqual([])
    })

    it('still records an ordinary path beside one it cannot read', () => {
      expect(operations('git rm a.ts :/b.ts')).toEqual([{ action: 'delete', path: '/Users/dev/api/a.ts' }])
    })
  })

  describe('a ~ the shell would not expand', () => {
    it('is a path for the home folder only when it is not quoted', () => {
      expect(operations('rm ~/notes.txt')).toEqual([{ action: 'delete', path: '/Users/dev/notes.txt' }])
      expect(operations("rm '~/notes.txt'")).toEqual([])
      expect(operations('rm "~/notes.txt"')).toEqual([])
    })

    it('keeps a quoted path that does not start with ~', () => {
      expect(operations("rm 'a ~ b.ts'")).toEqual([{ action: 'delete', path: '/Users/dev/api/a ~ b.ts' }])
    })
  })

  describe('a command with more than one step', () => {
    it('reads each step, in order', () => {
      expect(operations('rm a.ts && mv b.ts c.ts; git rm d.ts')).toEqual([
        { action: 'delete', path: '/Users/dev/api/a.ts' },
        { action: 'rename', path: '/Users/dev/api/c.ts', from: '/Users/dev/api/b.ts' },
        { action: 'delete', path: '/Users/dev/api/d.ts' },
      ])
    })

    it('keeps the first operation on a path named twice', () => {
      expect(operations('rm a.ts; rm a.ts')).toEqual([{ action: 'delete', path: '/Users/dev/api/a.ts' }])
    })

    it('reads a relative path only when no cd could have moved the shell', () => {
      expect(operations('cd src && rm a.ts')).toEqual([])
      expect(operations('cd /Users/dev/web && rm a.ts /Users/dev/web/b.ts')).toEqual([
        { action: 'delete', path: '/Users/dev/web/b.ts' },
      ])
      expect(operations('cd $DIR && rm /Users/dev/api/a.ts')).toEqual([
        { action: 'delete', path: '/Users/dev/api/a.ts' },
      ])
    })
  })

  describe('what a command does not show', () => {
    it.each([
      ['touch', 'touch new.ts'],
      ['a redirect', 'echo hi > new.ts'],
      ['cp', 'cp a.ts b.ts'],
      ['sed -i', "sed -i 's/a/b/' a.ts"],
      ['tee', 'echo hi | tee new.ts'],
      ['a script', 'python3 gen.py'],
      ['npm run build', 'npm run build'],
      ['a path that is only text', 'echo "rm a.ts"'],
      ['grep for rm', 'grep -rn "rm a.ts" src'],
    ])('records nothing for %s: it cannot tell what happened to the file', (_why, command) => {
      expect(operations(command)).toEqual([])
    })
  })
})
