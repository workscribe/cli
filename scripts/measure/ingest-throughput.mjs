#!/usr/bin/env node
// A ceiling for a Node ingest: how many records per second `captureCommand` writes in one process. Decryption (the
// spool's DPAPI) is not in it; scripts/measure/prompt-and-dpapi.ps1 measures that. Until `_ingest` exists this is a
// proxy for RFC §10's "background ingest throughput".
//
//   node scripts/measure/ingest-throughput.mjs --ref <git ref> [--records 2000] [--out file]
//   node scripts/measure/ingest-throughput.mjs --root <checkout with node_modules>   (default: this repo)
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { performance } from 'node:perf_hooks'
import { prepareCheckout, removeCheckout } from './prepare.mjs'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const THIS_FILE = fileURLToPath(import.meta.url)
const args = process.argv.slice(2)
const option = (flag, fallback) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : fallback)

/** The measuring half: runs inside the checkout, under tsx, so it can load the TypeScript source. */
async function measureInProcess() {
  const root = option('--root')
  const records = Number(option('--records', '2000'))
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'workscribe-ingest-'))
  Object.assign(process.env, {
    HOME: home,
    USERPROFILE: home,
    XDG_DATA_HOME: path.join(home, '.local', 'share'),
    XDG_CONFIG_HOME: path.join(home, '.config'),
    XDG_STATE_HOME: path.join(home, '.local', 'state'),
    LOCALAPPDATA: path.join(home, 'AppData', 'Local'),
  })
  const repo = path.join(home, 'api')
  fs.mkdirSync(repo)
  execFileSync('git', ['init', '-q'], { cwd: repo })

  // Imported only now: the paths module reads the home folder when it loads
  const { captureCommand } = await import(pathToFileURL(path.join(root, 'src', 'capture', 'index.ts')).href)
  const started = performance.now()
  for (let record = 0; record < records; record++) {
    captureCommand({ command: `npm run build -- --record-${record}`, cwd: repo, exitCode: 0, durationMs: 1200 })
  }
  const seconds = (performance.now() - started) / 1000
  process.stdout.write(JSON.stringify({ records, seconds, recordsPerSecond: records / seconds }))
  try {
    fs.rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  } catch {
    // The database is still open in this process and Windows won't delete it; the temporary folder is left to the OS
  }
}

if (option('--measure') === 'run') {
  await measureInProcess()
} else {
  const ref = option('--ref')
  const root = ref ? prepareCheckout(ref) : path.resolve(option('--root', REPO_ROOT))
  try {
    const child = spawnSync(
      process.execPath,
      ['--import', 'tsx', THIS_FILE, '--measure', 'run', '--root', root, '--records', option('--records', '2000')],
      { cwd: root, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'inherit'] }
    )
    if (child.status !== 0) throw new Error(`The measurement failed (exit ${child.status})`)
    const result = {
      ref: ref ?? null,
      commit: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root }).toString().trim(),
      machine: { platform: process.platform, release: os.release(), cpus: os.cpus().length, node: process.version },
      ...JSON.parse(child.stdout),
    }
    const json = JSON.stringify(result, null, 2)
    const out = option('--out')
    if (out) fs.writeFileSync(out, json)
    else process.stdout.write(`${json}\n`)
  } finally {
    if (ref) removeCheckout(root)
  }
}
