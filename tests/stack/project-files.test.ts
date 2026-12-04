import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { detectStack } from '../../src/stack/detect'
import { readProjectFiles } from '../../src/stack/project-files'

let root: string
let outside: string

beforeEach(() => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'stack-files-'))
  root = path.join(base, 'project')
  outside = path.join(base, 'outside')
  fs.mkdirSync(root)
  fs.mkdirSync(outside)
})

afterEach(() => {
  fs.rmSync(path.dirname(root), { recursive: true, force: true })
})

describe('readProjectFiles', () => {
  it('lists the root folder and reads the files in it', () => {
    fs.writeFileSync(path.join(root, 'go.mod'), 'module example.com/app')
    fs.mkdirSync(path.join(root, 'cmd'))

    const files = readProjectFiles(root)

    expect(files?.names.sort()).toEqual(['cmd', 'go.mod'])
    expect(files?.read('go.mod')).toBe('module example.com/app')
  })

  it('reads a file the listing does not hold as absent', () => {
    fs.writeFileSync(path.join(root, 'go.mod'), '')

    expect(readProjectFiles(root)?.read('Cargo.toml')).toBeNull()
  })

  it('does not look below the root when asked to read a name', () => {
    fs.mkdirSync(path.join(root, 'apps'))
    fs.writeFileSync(path.join(root, 'apps', 'package.json'), '{}')

    expect(readProjectFiles(root)?.read('apps/package.json')).toBeNull()
  })

  it('is null for a root that is gone', () => {
    expect(readProjectFiles(path.join(root, 'missing'))).toBeNull()
  })

  it('is null for a path that is not a folder', () => {
    fs.writeFileSync(path.join(root, 'file.txt'), '')

    expect(readProjectFiles(path.join(root, 'file.txt'))).toBeNull()
  })

  it('is not null for an empty folder, which says the project has no markers', () => {
    expect(readProjectFiles(root)).toEqual(expect.objectContaining({ names: [] }))
  })

  it('does not follow a symlink to a file outside the project', () => {
    fs.writeFileSync(path.join(outside, 'package.json'), '{"dependencies":{"next":"1"}}')
    fs.symlinkSync(path.join(outside, 'package.json'), path.join(root, 'package.json'))

    const files = readProjectFiles(root)

    expect(files?.names).toEqual(['package.json'])
    expect(files?.read('package.json')).toBeNull()
  })

  it('reads a file bigger than the limit as absent', () => {
    fs.writeFileSync(path.join(root, 'package.json'), `{"name":"${'a'.repeat(300 * 1024)}"}`)

    expect(readProjectFiles(root)?.read('package.json')).toBeNull()
  })

  it('tells that a folder below the root exists, and that another does not', () => {
    fs.mkdirSync(path.join(root, '.github', 'workflows'), { recursive: true })

    const files = readProjectFiles(root)

    expect(files?.has('.github/workflows')).toBe(true)
    expect(files?.has('.github/missing')).toBe(false)
  })

  it('does not take a symlink to a folder for a folder below the root', () => {
    fs.mkdirSync(path.join(outside, 'real'))
    fs.symlinkSync(path.join(outside, 'real'), path.join(root, 'linked'))

    expect(readProjectFiles(root)?.has('linked')).toBe(false)
  })

  describe('refusedNames', () => {
    it('names a listed file that was a symlink or too large, and nothing else', () => {
      fs.writeFileSync(path.join(outside, 'package.json'), '{}')
      fs.symlinkSync(path.join(outside, 'package.json'), path.join(root, 'package.json'))
      fs.writeFileSync(path.join(root, 'Gemfile'), 'x'.repeat(300 * 1024))
      fs.writeFileSync(path.join(root, 'go.mod'), 'module x')
      const files = readProjectFiles(root)

      files?.read('package.json')
      files?.read('Gemfile')
      files?.read('go.mod')
      files?.read('Cargo.toml')

      expect(files?.refusedNames?.().sort()).toEqual(['Gemfile', 'package.json'])
    })

    it('is empty when every file asked for was read or is absent', () => {
      fs.writeFileSync(path.join(root, 'go.mod'), 'module x')
      const files = readProjectFiles(root)

      files?.read('go.mod')
      files?.read('Cargo.toml')

      expect(files?.refusedNames?.()).toEqual([])
    })
  })

  it('feeds the detector a real project', () => {
    fs.writeFileSync(path.join(root, 'package.json'), '{"dependencies":{"next":"14","react":"18"}}')
    fs.writeFileSync(path.join(root, 'tsconfig.json'), '{}')
    fs.mkdirSync(path.join(root, '.github', 'workflows'), { recursive: true })

    const files = readProjectFiles(root)

    expect(files && detectStack(files)).toEqual({
      languages: ['TypeScript'],
      frameworks: ['Next.js', 'React'],
      tools: ['GitHub Actions'],
    })
  })
})
