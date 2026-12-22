import { describe, it, expect, onTestFinished } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import {
  currentDirectory,
  pathInsideRoot,
  relativeInside,
  repoPath,
  rootForms,
} from '../../src/utils/working-directory'

/** A real repo folder, `real/api/src`, and a symlink `link` → `real` beside it, in a resolved temp folder. */
function symlinkedRepo(): { realRoot: string; linkedRoot: string } {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'workscribe-cwd-')))
  onTestFinished(() => fs.rmSync(base, { recursive: true, force: true }))
  fs.mkdirSync(path.join(base, 'real', 'api', 'src'), { recursive: true })
  fs.symlinkSync(path.join(base, 'real'), path.join(base, 'link'))
  return { realRoot: path.join(base, 'real', 'api'), linkedRoot: path.join(base, 'link', 'api') }
}

describe('currentDirectory', () => {
  it('is $PWD when it is the same folder through a symlink, as the shell hook stores it', () => {
    const { realRoot, linkedRoot } = symlinkedRepo()
    expect(currentDirectory({ pwd: linkedRoot, cwd: realRoot })).toBe(linkedRoot)
  })

  it('is the resolved folder when $PWD is stale or missing', () => {
    const { realRoot } = symlinkedRepo()
    expect(currentDirectory({ pwd: path.dirname(realRoot), cwd: realRoot })).toBe(realRoot)
    expect(currentDirectory({ pwd: undefined, cwd: realRoot })).toBe(realRoot)
  })

  it('is the resolved folder when $PWD is a relative path', () => {
    const { realRoot } = symlinkedRepo()
    expect(currentDirectory({ pwd: '.', cwd: realRoot })).toBe(realRoot)
  })
})

describe('rootForms', () => {
  it("gives git's resolved root and the root as reached through the symlink", () => {
    const { realRoot, linkedRoot } = symlinkedRepo()
    expect(rootForms(path.join(linkedRoot, 'src'), realRoot)).toEqual([realRoot, linkedRoot])
  })

  it('gives just the root when nothing is symlinked', () => {
    const { realRoot } = symlinkedRepo()
    expect(rootForms(path.join(realRoot, 'src'), realRoot)).toEqual([realRoot])
  })

  it('gives just the root when the folder no longer exists', () => {
    expect(rootForms('/nonexistent/api/src', '/nonexistent/api')).toEqual(['/nonexistent/api'])
  })

  it("covers macOS's /tmp → /private/tmp", () => {
    const tmp = os.tmpdir() // a symlinked path on macOS (/var → /private/var); a plain one elsewhere
    const forms = rootForms(tmp, fs.realpathSync(tmp))
    expect(forms).toContain(fs.realpathSync(tmp))
    expect(forms).toContain(path.resolve(tmp))
  })
})

describe('relativeInside', () => {
  it('is the path below the root, empty for the root itself, null outside it', () => {
    expect(relativeInside('/code/cli', '/code/cli/src/a.ts', 'linux')).toBe('src/a.ts')
    expect(relativeInside('/code/cli', '/code/cli', 'linux')).toBe('')
    expect(relativeInside('/code/cli', '/code/cli-old/a.ts', 'linux')).toBeNull()
    expect(relativeInside('/code/cli', '/elsewhere', 'linux')).toBeNull()
  })

  it('reads Windows paths by their own rules: separators and case make no difference', () => {
    expect(relativeInside('C:\\Code\\Cli', 'c:/code/cli/src/a.ts', 'win32')).toBe('src\\a.ts')
    expect(relativeInside('C:\\Code\\Cli', 'D:\\Code\\Cli\\a.ts', 'win32')).toBeNull()
  })
})

describe('repoPath', () => {
  it('writes a Windows path with / between folders', () => {
    expect(repoPath('src\\utils\\a.ts', 'win32')).toBe('src/utils/a.ts')
    expect(repoPath('src/a.ts', 'win32')).toBe('src/a.ts')
  })

  it('leaves a POSIX path alone, a file name with a backslash included', () => {
    expect(repoPath('src/a.ts', 'linux')).toBe('src/a.ts')
    expect(repoPath('src/odd\\name.ts', 'linux')).toBe('src/odd\\name.ts')
    expect(repoPath('src/odd\\name.ts', 'darwin')).toBe('src/odd\\name.ts')
  })
})

describe('pathInsideRoot', () => {
  it('gives a Windows file its path with / on any machine', () => {
    expect(pathInsideRoot('c:/code/cli/src/utils/a.ts', 'C:\\Code\\Cli', 'win32')).toBe('src/utils/a.ts')
  })

  it('gives a POSIX file its path unchanged, with a backslash in a name kept', () => {
    expect(pathInsideRoot('/code/cli/src/odd\\name.ts', '/code/cli', 'linux')).toBe('src/odd\\name.ts')
  })

  it('is null for a file outside the root', () => {
    expect(pathInsideRoot('D:\\Code\\Cli\\a.ts', 'C:\\Code\\Cli', 'win32')).toBeNull()
  })
})
