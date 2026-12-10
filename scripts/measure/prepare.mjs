#!/usr/bin/env node
// Builds a git ref in a temporary worktree so it can be measured, and removes it afterwards.
//   node scripts/measure/prepare.mjs --ref <ref>        prints the folder of the built checkout
//   node scripts/measure/prepare.mjs --remove <folder>
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const IS_WINDOWS = process.platform === 'win32'

function run(command, args, options = {}) {
  // npm is a .cmd shim on Windows, which Node starts only through a shell; the arguments here are fixed
  return execFileSync(command, args, { stdio: ['ignore', 2, 2], shell: IS_WINDOWS && command === 'npm', ...options })
}

/** A built copy of `ref` in a temporary folder; the caller removes it with removeCheckout. */
export function prepareCheckout(ref) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'workscribe-measure-'))
  execFileSync('git', ['worktree', 'add', '--detach', folder, ref], { cwd: REPO_ROOT, stdio: 'ignore' })
  const env = { ...process.env, HUSKY: '0' } // `npm ci` runs `prepare`, which installs the git hooks: not wanted here
  run('npm', ['ci', '--no-audit', '--no-fund'], { cwd: folder, env })
  run('npm', ['run', 'build'], { cwd: folder, env })
  return folder
}

export function removeCheckout(folder) {
  try {
    execFileSync('git', ['worktree', 'remove', '--force', folder], { cwd: REPO_ROOT, stdio: 'ignore' })
  } catch {
    fs.rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  const value = (flag) => args[args.indexOf(flag) + 1]
  if (args.includes('--ref')) {
    const folder = prepareCheckout(value('--ref'))
    process.stdout.write(`${folder}\n`)
  } else if (args.includes('--remove')) {
    removeCheckout(value('--remove'))
  } else {
    console.error('Usage: prepare.mjs --ref <ref> | --remove <folder>')
    process.exit(1)
  }
}
