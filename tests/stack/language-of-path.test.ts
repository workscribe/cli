import { describe, it, expect } from 'vitest'
import { languageOfPath, languagesOfPaths } from '../../src/stack/language-of-path'

describe('languageOfPath', () => {
  it.each([
    ['src/app.ts', 'TypeScript'],
    ['src/App.tsx', 'TypeScript'],
    ['src/index.mts', 'TypeScript'],
    ['types/globals.d.ts', 'TypeScript'],
    ['src/app.js', 'JavaScript'],
    ['src/App.jsx', 'JavaScript'],
    ['scripts/build.mjs', 'JavaScript'],
    ['scripts/build.cjs', 'JavaScript'],
    ['app/models.py', 'Python'],
    ['stubs/lib.pyi', 'Python'],
    ['cmd/main.go', 'Go'],
    ['src/lib.rs', 'Rust'],
    ['app/models/user.rb', 'Ruby'],
    ['app/Http/Controller.php', 'PHP'],
    ['Program.cs', 'C#'],
    ['src/Main.java', 'Java'],
    ['src/Main.kt', 'Kotlin'],
    ['build.gradle.kts', 'Kotlin'],
    ['lib/main.dart', 'Dart'],
    ['Sources/App.swift', 'Swift'],
    ['lib/app.ex', 'Elixir'],
    ['test/app_test.exs', 'Elixir'],
    ['src/main.c', 'C'],
    ['include/main.h', 'C'],
    ['src/main.cpp', 'C++'],
    ['include/main.hpp', 'C++'],
    ['db/schema.sql', 'SQL'],
    ['styles/app.css', 'CSS'],
    ['styles/app.scss', 'CSS'],
    ['public/index.html', 'HTML'],
  ])('reads %s as %s', (filePath, language) => {
    expect(languageOfPath(filePath)).toBe(language)
  })

  it.each(['SRC/APP.TS', 'src/App.Py', 'index.HTML'])('ignores the case of the extension in %s', (filePath) => {
    expect(languageOfPath(filePath)).not.toBeNull()
  })

  it.each([
    ['README.md'],
    ['package.json'],
    ['package-lock.json'],
    ['pnpm-lock.yaml'],
    ['config.yml'],
    ['logo.png'],
    ['notes.txt'],
    ['Makefile'],
    ['Dockerfile'],
    ['LICENSE'],
  ])('reads %s, which is not a source file, as no language', (filePath) => {
    expect(languageOfPath(filePath)).toBeNull()
  })

  it.each([['.ts'], ['.gitignore'], ['.env'], ['src/.eslintrc']])('reads the dotfile %s as no language', (filePath) => {
    expect(languageOfPath(filePath)).toBeNull()
  })

  it('reads a file with no extension, and an empty path, as no language', () => {
    expect([languageOfPath('bin/run'), languageOfPath('')]).toEqual([null, null])
  })

  it('looks only at the file name, so dots in a folder do not matter', () => {
    expect(languageOfPath('node_modules/@scope/pkg.v2/src/index.ts')).toBe('TypeScript')
    expect(languageOfPath('v1.2.ts/README')).toBeNull()
  })
})

describe('languagesOfPaths', () => {
  it('lists the language with the most files first', () => {
    expect(languagesOfPaths(['a.py', 'b.ts', 'c.ts', 'd.ts', 'e.py'])).toEqual(['TypeScript', 'Python'])
  })

  it('breaks a tie in the order of the table', () => {
    expect(languagesOfPaths(['a.py', 'b.ts', 'c.go'])).toEqual(['TypeScript', 'Python', 'Go'])
  })

  it('counts a file once however many times it is listed', () => {
    expect(languagesOfPaths(['a.py', 'a.py', 'a.py', 'b.ts', 'c.ts'])).toEqual(['TypeScript', 'Python'])
  })

  it('leaves out files that are not source files', () => {
    expect(languagesOfPaths(['README.md', 'a.ts', 'package.json', 'notes.txt'])).toEqual(['TypeScript'])
  })

  it('gives nothing when only Markdown, JSON and YAML were changed', () => {
    expect(languagesOfPaths(['README.md', 'package.json', 'ci.yml'])).toEqual([])
  })

  it('gives nothing for no files', () => {
    expect(languagesOfPaths([])).toEqual([])
  })

  it('takes any iterable, a set included', () => {
    expect(languagesOfPaths(new Set(['a.go', 'b.go', 'c.rs']))).toEqual(['Go', 'Rust'])
  })
})
