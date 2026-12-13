#!/usr/bin/env node
// Builds a git ref in a temporary worktree so it can be measured, and removes it afterwards.
//   node scripts/measure/prepare.mjs --ref <ref>        prints the folder of the built checkout
//   node scripts/measure/prepare.mjs --remove <folder>
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describeMachine, isMainModule, readOptions, REMOVE_RETRY_OPTIONS, REPO_ROOT } from './environment.mjs'

const IS_WINDOWS = process.platform === 'win32'
// npm's own output goes to standard error: standard output carries the folder this prints
const NPM_STDIO = ['ignore', 2, 2]

function runNpm(npmArguments, spawnOptions) {
  // npm is a .cmd shim on Windows, which Node starts only through a shell; the arguments here are fixed
  execFileSync('npm', npmArguments, { stdio: NPM_STDIO, shell: IS_WINDOWS, ...spawnOptions })
}

/** Removes a worktree made by prepareCheckout, and git's record of it. */
export function removeCheckout(folder) {
  try {
    execFileSync('git', ['worktree', 'remove', '--force', folder], { cwd: REPO_ROOT, stdio: 'ignore' })
  } catch {
    fs.rmSync(folder, REMOVE_RETRY_OPTIONS)
    execFileSync('git', ['worktree', 'prune'], { cwd: REPO_ROOT, stdio: 'ignore' })
  }
}

/** A built copy of `ref` in a temporary folder; the caller removes it with removeCheckout. */
export function prepareCheckout(ref) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'workscribe-measure-'))
  try {
    execFileSync('git', ['worktree', 'add', '--detach', folder, ref], { cwd: REPO_ROOT, stdio: 'ignore' })
    const environment = { ...process.env, HUSKY: '0' } // `npm ci` runs `prepare`, which installs git hooks: not wanted
    runNpm(['ci', '--no-audit', '--no-fund'], { cwd: folder, env: environment })
    runNpm(['run', 'build'], { cwd: folder, env: environment })
  } catch (error) {
    try {
      removeCheckout(folder)
    } catch {
      // The failure to report is the build's, not the clean-up's
    }
    throw error
  }
  return folder
}

/**
 * Runs `measure(root)` on a built checkout of `--ref` (removed afterwards) or on `--root` (default: this repo), and
 * returns what it gave under a header of what was measured.
 */
export function measureInCheckout(options, measure) {
  const ref = options.get('--ref')
  const root = ref ? prepareCheckout(ref) : path.resolve(options.get('--root', REPO_ROOT))
  try {
    return {
      ref: ref ?? null,
      commit: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root }).toString().trim(),
      machine: describeMachine(),
      ...measure(root),
    }
  } finally {
    if (ref) removeCheckout(root)
  }
}

if (isMainModule(import.meta.url)) {
  const options = readOptions(process.argv.slice(2))
  if (options.has('--ref')) {
    process.stdout.write(`${prepareCheckout(options.get('--ref'))}\n`)
  } else if (options.has('--remove')) {
    removeCheckout(options.get('--remove'))
  } else {
    console.error('Usage: prepare.mjs --ref <ref> | --remove <folder>')
    process.exit(1)
  }
}
