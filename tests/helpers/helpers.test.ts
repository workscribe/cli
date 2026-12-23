import { describe, it, expect } from 'vitest'
import { execFileSync } from 'child_process'
import fs from 'fs'
import { isolatedGitEnv } from './git-env'

describe('isolatedGitEnv', () => {
  it('points git at an empty file, not at the null device', () => {
    const env = isolatedGitEnv()

    expect(fs.readFileSync(env.GIT_CONFIG_GLOBAL, 'utf-8')).toBe('')
    expect(env.GIT_CONFIG_NOSYSTEM).toBe('1')
  })

  it('is the same file on every call', () => {
    expect(isolatedGitEnv().GIT_CONFIG_GLOBAL).toBe(isolatedGitEnv().GIT_CONFIG_GLOBAL)
  })

  it('lets git read its configuration', () => {
    const output = execFileSync('git', ['config', '--global', '--list'], {
      encoding: 'utf-8',
      env: { ...process.env, ...isolatedGitEnv() },
    })

    expect(output).toBe('')
  })
})
