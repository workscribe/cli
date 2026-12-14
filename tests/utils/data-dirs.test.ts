import { describe, it, expect } from 'vitest'
import { alertsDirOf, resolveDataDirs } from '../../src/utils/data-dirs'

const HOME = '/Users/dev'
const XDG = {
  legacyDir: '/Users/dev/.workscribe',
  dataDir: '/Users/dev/.local/share/workscribe',
  configDir: '/Users/dev/.config/workscribe',
  stateDir: '/Users/dev/.local/state/workscribe',
}
const LEGACY = {
  legacyDir: '/Users/dev/.workscribe',
  dataDir: '/Users/dev/.workscribe',
  configDir: '/Users/dev/.workscribe',
  stateDir: '/Users/dev/.workscribe',
}

function dirsWith(files: string[], env = {}) {
  return resolveDataDirs({ homeDir: HOME, env, exists: (filePath) => files.includes(filePath) })
}

describe('resolveDataDirs', () => {
  it('uses the XDG folders on a fresh install', () => {
    expect(dirsWith([])).toEqual(XDG)
  })

  it('stays on XDG once ~/.workscribe exists for the alerts file or because init created it', () => {
    expect(dirsWith(['/Users/dev/.workscribe', '/Users/dev/.workscribe/alerts.pending'])).toEqual(XDG)
  })

  it.each([['workscribe.db'], ['config.json']])('keeps ~/.workscribe for an install that has its %s there', (file) => {
    expect(dirsWith(['/Users/dev/.workscribe', `/Users/dev/.workscribe/${file}`])).toEqual(LEGACY)
  })

  it('follows XDG_*_HOME when they are set', () => {
    expect(dirsWith([], { XDG_DATA_HOME: '/data', XDG_CONFIG_HOME: '/conf', XDG_STATE_HOME: '/state' })).toEqual({
      legacyDir: '/Users/dev/.workscribe',
      dataDir: '/data/workscribe',
      configDir: '/conf/workscribe',
      stateDir: '/state/workscribe',
    })
  })

  it('treats an empty XDG_*_HOME as unset rather than as the current folder', () => {
    expect(dirsWith([], { XDG_DATA_HOME: '', XDG_CONFIG_HOME: '', XDG_STATE_HOME: '' })).toEqual(XDG)
  })
})

