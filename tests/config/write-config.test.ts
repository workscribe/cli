import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'fs'
import path from 'path'

const configFolder = vi.hoisted(() => `${process.env.TMPDIR ?? '/tmp'}/write-config-${process.pid}`)
const stateFolder = `${configFolder}-state`

vi.mock('../../src/utils/paths', () => ({
  CONFIG_PATH: `${configFolder}/config.json`,
  CAPTURE_FILTERS_PATH: `${configFolder}-state/capture-filters.json`,
}))

import { readConfig, writeConfig } from '../../src/config'
import { createTestConfig } from '../helpers/config'
import { readCaptureFilters } from '../../src/capture/capture-filters'
import { itPosixOnly } from '../helpers/posix-only'

const CONFIG_PATH = `${configFolder}/config.json`

beforeEach(() => {
  fs.rmSync(configFolder, { recursive: true, force: true })
  fs.rmSync(stateFolder, { recursive: true, force: true })
})

afterEach(() => {
  vi.restoreAllMocks()
  fs.rmSync(configFolder, { recursive: true, force: true })
  fs.rmSync(stateFolder, { recursive: true, force: true })
})

describe('writeConfig', () => {
  it('saves a config that reads back, with the excluded folders', () => {
    const config = createTestConfig()
    writeConfig({ ...config, capture: { ...config.capture, excludePaths: ['/work/client'] } })

    expect(readConfig().capture.excludePaths).toEqual(['/work/client'])
  })

  it('leaves capture.profiles out of the file when an old config is read and saved again (WOR-171)', () => {
    fs.mkdirSync(configFolder, { recursive: true })
    fs.writeFileSync(CONFIG_PATH, JSON.stringify({ capture: { aiTools: false, profiles: ['python'] } }))

    writeConfig(readConfig())

    const saved = fs.readFileSync(CONFIG_PATH, 'utf-8')
    expect(saved).not.toContain('profiles')
    expect(JSON.parse(saved).capture.aiTools).toBe(false)
  })

  it('writes a file beside the config and renames it over, never writing the config in place', () => {
    const writeSpy = vi.spyOn(fs, 'writeFileSync')
    const renameSpy = vi.spyOn(fs, 'renameSync')

    writeConfig(createTestConfig())

    const writtenPath = String(writeSpy.mock.calls[0][0])
    expect(writtenPath).not.toBe(CONFIG_PATH)
    expect(path.dirname(writtenPath)).toBe(path.dirname(CONFIG_PATH))
    expect(renameSpy).toHaveBeenCalledWith(writtenPath, CONFIG_PATH)
  })

  it('leaves no temporary file behind', () => {
    writeConfig(createTestConfig())

    expect(fs.readdirSync(configFolder)).toEqual(['config.json'])
  })

  itPosixOnly('WOR-253: Windows has no file mode bits', 'keeps the config private', () => {
    writeConfig(createTestConfig())

    expect(fs.statSync(CONFIG_PATH).mode & 0o777).toBe(0o600)
  })

  it('keeps the old config when the new one cannot be written', () => {
    const config = createTestConfig()
    writeConfig({ ...config, capture: { ...config.capture, excludePaths: ['/work/client'] } })
    vi.spyOn(fs, 'writeFileSync').mockImplementation(() => {
      throw new Error('disk full')
    })

    expect(() => writeConfig(createTestConfig())).toThrow('disk full')
    expect(readConfig().capture.excludePaths).toEqual(['/work/client'])
  })

  it('keeps the file a spooling shell reads equal to the excluded folders', () => {
    const config = createTestConfig()
    const filtersPath = `${stateFolder}/capture-filters.json`

    writeConfig({ ...config, capture: { ...config.capture, excludePaths: ['/work/client', '/work/other'] } })
    expect(readCaptureFilters(filtersPath)?.excludePaths).toEqual(['/work/client', '/work/other'])

    writeConfig({ ...config, capture: { ...config.capture, excludePaths: ['/work/other'] } })
    expect(readCaptureFilters(filtersPath)?.excludePaths).toEqual(['/work/other'])
  })

  it('still saves the config when the file cannot be written', () => {
    fs.writeFileSync(stateFolder, 'a file where the folder should be')
    const config = createTestConfig()

    expect(() => writeConfig({ ...config, capture: { ...config.capture, excludePaths: ['/work/a'] } })).not.toThrow()
    expect(readConfig().capture.excludePaths).toEqual(['/work/a'])
  })
})
