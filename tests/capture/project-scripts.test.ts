import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { packageScriptResolver, readNearestPackageJson } from '../../src/capture/project-scripts'

let base: string
let home: string

beforeEach(() => {
  base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'project-scripts-')))
  home = path.join(base, 'home')
  fs.mkdirSync(home)
})

afterEach(() => {
  fs.rmSync(base, { recursive: true, force: true })
})

function folder(...parts: string[]): string {
  const target = path.join(base, ...parts)
  fs.mkdirSync(target, { recursive: true })
  return target
}

function packageJson(target: string, scripts: Record<string, string>): void {
  fs.writeFileSync(path.join(target, 'package.json'), JSON.stringify({ name: 'app', scripts }))
}

describe('readNearestPackageJson', () => {
  it('reads the package.json of the folder itself', () => {
    const project = folder('project')
    packageJson(project, { lint: 'eslint .' })

    expect(readNearestPackageJson(project, home)).toContain('"lint"')
  })

  it('reads the package.json of a folder above, as npm does', () => {
    const project = folder('project')
    packageJson(project, { lint: 'eslint .' })

    expect(readNearestPackageJson(folder('project', 'src', 'deep'), home)).toContain('"lint"')
  })

  it('prefers the nearest package.json to one further up', () => {
    packageJson(folder('project'), { lint: 'eslint .' })
    packageJson(folder('project', 'web'), { lint: 'stylelint .' })

    expect(readNearestPackageJson(folder('project', 'web', 'src'), home)).toContain('stylelint')
  })

  it('stops in the folder that holds .git, and reads nothing above it', () => {
    packageJson(folder('outer'), { lint: 'eslint .' })
    folder('outer', 'repo', '.git')

    expect(readNearestPackageJson(folder('outer', 'repo', 'src'), home)).toBeNull()
  })

  it('reads the package.json of the folder that holds .git', () => {
    const repo = folder('repo')
    folder('repo', '.git')
    packageJson(repo, { lint: 'eslint .' })

    expect(readNearestPackageJson(folder('repo', 'src'), home)).toContain('"lint"')
  })

  it('never reads the home folder’s own package.json', () => {
    packageJson(home, { lint: 'eslint .' })

    expect(readNearestPackageJson(folder('home', 'scratch'), home)).toBeNull()
  })

  it('does not look more than six folders up', () => {
    packageJson(folder('top'), { lint: 'eslint .' })

    expect(readNearestPackageJson(folder('top', 'a', 'b', 'c', 'd', 'e'), home)).toContain('"lint"')
    expect(readNearestPackageJson(folder('top', 'a', 'b', 'c', 'd', 'e', 'f'), home)).toBeNull()
  })

  it('gives nothing when no folder has one', () => {
    expect(readNearestPackageJson(folder('empty', 'deeper'), home)).toBeNull()
  })

  describe('a package.json it will not read', () => {
    it('is a symlink: never followed, and no farther file is used instead', () => {
      packageJson(folder('outer'), { lint: 'eslint .' })
      const project = folder('outer', 'project')
      fs.writeFileSync(path.join(base, 'elsewhere.json'), '{"scripts":{"lint":"x"}}')
      fs.symlinkSync(path.join(base, 'elsewhere.json'), path.join(project, 'package.json'))

      expect(readNearestPackageJson(project, home)).toBeNull()
    })

    it('is bigger than 256 KB, and no farther file is used instead', () => {
      packageJson(folder('outer'), { lint: 'eslint .' })
      const project = folder('outer', 'project')
      fs.writeFileSync(path.join(project, 'package.json'), `{"name":"${'a'.repeat(300 * 1024)}"}`)

      expect(readNearestPackageJson(project, home)).toBeNull()
    })

    it('is a folder', () => {
      const project = folder('project')
      fs.mkdirSync(path.join(project, 'package.json'))

      expect(readNearestPackageJson(project, home)).toBeNull()
    })
  })

  it('gives nothing for a folder that is gone', () => {
    expect(readNearestPackageJson(path.join(base, 'missing', 'deeper'), home)).toBeNull()
  })
})

describe('packageScriptResolver', () => {
  it('gives the body of a script of the nearest package.json', () => {
    const project = folder('project')
    packageJson(project, { lint: 'eslint .', typecheck: 'tsc --noEmit' })
    const resolver = packageScriptResolver({ cwd: project, home })

    expect([resolver.readScript('lint'), resolver.readScript('typecheck')]).toEqual(['eslint .', 'tsc --noEmit'])
  })

  it('gives nothing for a script the project does not have, and does not try a farther file', () => {
    packageJson(folder('outer'), { release: 'release-it' })
    const project = folder('outer', 'project')
    packageJson(project, { lint: 'eslint .' })

    expect(packageScriptResolver({ cwd: project, home }).readScript('release')).toBeNull()
  })

  it('reads the file once, however many scripts are asked for', () => {
    const project = folder('project')
    packageJson(project, { lint: 'eslint .' })
    const resolver = packageScriptResolver({ cwd: project, home })
    resolver.readScript('lint')
    fs.rmSync(path.join(project, 'package.json'))

    expect(resolver.readScript('lint')).toBe('eslint .')
  })

  it('reads nothing until a script is asked for', () => {
    const project = folder('project')
    packageJson(project, { lint: 'eslint .' })
    packageScriptResolver({ cwd: project, home })
    fs.rmSync(path.join(project, 'package.json'))

    expect(packageScriptResolver({ cwd: project, home }).readScript('lint')).toBeNull()
  })

  it('gives nothing when the file is not a package.json', () => {
    const project = folder('project')
    fs.writeFileSync(path.join(project, 'package.json'), 'not json')

    expect(packageScriptResolver({ cwd: project, home }).readScript('lint')).toBeNull()
  })
})
