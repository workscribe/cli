import { describe, it, expect } from 'vitest'
import { toMsysPath, toWindowsPath } from '../../../src/capture/spool/msys-path'

describe('toWindowsPath', () => {
  it.each([
    ['/c/Users/dev', 'C:\\Users\\dev'],
    ['/d/work/my project', 'D:\\work\\my project'],
    ['/C/Users', 'C:\\Users'],
    ['/c', 'C:\\'],
    ['/c/', 'C:\\'],
  ])('reads %s as %s on Windows', (msys, expected) => {
    expect(toWindowsPath(msys, 'win32')).toBe(expected)
  })

  it.each(['/tmp/build', '/usr/bin', '/cygdrive/c/x', '//server/share', 'C:\\Users\\dev', '/cx', ''])(
    'leaves %s as it is, since only a drive mount can be placed without a process',
    (directory) => {
      expect(toWindowsPath(directory, 'win32')).toBe(directory)
    }
  )

  it('changes nothing off Windows', () => {
    expect(toWindowsPath('/c/Users/dev', 'darwin')).toBe('/c/Users/dev')
    expect(toWindowsPath('/c/Users/dev', 'linux')).toBe('/c/Users/dev')
  })
})

describe('toMsysPath', () => {
  it.each([
    ['C:\\Program Files\\nodejs\\node.exe', '/c/Program Files/nodejs/node.exe'],
    ['c:/Users/dev', '/c/Users/dev'],
    ['D:\\', '/d'],
    ['\\\\server\\share\\dir', '//server/share/dir'],
    ['/c/already/msys', '/c/already/msys'],
  ])('writes %s as %s', (windows, expected) => {
    expect(toMsysPath(windows)).toBe(expected)
  })

  it('round-trips a drive path', () => {
    const path = 'E:\\Some Folder\\sub'
    expect(toWindowsPath(toMsysPath(path), 'win32')).toBe(path)
  })
})
