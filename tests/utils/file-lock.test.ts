import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { withFileLock } from '../../src/utils/file-lock'

let folder: string
let lockPath: string

beforeEach(() => {
  folder = fs.mkdtempSync(path.join(os.tmpdir(), 'file-lock-'))
  lockPath = path.join(folder, 'x.lock')
})

afterEach(() => {
  fs.rmSync(folder, { recursive: true, force: true })
})

describe('withFileLock', () => {
  it('runs the work, returns its result and leaves no lock behind', () => {
    expect(withFileLock(lockPath, () => 42)).toBe(42)
    expect(fs.existsSync(lockPath)).toBe(false)
  })

  it('holds the lock while the work runs', () => {
    withFileLock(lockPath, () => {
      expect(fs.existsSync(lockPath)).toBe(true)
    })
  })

  it('releases the lock when the work throws', () => {
    expect(() =>
      withFileLock(lockPath, () => {
        throw new Error('boom')
      })
    ).toThrow('boom')
    expect(fs.existsSync(lockPath)).toBe(false)
  })

  it('waits for a lock that is held, then takes it', () => {
    fs.writeFileSync(lockPath, 'someone else')
    let clock = Date.now()
    const sleeps: number[] = []
    const ran: string[] = []

    withFileLock(lockPath, () => ran.push('worked'), {
      staleMs: 10_000,
      now: () => clock,
      sleep: (milliseconds) => {
        sleeps.push(milliseconds)
        clock += milliseconds
        if (sleeps.length === 3) fs.unlinkSync(lockPath) // the holder finishes
      },
    })

    expect(sleeps).toHaveLength(3)
    expect(ran).toEqual(['worked'])
    expect(fs.existsSync(lockPath)).toBe(false)
  })

  it('takes over a lock older than the stale time', () => {
    fs.writeFileSync(lockPath, 'a process that died')
    const old = new Date(Date.now() - 60_000)
    fs.utimesSync(lockPath, old, old)
    const ran: string[] = []

    withFileLock(lockPath, () => ran.push('worked'), { staleMs: 10_000, sleep: () => ran.push('slept') })

    expect(ran).toEqual(['worked'])
    expect(fs.existsSync(lockPath)).toBe(false)
  })

  it('runs the work anyway when the lock is never freed, and leaves the other holder its lock', () => {
    fs.writeFileSync(lockPath, 'someone else')
    let clock = Date.now()
    const ran: string[] = []

    withFileLock(lockPath, () => ran.push('worked'), {
      staleMs: 10_000_000,
      waitMs: 100,
      now: () => clock,
      sleep: (milliseconds) => {
        clock += milliseconds
      },
    })

    expect(ran).toEqual(['worked'])
    expect(fs.readFileSync(lockPath, 'utf-8')).toBe('someone else')
  })

  it('does not remove a lock somebody took over while the work ran', () => {
    withFileLock(lockPath, () => {
      fs.writeFileSync(lockPath, 'the new holder')
    })

    expect(fs.readFileSync(lockPath, 'utf-8')).toBe('the new holder')
  })

  it('runs the work unlocked when the lock cannot be created', () => {
    const missing = path.join(folder, 'no-such-folder', 'x.lock')

    expect(withFileLock(missing, () => 'done')).toBe('done')
  })
})
