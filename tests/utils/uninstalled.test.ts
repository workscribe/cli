import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The suite's setup replaces this module; here the real one is under test
vi.unmock('../../src/utils/uninstalled')

import { clearUninstalled, isUninstalled, markUninstalled, uninstalledFlagPath } from '../../src/utils/uninstalled'

let home: string

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'workscribe-marker-'))
  vi.spyOn(os, 'homedir').mockReturnValue(home)
})

afterEach(() => {
  vi.restoreAllMocks()
  fs.rmSync(home, { recursive: true, force: true })
})

describe('the uninstalled marker', () => {
  it('is in the home folder, outside every folder uninstall deletes', () => {
    expect(uninstalledFlagPath()).toBe(path.join(home, '.workscribe-uninstalled'))
  })

  it('is set, seen and cleared, and clearing twice is fine', () => {
    expect(isUninstalled()).toBe(false)

    markUninstalled()
    expect(isUninstalled()).toBe(true)

    clearUninstalled()
    clearUninstalled()
    expect(isUninstalled()).toBe(false)
  })
})
