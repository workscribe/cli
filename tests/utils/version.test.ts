import { describe, it, expect } from 'vitest'
import { isNewer } from '../../src/utils/version'

describe('isNewer', () => {
  it.each([
    ['3.8.0', '3.7.9'],
    ['3.8.1', '3.8.0'],
    ['4.0.0', '3.9.9'],
    ['v3.8.0', '3.7.0'],
  ])('says %s is newer than %s', (latest, current) => {
    expect(isNewer(latest, current)).toBe(true)
  })

  it.each([
    ['3.8.0', '3.8.0'],
    ['3.7.0', '3.8.0'],
    ['3.9.9', '4.0.0'],
  ])('says %s is not newer than %s', (latest, current) => {
    expect(isNewer(latest, current)).toBe(false)
  })
})
