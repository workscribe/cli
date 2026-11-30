import { describe, it, expect, vi, beforeEach, onTestFinished } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'

const state = vi.hoisted(() => ({ noticePath: '' }))
vi.mock('../../src/utils/paths', () => ({
  get SKILL_NOTICE_PATH() {
    return state.noticePath
  },
}))

import { readToldVersion, rememberToldVersion } from '../../src/skills/notice-told'

beforeEach(() => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'workscribe-notice-told-'))
  onTestFinished(() => fs.rmSync(folder, { recursive: true, force: true }))
  state.noticePath = path.join(folder, 'state', 'skill-notice.json')
})

describe('the version that last told the user', () => {
  it('is unknown before any notice, and is remembered with the folder made on the way', () => {
    expect(readToldVersion()).toBeNull()

    rememberToldVersion('3.8.0')

    expect(readToldVersion()).toBe('3.8.0')
  })

  it.each(['{"version":8}', 'not json', 'null'])('is unknown when the file holds %s', (content) => {
    fs.mkdirSync(path.dirname(state.noticePath), { recursive: true })
    fs.writeFileSync(state.noticePath, content)

    expect(readToldVersion()).toBeNull()
  })

  it('does not throw when it cannot write', () => {
    fs.mkdirSync(state.noticePath, { recursive: true }) // a folder where the file should go

    expect(() => rememberToldVersion('3.8.0')).not.toThrow()
  })
})
