import { describe, it, expect } from 'vitest'
import { getConfigValue, setConfigValue } from '../../src/config'
import { createTestConfig } from '../helpers/config'

describe('setConfigValue and getConfigValue for a project correction (WOR-173)', () => {
  it('sets the kind of a project by its folder, and reads it back', () => {
    const config = setConfigValue(createTestConfig(), 'projectStack./Users/me/api.kind', 'Backend')

    expect(config.projectStack).toEqual({ '/Users/me/api': { kind: 'Backend' } })
    expect(getConfigValue(config, 'projectStack./Users/me/api.kind')).toBe('Backend')
  })

  it('takes a folder whose name has dots as one path, not as nested keys', () => {
    const config = setConfigValue(createTestConfig(), 'projectStack./Users/jo.smith/my.app.kind', 'CLI')

    expect(config.projectStack).toEqual({ '/Users/jo.smith/my.app': { kind: 'CLI' } })
    expect(getConfigValue(config, 'projectStack./Users/jo.smith/my.app.kind')).toBe('CLI')
  })

  it('keeps a kind that looks like a number, or a boolean, as text', () => {
    const withNumber = setConfigValue(createTestConfig(), 'projectStack./p.kind', '2')
    const withBoolean = setConfigValue(createTestConfig(), 'projectStack./p.kind', 'true')

    expect(withNumber.projectStack?.['/p'].kind).toBe('2')
    expect(withBoolean.projectStack?.['/p'].kind).toBe('true')
  })

  it('keeps languages as typed, with their commas', () => {
    const config = setConfigValue(createTestConfig(), 'projectStack./p.languages', 'TypeScript,Go')

    expect(config.projectStack?.['/p'].languages).toBe('TypeScript,Go')
  })

  it('sets the second field of a project without losing the first', () => {
    const first = setConfigValue(createTestConfig(), 'projectStack./p.kind', 'Backend')
    const both = setConfigValue(first, 'projectStack./p.languages', 'Go')

    expect(both.projectStack).toEqual({ '/p': { kind: 'Backend', languages: 'Go' } })
  })

  it('leaves another project and the rest of the config alone', () => {
    const first = setConfigValue(createTestConfig(), 'projectStack./a.kind', 'CLI')
    const second = setConfigValue(first, 'projectStack./b.kind', 'Backend')

    expect(second.projectStack).toEqual({ '/a': { kind: 'CLI' }, '/b': { kind: 'Backend' } })
    expect(second.session).toEqual(createTestConfig().session)
  })

  it('does not change the config it is given', () => {
    const config = createTestConfig()

    setConfigValue(config, 'projectStack./p.kind', 'Backend')

    expect(config.projectStack).toBeUndefined()
  })

  describe('a config edited by hand that holds something else where the corrections go', () => {
    it.each([
      ['a string', 'text'],
      ['a number', 3],
      ['a list', ['/p']],
      ['null', null],
    ])('replaces projectStack when it is %s', (_name, projectStack) => {
      const edited = { ...createTestConfig(), projectStack } as never

      const config = setConfigValue(edited, 'projectStack./p.kind', 'Backend')

      expect(config.projectStack).toEqual({ '/p': { kind: 'Backend' } })
    })

    it.each([
      ['a string', 'text'],
      ['a list', ['x']],
      ['null', null],
    ])('replaces the entry of the project when it is %s', (_name, entry) => {
      const edited = { ...createTestConfig(), projectStack: { '/p': entry, '/q': { kind: 'CLI' } } } as never

      const config = setConfigValue(edited, 'projectStack./p.languages', 'Go')

      expect(config.projectStack).toEqual({ '/p': { languages: 'Go' }, '/q': { kind: 'CLI' } })
    })

    it('reads nothing from them', () => {
      const edited = { ...createTestConfig(), projectStack: 'text' } as never

      expect(getConfigValue(edited, 'projectStack./p.kind')).toBeUndefined()
    })
  })

  it('reads a correction that is not set as undefined', () => {
    expect(getConfigValue(createTestConfig(), 'projectStack./p.kind')).toBeUndefined()
  })

  it('still sets other keys the way it did, numbers coerced', () => {
    const config = setConfigValue(createTestConfig(), 'session.idleTimeout', '45')

    expect(config.session.idleTimeout).toBe(45)
  })
})
