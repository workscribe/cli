import { describe, it, expect, afterAll } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { resolveWorkscribeBinary } from '../../src/capture/shell-hook'

// The same questions as in shell-hook.test.ts, with real files and links instead of a mocked file system
const folder = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'workscribe-resolve-')))

afterAll(() => {
  fs.rmSync(folder, { recursive: true, force: true })
})

function makeScript(...segments: string[]): string {
  const script = path.join(folder, ...segments)
  fs.mkdirSync(path.dirname(script), { recursive: true })
  fs.writeFileSync(script, '#!/usr/bin/env node\n')
  return script
}

describe.skipIf(process.platform === 'win32')('resolveWorkscribeBinary with real links', () => {
  it('pins the symlink npm makes in its bin folder, not the file it leads to', () => {
    const script = makeScript('global', 'lib', 'node_modules', '@workscribe', 'cli', 'dist', 'index.js')
    const link = path.join(folder, 'global', 'bin', 'workscribe')
    fs.mkdirSync(path.dirname(link), { recursive: true })
    fs.symlinkSync(script, link)

    expect(resolveWorkscribeBinary(link)).toBe(link)
  })

  it('pins a script run directly', () => {
    const script = makeScript('direct', 'dist', 'index.js')

    expect(resolveWorkscribeBinary(script)).toBe(script)
  })

  it('is null for a link to something that is not JavaScript', () => {
    const shim = path.join(folder, 'shim', 'pnpm-workscribe')
    fs.mkdirSync(path.dirname(shim), { recursive: true })
    fs.writeFileSync(shim, '#!/bin/sh\n')
    const link = path.join(folder, 'shim', 'workscribe')
    fs.symlinkSync(shim, link)

    expect(resolveWorkscribeBinary(link)).toBeNull()
  })

  it('is null for a link into an npx cache, however it is reached', () => {
    const script = makeScript('cache', '_npx', 'abc123', 'node_modules', '@workscribe', 'cli', 'dist', 'index.js')
    const link = path.join(folder, 'elsewhere', 'workscribe')
    fs.mkdirSync(path.dirname(link), { recursive: true })
    fs.symlinkSync(script, link)

    expect(resolveWorkscribeBinary(script)).toBeNull()
    expect(resolveWorkscribeBinary(link)).toBeNull()
  })

  it('is null for a pnpm store or Volta image path, which holds the version and moves on upgrade', () => {
    const pnpm = makeScript('pnpm', 'node_modules', '.pnpm', '@workscribe+cli@1.0.0', 'node_modules', 'x', 'index.js')
    const volta = makeScript('volta', 'tools', 'image', 'packages', '@workscribe', 'cli', 'index.js')

    expect(resolveWorkscribeBinary(pnpm)).toBeNull()
    expect(resolveWorkscribeBinary(volta)).toBeNull()
  })

  it('is null for a path that is not there', () => {
    expect(resolveWorkscribeBinary(path.join(folder, 'nothing', 'workscribe'))).toBeNull()
  })

  it('makes a relative path absolute, as the shell started it', () => {
    const script = makeScript('relative', 'dist', 'index.js')
    const relative = path.relative(process.cwd(), script)

    expect(resolveWorkscribeBinary(relative)).toBe(script)
  })
})
