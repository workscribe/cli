import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'fs'
import { Command } from 'commander'

vi.mock('../../src/capture', () => ({ captureCommand: vi.fn(() => 'stored') }))
vi.mock('../../src/capture/git', () => ({ getRepoContext: vi.fn() }))
vi.mock('../../src/capture/spool/files', () => ({ hasSpoolFiles: vi.fn(() => true), nodeSpoolFileSystem: {} }))
vi.mock('../../src/capture/spool/ingest', () => ({ ingestSpool: vi.fn(() => ({ stored: 0 })) }))
vi.mock('../../src/config', () => ({ readConfig: vi.fn(() => ({ capture: { spool: true } })) }))
vi.mock('../../src/db', () => ({ getDb: vi.fn(), hasShellEventAt: vi.fn(() => false) }))
vi.mock('../../src/utils/paths', () => ({ SPOOL_DIR: '/state/spool', PAUSE_FLAG_PATH: '/state/paused' }))

import { captureCommand } from '../../src/capture'
import { getRepoContext } from '../../src/capture/git'
import { hasSpoolFiles } from '../../src/capture/spool/files'
import { ingestSpool, type IngestOptions } from '../../src/capture/spool/ingest'
import { readConfig } from '../../src/config'
import { hasShellEventAt } from '../../src/db'
import { registerIngest, runIngestBeforeCommand, runSpoolIngest } from '../../src/cli/spool-ingest'
import { debugLog } from '../../src/utils/logger'
import { record } from '../capture/spool/helpers'

const optionsOfRun = (): IngestOptions => vi.mocked(ingestSpool).mock.calls[0][0]

describe('runIngestBeforeCommand', () => {
  it('imports the spool folder for a short time, reading a little of each file', () => {
    runIngestBeforeCommand()

    expect(optionsOfRun()).toMatchObject({
      spoolDirectory: '/state/spool',
      budgetMs: 300,
      lockWaitMs: 500,
      readLimitBytes: 256 * 1024,
    })
  })

  it('never fails the command it runs before', () => {
    vi.mocked(ingestSpool).mockImplementationOnce(() => {
      throw new Error('SQLITE_CORRUPT')
    })

    expect(() => runIngestBeforeCommand()).not.toThrow()
    expect(debugLog).toHaveBeenCalledWith('ingest', expect.any(Error))
  })
})

