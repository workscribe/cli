import { describe, it, expect } from 'vitest'
import { isInOneDrive } from '../../src/utils/onedrive'

const NO_ENVIRONMENT = {}

describe('isInOneDrive', () => {
  it.each([
    ['ONEDRIVE', 'C:\\Users\\dev\\OneDrive'],
    ['ONEDRIVECONSUMER', 'D:\\Sync\\Mine'],
    ['ONEDRIVECOMMERCIAL', 'D:\\Sync\\Work'],
  ])('is true for a folder inside the root %s names', (variable, root) => {
    expect(isInOneDrive(`${root}\\AppData\\Local\\Workscribe`, { [variable]: root }, 'win32')).toBe(true)
  })

  it('compares the root without regard to case, a trailing separator or slashes', () => {
    expect(isInOneDrive('c:/users/DEV/onedrive/Workscribe', { ONEDRIVE: 'C:\\Users\\dev\\OneDrive\\' }, 'win32')).toBe(
      true
    )
  })

  it.each([
    'C:\\Users\\dev\\OneDrive\\Local\\Workscribe',
    'C:\\Users\\dev\\OneDrive - Contoso\\x',
    'C:\\Users\\dev\\onedrive\\x',
  ])('is true for %s, which is in a folder OneDrive names', (folder) => {
    expect(isInOneDrive(folder, NO_ENVIRONMENT, 'win32')).toBe(true)
  })

  it.each([
    'C:\\Users\\dev\\AppData\\Local\\Workscribe',
    'C:\\Users\\dev\\OneDriveTemp\\x',
    'C:\\Users\\dev\\My OneDrive\\x',
  ])('is false for %s', (folder) => {
    expect(isInOneDrive(folder, { ONEDRIVE: 'C:\\Users\\dev\\OneDrive' }, 'win32')).toBe(false)
  })

  it('is false for a folder that merely starts like the root', () => {
    expect(isInOneDrive('C:\\Users\\dev\\OneDrive2\\x', { ONEDRIVE: 'C:\\Users\\dev\\OneDrive' }, 'win32')).toBe(false)
  })

  it.each(['darwin', 'linux'] as const)(
    'is never true on %s, where OneDrive is a folder like any other',
    (platform) => {
      expect(isInOneDrive('/home/dev/OneDrive/workscribe', { ONEDRIVE: '/home/dev/OneDrive' }, platform)).toBe(false)
    }
  )
})
