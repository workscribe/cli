import { describe, it, expect, vi } from 'vitest'

// Finding a command must never start a process: any use of child_process fails the test
vi.mock('child_process', () => ({
  execSync: vi.fn(() => {
    throw new Error('a process was started')
  }),
  execFileSync: vi.fn(() => {
    throw new Error('a process was started')
  }),
  spawnSync: vi.fn(() => {
    throw new Error('a process was started')
  }),
}))
vi.mock('../../src/utils/find-executable', () => ({ findExecutable: vi.fn() }))

import { isCommandInstalled } from '../../src/capture/hooks/utils'
import { findExecutable } from '../../src/utils/find-executable'

const mockFind = vi.mocked(findExecutable)

describe('isCommandInstalled', () => {
  it('returns true when the command is found on PATH', () => {
    mockFind.mockReturnValue('/usr/bin/git')

    expect(isCommandInstalled('git')).toBe(true)
    expect(mockFind).toHaveBeenCalledWith('git')
  })

  it('returns false when the command is not found', () => {
    mockFind.mockReturnValue(null)

    expect(isCommandInstalled('nonexistent-tool')).toBe(false)
  })

  it('asks about the command it is given', () => {
    mockFind.mockReturnValue('/usr/local/bin/node')

    isCommandInstalled('node')

    expect(mockFind).toHaveBeenCalledWith('node')
  })
})
