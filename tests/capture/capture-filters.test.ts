import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import {
  buildCaptureFilters,
  captureFiltersState,
  isCaptureFiltersCurrent,
  readCaptureFilters,
  syncCaptureFilters,
} from '../../src/capture/capture-filters'

describe('buildCaptureFilters', () => {
  it('gives no prefixes for no excluded folders, or for a setting that is not a list', () => {
    expect(buildCaptureFilters([], '/home/dev')).toEqual({ version: 1, excludePaths: [], prefixes: [] })
    expect(buildCaptureFilters('/work/client', '/home/dev')).toEqual({ version: 1, excludePaths: [], prefixes: [] })
    expect(buildCaptureFilters(undefined, '/home/dev').prefixes).toEqual([])
  })

  it('writes a Windows folder the way a hook folds its own: forward slashes, lower case, no trailing separator', () => {
    const filters = buildCaptureFilters(['C:\\Users\\Dev\\Client\\'], 'C:\\Users\\Dev', 'win32')

    expect(filters.excludePaths).toEqual(['C:\\Users\\Dev\\Client\\'])
    expect(filters.prefixes).toEqual(['c:/users/dev/client'])
  })

  it('expands ~ with the home folder', () => {
    expect(buildCaptureFilters(['~/work/client'], '/home/dev', 'linux').prefixes).toEqual(['/home/dev/work/client'])
    expect(buildCaptureFilters(['~\\work'], 'C:\\Users\\Dev', 'win32').prefixes).toEqual(['c:/users/dev/work'])
  })

  it('leaves out a relative entry, which a hook could not place, and an entry listed twice', () => {
    const filters = buildCaptureFilters(['client', '/work/a', '/work/a/', '  '], '/home/dev', 'linux')

    expect(filters.prefixes).toEqual(['/work/a'])
    expect(filters.excludePaths).toEqual(['client', '/work/a', '/work/a/'])
  })

  it('ignores entries that are not text', () => {
    expect(buildCaptureFilters([42, null, '/work/a'], '/home/dev', 'linux').excludePaths).toEqual(['/work/a'])
  })
})

describe('the capture-filters file', () => {
  let folder: string
  let filePath: string
  const options = () => ({ filePath, homeDirectory: '/home/dev', platform: 'linux' as const })

  beforeEach(() => {
    folder = fs.mkdtempSync(path.join(os.tmpdir(), 'capture-filters-'))
    filePath = path.join(folder, 'state', 'capture-filters.json')
  })
  afterEach(() => fs.rmSync(folder, { recursive: true, force: true }))

  it('is written for the excluded folders, in a folder made for it, readable by you only', () => {
    expect(syncCaptureFilters(['/work/client'], options())).toBe(true)

    expect(readCaptureFilters(filePath)).toEqual({
      version: 1,
      excludePaths: ['/work/client'],
      prefixes: ['/work/client'],
    })
    if (process.platform !== 'win32') expect(fs.statSync(filePath).mode & 0o777).toBe(0o600)
  })

  it('follows the configuration: a folder removed leaves the file', () => {
    syncCaptureFilters(['/work/a', '/work/b'], options())
    syncCaptureFilters(['/work/b'], options())

    expect(readCaptureFilters(filePath)?.excludePaths).toEqual(['/work/b'])
    expect(isCaptureFiltersCurrent(['/work/b'], options())).toBe(true)
    expect(isCaptureFiltersCurrent(['/work/a', '/work/b'], options())).toBe(false)
  })

  it('leaves no temporary file behind', () => {
    syncCaptureFilters(['/work/a'], options())

    expect(fs.readdirSync(path.dirname(filePath))).toEqual(['capture-filters.json'])
  })

  it('is false, never an error, when the file is missing, damaged or of another version', () => {
    expect(readCaptureFilters(filePath)).toBeNull()
    expect(isCaptureFiltersCurrent([], options())).toBe(false)
    fs.mkdirSync(path.dirname(filePath), { recursive: true })
    fs.writeFileSync(filePath, '{not json')
    expect(readCaptureFilters(filePath)).toBeNull()
    fs.writeFileSync(filePath, JSON.stringify({ version: 2, excludePaths: [], prefixes: [] }))
    expect(readCaptureFilters(filePath)).toBeNull()
  })

  it('tells a missing file from a current, a stale and an unreadable one', () => {
    expect(captureFiltersState(['/work/a'], options())).toBe('missing')
    syncCaptureFilters(['/work/a'], options())
    expect(captureFiltersState(['/work/a'], options())).toBe('current')
    expect(captureFiltersState(['/work/a', '/work/b'], options())).toBe('stale')
    fs.writeFileSync(filePath, '{not json')
    expect(captureFiltersState(['/work/a'], options())).toBe('unreadable')
    fs.writeFileSync(filePath, JSON.stringify({ version: 2, excludePaths: [], prefixes: [] }))
    expect(captureFiltersState(['/work/a'], options())).toBe('unreadable')
  })

  it('reports a file it cannot write instead of throwing', () => {
    fs.writeFileSync(path.join(folder, 'state'), 'a file where the folder should be')

    expect(syncCaptureFilters(['/work/a'], options())).toBe(false)
  })
})
