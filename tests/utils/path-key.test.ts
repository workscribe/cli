import { describe, it, expect } from 'vitest'
import {
  isAbsolutePath,
  isFilesystemRoot,
  isInsideFolder,
  isSamePath,
  lookupByPath,
  pathKey,
  pathKeySql,
  pathKeyValue,
} from '../../src/utils/path-key'

describe('pathKey on Windows', () => {
  const key = (target: string) => pathKey(target, 'win32')

  it('folds the drive letter and the rest of the case', () => {
    expect(key('C:\\Users\\Dev\\Repo')).toBe('c:/users/dev/repo')
    expect(key('c:\\users\\dev\\repo')).toBe(key('C:\\USERS\\DEV\\REPO'))
  })

  it('reads git`s forward slashes and Node`s backslashes as one path', () => {
    expect(key('C:/Users/dev/repo')).toBe(key('C:\\Users\\dev\\repo'))
    expect(key('C:\\Users/dev\\repo')).toBe(key('C:/Users/dev/repo'))
  })

  it('drops a trailing separator and resolves dots, but keeps a drive root whole', () => {
    expect(key('C:\\Users\\dev\\')).toBe('c:/users/dev')
    expect(key('C:\\a\\..\\b\\.\\c')).toBe('c:/b/c')
    expect(key('C:\\')).toBe('c:/')
    expect(key('C:/')).toBe('c:/')
  })

  it('reads network shares and long-path prefixes', () => {
    expect(key('\\\\Server\\Share\\dir')).toBe('//server/share/dir')
    expect(key('//server/share/dir')).toBe('//server/share/dir')
    expect(key('\\\\server\\share')).toBe('//server/share')
    expect(key('\\\\?\\C:\\Users\\dev')).toBe('c:/users/dev')
    expect(key('\\\\?\\UNC\\srv\\sh\\x')).toBe('//srv/sh/x')
  })
})

describe('pathKey elsewhere', () => {
  it('tidies separators and dots, and keeps the case', () => {
    expect(pathKey('/Users/dev//repo/', 'linux')).toBe('/Users/dev/repo')
    expect(pathKey('/a/b/../c/./d', 'darwin')).toBe('/a/c/d')
    expect(pathKey('/Users/Dev', 'darwin')).not.toBe(pathKey('/users/dev', 'darwin'))
  })

  it('leaves the root as it is, and a backslash is part of a name', () => {
    expect(pathKey('/', 'linux')).toBe('/')
    expect(pathKey('/a\\b', 'linux')).toBe('/a\\b')
  })
})

describe('isInsideFolder', () => {
  it('holds the folder itself and what is under it, in either spelling on Windows', () => {
    expect(isInsideFolder('C:\\Work\\client', 'C:\\Work\\client', 'win32')).toBe(true)
    expect(isInsideFolder('c:/work/client/src/a.ts', 'C:\\Work\\Client', 'win32')).toBe(true)
    expect(isInsideFolder('C:\\Work\\other', 'C:\\Work\\client', 'win32')).toBe(false)
  })

  it('counts whole segments only', () => {
    expect(isInsideFolder('/w/client-old', '/w/client', 'linux')).toBe(false)
    expect(isInsideFolder('C:\\w\\client-old', 'C:\\w\\client', 'win32')).toBe(false)
  })

  it('holds everything under a root', () => {
    expect(isInsideFolder('/a/b', '/', 'linux')).toBe(true)
    expect(isInsideFolder('c:/a/b', 'C:\\', 'win32')).toBe(true)
    expect(isInsideFolder('d:/a', 'C:\\', 'win32')).toBe(false)
  })

  it('takes a parent written with a trailing slash, and keeps POSIX case sensitive', () => {
    expect(isInsideFolder('/code/app/src', '/code/app/', 'linux')).toBe(true)
    expect(isInsideFolder('/Code/app', '/code', 'darwin')).toBe(false)
  })
})

