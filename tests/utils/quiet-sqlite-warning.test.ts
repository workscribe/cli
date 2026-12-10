import { describe, it, expect, vi, afterEach } from 'vitest'

const originalEmitWarning = process.emitWarning

afterEach(() => {
  process.emitWarning = originalEmitWarning
  vi.resetModules()
})

/** Installs the filter over a recording stand-in for Node's emitWarning, and returns what got through. */
async function filteredWarnings(): Promise<unknown[][]> {
  const received: unknown[][] = []
  process.emitWarning = ((...warningArguments: unknown[]) => {
    received.push(warningArguments)
  }) as typeof process.emitWarning
  await import('../../src/utils/quiet-sqlite-warning')
  return received
}

describe('quiet-sqlite-warning', () => {
  it('drops the SQLite ExperimentalWarning', async () => {
    const received = await filteredWarnings()

    process.emitWarning('SQLite is an experimental feature and might change at any time', 'ExperimentalWarning')

    expect(received).toEqual([])
  })

  it('drops it when the type is given as an options object, or the warning is an Error', async () => {
    const received = await filteredWarnings()

    process.emitWarning('SQLite is an experimental feature', { type: 'ExperimentalWarning' })
    const error = Object.assign(new Error('SQLite is an experimental feature'), { name: 'ExperimentalWarning' })
    process.emitWarning(error)

    expect(received).toEqual([])
  })

  it('passes every other warning on unchanged', async () => {
    const received = await filteredWarnings()

    process.emitWarning('Type stripping is experimental', 'ExperimentalWarning')
    process.emitWarning('SQLite is mentioned', 'DeprecationWarning')
    process.emitWarning('plain')

    expect(received).toEqual([
      ['Type stripping is experimental', 'ExperimentalWarning'],
      ['SQLite is mentioned', 'DeprecationWarning'],
      ['plain'],
    ])
  })

  it('wraps once when the module is evaluated twice', async () => {
    const received = await filteredWarnings()
    const wrapped = process.emitWarning
    vi.resetModules()

    await import('../../src/utils/quiet-sqlite-warning')
    process.emitWarning('plain')

    expect(process.emitWarning).toBe(wrapped)
    expect(received).toEqual([['plain']])
  })
})
