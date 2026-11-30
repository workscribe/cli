import { afterAll, beforeAll, describe, it, expect } from 'vitest'
import { execFileSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { editedPathsOfRows } from '../../src/summary/event-edits'
import { createReadResolver } from '../../src/summary/read-resolver'
import { row } from './contract/fixtures'

// Real git in real temporary repositories: which files git ignores decides what a summary may name. The stub resolver of
// event-edits.test.ts can't show that git itself agrees.
let outer = ''
let nested = ''

function git(repository: string, ...gitArguments: string[]): void {
  execFileSync('git', gitArguments, {
    cwd: repository,
    stdio: 'ignore',
    env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' },
  })
}

const edit = (filePath: string) => row({ category: 'code_edit', command: '', cwd: outer, file_path: filePath })

beforeAll(() => {
  outer = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'workscribe-edits-')))
  git(outer, 'init', '-q', '-b', 'main')
  fs.writeFileSync(path.join(outer, '.gitignore'), 'ignored/\n*.secret\n')
  fs.mkdirSync(path.join(outer, 'src'))
  fs.mkdirSync(path.join(outer, 'ignored'))
  nested = path.join(outer, 'vendor', 'lib')
  fs.mkdirSync(nested, { recursive: true })
  git(nested, 'init', '-q', '-b', 'main')
})

afterAll(() => fs.rmSync(outer, { recursive: true, force: true }))

describe('editedPathsOfRows, asking real git', () => {
  it('names a file git tracks by its path, and marks one it ignores, by folder or by pattern', () => {
    const rows = [
      edit(path.join(outer, 'src', 'a.ts')),
      edit(path.join(outer, 'ignored', 'notes.md')),
      edit(path.join(outer, 'src', 'token.secret')),
    ]

    const verdicts = editedPathsOfRows(rows, createReadResolver())

    expect(verdicts.get(0)).toEqual({ kind: 'named', path: 'src/a.ts' })
    expect(verdicts.get(1)).toEqual({ kind: 'ignored' })
    expect(verdicts.get(2)).toEqual({ kind: 'ignored' })
  })

  it("names a file of a nested repository by that repository's own paths, not the outer one's", () => {
    const [verdict] = [...editedPathsOfRows([edit(path.join(nested, 'index.ts'))], createReadResolver()).values()]

    expect(verdict).toEqual({ kind: 'named', path: 'index.ts' })
  })

  it('says nothing of a file in a folder that is no repository', () => {
    const elsewhere = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'workscribe-no-repo-')))
    try {
      expect(editedPathsOfRows([edit(path.join(elsewhere, 'a.ts'))], createReadResolver()).size).toBe(0)
    } finally {
      fs.rmSync(elsewhere, { recursive: true, force: true })
    }
  })
})
