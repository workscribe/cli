import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('fs', () => ({
  default: {
    existsSync: vi.fn(),
    mkdirSync: vi.fn(),
    chmodSync: vi.fn(),
    readFileSync: vi.fn(),
    writeFileSync: vi.fn(),
    renameSync: vi.fn(),
  },
}))

vi.mock('../../src/utils/paths', () => ({
  CONFIG_PATH: '/home/user/.config/workscribe/config.json',
}))

import fs from 'fs'
import { readConfig } from '../../src/config'

const mockFs = fs as unknown as Record<string, ReturnType<typeof vi.fn>>

beforeEach(() => {
  mockFs.existsSync.mockReturnValue(true)
  mockFs.readFileSync.mockReset()
  mockFs.writeFileSync.mockReset()
})

describe('a config written before profiles were removed (WOR-171)', () => {
  const OLD_CONFIG = JSON.stringify({
    capture: { aiTools: false, profiles: ['python', 'developer'] },
    session: { idleTimeout: 45 },
  })

  it('reads without capture.profiles', () => {
    mockFs.readFileSync.mockReturnValue(OLD_CONFIG)

    expect(readConfig().capture).not.toHaveProperty('profiles')
  })

  it('keeps the other capture settings and the rest of the config', () => {
    mockFs.readFileSync.mockReturnValue(OLD_CONFIG)

    const config = readConfig()

    expect(config.capture.aiTools).toBe(false)
    expect(config.session.idleTimeout).toBe(45)
  })

  it('reads a config that has no capture block at all', () => {
    mockFs.readFileSync.mockReturnValue(JSON.stringify({ session: { idleTimeout: 45 } }))

    const config = readConfig()

    expect(config.capture).not.toHaveProperty('profiles')
    expect(config.capture.aiTools).toBe(true)
  })

  it.each([
    ['null', null],
    ['a list', ['python']],
    ['a string', 'on'],
  ])('does not throw when the capture block is %s', (_name, capture) => {
    mockFs.readFileSync.mockReturnValue(JSON.stringify({ capture }))

    expect(() => readConfig()).not.toThrow()
  })

  it('writes nothing when it reads: the key leaves the file with the next save', () => {
    mockFs.readFileSync.mockReturnValue(JSON.stringify({ capture: { profiles: ['go'] } }))

    readConfig()

    expect(mockFs.writeFileSync).not.toHaveBeenCalled()
  })

  it('has no profiles setting for a fresh install either', () => {
    mockFs.existsSync.mockReturnValue(false)

    expect(readConfig().capture).not.toHaveProperty('profiles')
  })
})