describe('runSpoolIngest', () => {
  it('does nothing while capture is paused, so what ran before the pause waits', () => {
    const exists = vi.spyOn(fs, 'existsSync').mockReturnValue(true)
    try {
      expect(runSpoolIngest({ budgetMs: 300 })).toBeNull()
      expect(ingestSpool).not.toHaveBeenCalled()
    } finally {
      exists.mockRestore()
    }
  })

  it('tells a record the journal holds by when it ended and where', () => {
    runSpoolIngest({ budgetMs: 300 })
    const { isAlreadyStored } = optionsOfRun()

    isAlreadyStored?.(record({ cwd: 'C:\\work', endedAt: '2026-12-05T09:14:09.870Z' }))

    expect(hasShellEventAt).toHaveBeenCalledWith('2026-12-05T09:14:09.870Z', 'C:\\work')
  })

  describe('a Git Bash folder on Windows', () => {
    const platform = process.platform
    beforeEach(() => {
      Object.defineProperty(process, 'platform', { value: 'win32' })
    })
    afterEach(() => {
      Object.defineProperty(process, 'platform', { value: platform })
    })

    it('is stored, and looked up, as the Windows folder it is', () => {
      runSpoolIngest({ budgetMs: 300 })
      const { capture, isAlreadyStored } = optionsOfRun()

      capture(record({ shell: 'bash', cwd: '/c/Users/dev/my app' }))
      isAlreadyStored?.(record({ shell: 'bash', cwd: '/c/Users/dev/my app', endedAt: '2026-12-05T09:14:09.870Z' }))

      expect(vi.mocked(captureCommand).mock.calls.at(-1)?.[0].cwd).toBe('C:\\Users\\dev\\my app')
      expect(hasShellEventAt).toHaveBeenCalledWith('2026-12-05T09:14:09.870Z', 'C:\\Users\\dev\\my app')
    })

    it('leaves a folder that is not a drive mount as it was written', () => {
      runSpoolIngest({ budgetMs: 300 })
      optionsOfRun().capture(record({ shell: 'bash', cwd: '/tmp/build' }))

      expect(vi.mocked(captureCommand).mock.calls.at(-1)?.[0].cwd).toBe('/tmp/build')
    })

    it('never asks git about a folder it could not place, and still asks about a drive folder', () => {
      runSpoolIngest({ budgetMs: 300 })
      const { capture } = optionsOfRun()

      capture(record({ shell: 'bash', cwd: '/tmp/build' }))
      const { repoContext } = vi.mocked(captureCommand).mock.calls.at(-1)![0]
      expect(repoContext!('/tmp/build')).toMatchObject({ project: null, repoName: null })
      expect(getRepoContext).not.toHaveBeenCalled()

      repoContext!('C:\\Users\\dev')
      expect(getRepoContext).toHaveBeenCalledWith('C:\\Users\\dev', expect.anything())
    })
  })

  it('does nothing for an empty folder, without reading the configuration', () => {
    vi.mocked(hasSpoolFiles).mockReturnValueOnce(false)

    expect(runSpoolIngest({ budgetMs: 300 })).toBeNull()
    expect(readConfig).not.toHaveBeenCalled()
    expect(ingestSpool).not.toHaveBeenCalled()
  })

  it('does nothing while capture.spool is off', () => {
    vi.mocked(readConfig).mockReturnValueOnce({ capture: { spool: false } } as ReturnType<typeof readConfig>)

    expect(runSpoolIngest({ budgetMs: 300 })).toBeNull()
    expect(ingestSpool).not.toHaveBeenCalled()
  })

  it('stores a record with the time, shell, branch and exit it carries, and asks git for a folder once', () => {
    runSpoolIngest({ budgetMs: 300 })
    const { capture } = optionsOfRun()
    vi.mocked(getRepoContext).mockReturnValue({
      repoName: 'api',
      branch: 'live',
      root: '/r',
      remote: null,
    } as ReturnType<typeof getRepoContext>)

    capture(record({ shell: 'pwsh', cmd: 'npm test', ok: false, exit: 1, branch: null }))
    capture(record({ shell: 'bash', cmd: 'git status' }))

    const [first, second] = vi.mocked(captureCommand).mock.calls.map(([options]) => options)
    expect(first).toMatchObject({
      command: 'npm test',
      exitCode: 1,
      durationMs: 7757,
      dialect: 'pwsh',
      branch: null,
      capturedAt: new Date('2026-12-05T09:14:09.870Z'),
    })
    expect(second).toMatchObject({ dialect: 'posix', branch: 'main' })
    first.repoContext?.('C:\\work')
    first.repoContext?.('C:\\work')
    expect(getRepoContext).toHaveBeenCalledTimes(1)
  })

  it('reads a record that ended in the future as ending now', () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-05T10:00:00.000Z') })
    try {
      runSpoolIngest({ budgetMs: 300 })
      optionsOfRun().capture(record({ endedAt: '2026-12-05T12:00:00.000Z' }))

      expect(vi.mocked(captureCommand).mock.calls[0][0].capturedAt).toEqual(new Date('2026-12-05T10:00:00.000Z'))
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('_ingest', () => {
  const runCommand = (...args: string[]) => {
    const program = new Command()
    registerIngest(program)
    return program.parseAsync(['_ingest', ...args], { from: 'user' })
  }

  it('imports the folder the hook was told, without a data job, for a longer time', async () => {
    await runCommand('--dir', 'C:\\Users\\dev\\AppData\\Local\\Workscribe\\spool')

    expect(optionsOfRun()).toMatchObject({
      spoolDirectory: 'C:\\Users\\dev\\AppData\\Local\\Workscribe\\spool',
      budgetMs: 20_000,
    })
    expect(optionsOfRun().lockWaitMs).toBeUndefined()
  })

  it("imports the state folder's spool when it is told none, and says nothing when it fails", async () => {
    vi.mocked(ingestSpool).mockImplementationOnce(() => {
      throw new Error('boom')
    })

    await expect(runCommand()).resolves.toBeDefined()
    expect(debugLog).toHaveBeenCalledWith('_ingest', expect.any(Error))
  })
})
