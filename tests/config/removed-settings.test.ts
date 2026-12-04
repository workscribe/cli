import { describe, it, expect } from 'vitest'
import {
  isRemovedProfilesSetting,
  isRemovedTelemetrySetting,
  withoutRemovedProfiles,
} from '../../src/config/removed-settings'

describe('isRemovedTelemetrySetting', () => {
  it.each(['telemetry', 'telemetry.enabled', 'telemetry.installId', 'Telemetry.Enabled', 'TELEMETRY'])(
    'says %s is a removed setting',
    (key) => {
      expect(isRemovedTelemetrySetting(key)).toBe(true)
    }
  )

  it.each(['telemetryX', 'session.telemetry', 'tickets.pattern', 'capture.ignore'])(
    'says %s is not a removed setting',
    (key) => {
      expect(isRemovedTelemetrySetting(key)).toBe(false)
    }
  )
})

describe('isRemovedProfilesSetting', () => {
  it.each(['capture.profiles', 'capture.profiles.0', 'Capture.Profiles', 'CAPTURE.PROFILES.flutter'])(
    'says %s is a removed setting',
    (key) => {
      expect(isRemovedProfilesSetting(key)).toBe(true)
    }
  )

  it.each(['capture.profilesX', 'profiles', 'capture.ignore', 'session.capture.profiles', 'capture'])(
    'says %s is not a removed setting',
    (key) => {
      expect(isRemovedProfilesSetting(key)).toBe(false)
    }
  )
})

describe('withoutRemovedProfiles', () => {
  it('drops capture.profiles and keeps the rest of capture and of the config', () => {
    const parsed = { session: { idleTimeout: 45 }, capture: { aiTools: false, profiles: ['go'] } }

    expect(withoutRemovedProfiles(parsed)).toEqual({ session: { idleTimeout: 45 }, capture: { aiTools: false } })
  })

  it('does not change the object it is given', () => {
    const parsed = { capture: { profiles: ['go'] } }

    withoutRemovedProfiles(parsed)

    expect(parsed).toEqual({ capture: { profiles: ['go'] } })
  })

  it.each([
    ['no capture', { session: { idleTimeout: 45 } }],
    ['a null capture', { capture: null }],
    ['a capture that is not an object', { capture: 'on' }],
    ['a capture that is a list', { capture: ['go'] }],
  ])('returns a config with %s as it is', (_name, parsed) => {
    expect(withoutRemovedProfiles(parsed)).toBe(parsed)
  })
})