describe('resolveDataDirs on Windows', () => {
  const WINDOWS_HOME = 'C:\\Users\\dev'
  const WINDOWS_LEGACY = 'C:\\Users\\dev\\.workscribe'
  const KNOWN_FOLDERS = {
    LOCALAPPDATA: 'C:\\Users\\dev\\AppData\\Local',
    APPDATA: 'C:\\Users\\dev\\AppData\\Roaming',
  }
  const windowsDirsWith = (files: string[], env: Record<string, string> = KNOWN_FOLDERS) =>
    resolveDataDirs({ homeDir: WINDOWS_HOME, env, exists: (filePath) => files.includes(filePath), platform: 'win32' })

  it('keeps data and state in local app data and config in roaming app data on a fresh install', () => {
    expect(windowsDirsWith([])).toEqual({
      legacyDir: WINDOWS_LEGACY,
      dataDir: 'C:\\Users\\dev\\AppData\\Local\\Workscribe',
      configDir: 'C:\\Users\\dev\\AppData\\Roaming\\Workscribe',
      stateDir: 'C:\\Users\\dev\\AppData\\Local\\Workscribe',
    })
  })

  it.each([[{}], [{ LOCALAPPDATA: '', APPDATA: '' }]])(
    'falls back to the profile folders when the variables are %o',
    (env) => {
      expect(windowsDirsWith([], env)).toMatchObject({
        dataDir: 'C:\\Users\\dev\\AppData\\Local\\Workscribe',
        configDir: 'C:\\Users\\dev\\AppData\\Roaming\\Workscribe',
      })
    }
  )

  it('follows a moved app data folder', () => {
    expect(windowsDirsWith([], { LOCALAPPDATA: 'D:\\Local', APPDATA: 'D:\\Roaming' })).toMatchObject({
      dataDir: 'D:\\Local\\Workscribe',
      configDir: 'D:\\Roaming\\Workscribe',
    })
  })

  it.each(['workscribe.db', 'config.json'])('keeps ~\\.workscribe for an install that has its %s there', (file) => {
    const legacy = windowsDirsWith([`${WINDOWS_LEGACY}\\${file}`])
    expect(legacy).toEqual({
      legacyDir: WINDOWS_LEGACY,
      dataDir: WINDOWS_LEGACY,
      configDir: WINDOWS_LEGACY,
      stateDir: WINDOWS_LEGACY,
    })
  })

  it.each([
    ['workscribe.db', 'C:\\Users\\dev\\.local\\share\\workscribe\\workscribe.db'],
    ['config.json', 'C:\\Users\\dev\\.config\\workscribe\\config.json'],
  ])('keeps a store from the XDG layout, found by its %s, rather than start an empty one', (_name, file) => {
    expect(windowsDirsWith([file])).toEqual({
      legacyDir: WINDOWS_LEGACY,
      dataDir: 'C:\\Users\\dev\\.local\\share\\workscribe',
      configDir: 'C:\\Users\\dev\\.config\\workscribe',
      stateDir: 'C:\\Users\\dev\\.local\\state\\workscribe',
    })
  })

  it.each(['dataDir', 'configDir', 'stateDir'] as const)(
    'keeps the XDG layout when only its %s exists, as init or an interrupted uninstall leaves it',
    (name) => {
      const xdg = {
        dataDir: 'C:\\Users\\dev\\.local\\share\\workscribe',
        configDir: 'C:\\Users\\dev\\.config\\workscribe',
        stateDir: 'C:\\Users\\dev\\.local\\state\\workscribe',
      }
      expect(windowsDirsWith([xdg[name]])).toEqual({ legacyDir: WINDOWS_LEGACY, ...xdg })
    }
  )

  it('keeps ~\\.workscribe ahead of a store from the XDG layout', () => {
    expect(
      windowsDirsWith([`${WINDOWS_LEGACY}\\config.json`, 'C:\\Users\\dev\\.local\\share\\workscribe\\workscribe.db'])
        .dataDir
    ).toBe(WINDOWS_LEGACY)
  })

  it('is not a legacy install because ~\\.workscribe or its alerts file exists', () => {
    expect(windowsDirsWith([WINDOWS_LEGACY, `${WINDOWS_LEGACY}\\alerts.pending`]).dataDir).toBe(
      'C:\\Users\\dev\\AppData\\Local\\Workscribe'
    )
  })

  it.each(['darwin', 'linux'] as const)('ignores LOCALAPPDATA and APPDATA on %s', (platform) => {
    const dirs = resolveDataDirs({
      homeDir: HOME,
      env: { LOCALAPPDATA: '/x', APPDATA: '/y' },
      exists: () => false,
      platform,
    })
    expect(dirs).toEqual(XDG)
  })
})

describe('alertsDirOf', () => {
  const dirs = {
    legacyDir: '/home/dev/.workscribe',
    dataDir: '/data/workscribe',
    configDir: '/config/workscribe',
    stateDir: '/state/workscribe',
  }

  it('is the state folder in the Windows Known Folders, where the hook is told its path', () => {
    const knownFolders = { ...dirs, dataDir: '/state/workscribe' }
    expect(alertsDirOf(knownFolders, 'win32')).toBe('/state/workscribe')
  })

  it.each(['darwin', 'linux'] as const)('is ~/.workscribe on %s, where the shell hooks look for it', (platform) => {
    expect(alertsDirOf(dirs, platform)).toBe('/home/dev/.workscribe')
  })

  it('is ~\\.workscribe for a Windows store in the XDG layout, which Git Bash hooks look in', () => {
    const xdg = {
      legacyDir: 'C:\\h\\.workscribe',
      dataDir: 'C:\\h\\data',
      configDir: 'C:\\h\\config',
      stateDir: 'C:\\h\\state',
    }
    expect(alertsDirOf(xdg, 'win32')).toBe('C:\\h\\.workscribe')
  })

  it('is the one legacy folder for a Windows install that kept ~\\.workscribe', () => {
    const legacy = {
      legacyDir: 'C:\\h\\.workscribe',
      dataDir: 'C:\\h\\.workscribe',
      configDir: 'C:\\h\\.workscribe',
      stateDir: 'C:\\h\\.workscribe',
    }
    expect(alertsDirOf(legacy, 'win32')).toBe(legacy.legacyDir)
  })
})