describe('an empty parent', () => {
  it('holds nothing: an empty path is no folder (it used to hold every absolute path)', () => {
    expect(isInsideFolder('/a/b', '', 'linux')).toBe(false)
    expect(isInsideFolder('C:\\a', '', 'win32')).toBe(false)
  })
})

describe('isSamePath', () => {
  it('is true for spellings of one path', () => {
    expect(isSamePath('C:\\Repo\\a.ts', 'c:/repo/a.ts', 'win32')).toBe(true)
    expect(isSamePath('/a/b/', '/a/b', 'linux')).toBe(true)
    expect(isSamePath('/a/B', '/a/b', 'linux')).toBe(false)
  })
})

describe('lookupByPath', () => {
  const names = { 'C:\\Work\\Api': 'api', '/home/dev/web': 'web' }

  it('finds an exact spelling, and another spelling of the same path', () => {
    expect(lookupByPath(names, 'C:\\Work\\Api', 'win32')).toBe('api')
    expect(lookupByPath(names, 'c:/work/api', 'win32')).toBe('api')
    expect(lookupByPath(names, '/home/dev/web/', 'linux')).toBe('web')
  })

  it('misses a path that is not there, and an undefined map', () => {
    expect(lookupByPath(names, 'C:\\Work\\Other', 'win32')).toBeUndefined()
    expect(lookupByPath(undefined, '/x', 'linux')).toBeUndefined()
  })

  it('does not read a name on the prototype as an entry', () => {
    expect(lookupByPath({}, 'constructor', 'linux')).toBeUndefined()
  })
})

describe('isFilesystemRoot', () => {
  it('knows the root of each platform', () => {
    expect(isFilesystemRoot('/', 'linux')).toBe(true)
    expect(isFilesystemRoot('C:\\', 'win32')).toBe(true)
    expect(isFilesystemRoot('c:/', 'win32')).toBe(true)
    expect(isFilesystemRoot('\\\\server\\share', 'win32')).toBe(true)
  })

  it('is false for a folder', () => {
    expect(isFilesystemRoot('/home', 'linux')).toBe(false)
    expect(isFilesystemRoot('C:', 'win32')).toBe(false)
    expect(isFilesystemRoot('C:\\Users', 'win32')).toBe(false)
    expect(isFilesystemRoot('\\\\server\\share\\dir', 'win32')).toBe(false)
  })
})

describe('isAbsolutePath', () => {
  it('follows each platform, where a drive-relative path is not absolute', () => {
    expect(isAbsolutePath('C:\\x', 'win32')).toBe(true)
    expect(isAbsolutePath('C:x', 'win32')).toBe(false)
    expect(isAbsolutePath('C:', 'win32')).toBe(false)
    expect(isAbsolutePath('/x', 'linux')).toBe(true)
    expect(isAbsolutePath('C:\\x', 'linux')).toBe(false)
  })
})

describe('pathKeySql and pathKeyValue', () => {
  it('is the bare column and the value as given outside Windows', () => {
    expect(pathKeySql('file_path', 'linux')).toBe('file_path')
    expect(pathKeyValue('/Users/Dev/a.ts', 'darwin')).toBe('/Users/Dev/a.ts')
  })

  it('folds backslashes and ASCII capitals on Windows, as SQLite`s lower does', () => {
    expect(pathKeySql('file_path', 'win32')).toBe("lower(replace(file_path, '\\', '/'))")
    expect(pathKeyValue('C:\\Repo\\A.ts', 'win32')).toBe('c:/repo/a.ts')
    expect(pathKeyValue('C:\\Café\\É.ts', 'win32')).toBe('c:/café/É.ts')
  })

  it('passes null and undefined through', () => {
    expect(pathKeyValue(null, 'win32')).toBeNull()
    expect(pathKeyValue(undefined, 'win32')).toBeUndefined()
  })
})
