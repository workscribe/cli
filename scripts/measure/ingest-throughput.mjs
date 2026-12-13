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
import { homeEnvironment, isMainModule, readOptions, removeFolderQuietly, writeResult } from './environment.mjs'
import { measureInCheckout } from './prepare.mjs'

const DEFAULT_RECORDS = 2000
const MEASURE_FLAG_VALUE = 'run'
const WARMUP_RECORDS = 50
const RECORD_DURATION_MS = 1200
const MEASUREMENT_TIMEOUT_MS = 30 * 60 * 1000
const THIS_FILE = fileURLToPath(import.meta.url)

/** The measuring half: runs inside the checkout, under tsx, so it can load the TypeScript source. */
async function measureInProcess(options) {
  const root = options.get('--root')
  const records = options.getNumber('--records', DEFAULT_RECORDS)
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'workscribe-ingest-'))
  Object.assign(process.env, homeEnvironment(home))
  const repo = path.join(home, 'api')
  fs.mkdirSync(repo)
  execFileSync('git', ['init', '-q'], { cwd: repo })

  // Imported only now: the paths module reads the home folder when it loads
  const { captureCommand } = await import(pathToFileURL(path.join(root, 'src', 'capture', 'index.ts')).href)
  const capture = (record) =>
    captureCommand({
      command: `npm run build -- --record-${record}`,
      cwd: repo,
      exitCode: 0,
      durationMs: RECORD_DURATION_MS,
    })
  for (let record = 0; record < WARMUP_RECORDS; record++) capture(`warmup-${record}`)

  const started = performance.now()
  for (let record = 0; record < records; record++) capture(record)
  const seconds = (performance.now() - started) / 1000

  process.stdout.write(JSON.stringify({ records, seconds, recordsPerSecond: records / seconds }))
  // The database is still open in this process: Windows may refuse to delete it, and the OS clears the temp folder
  removeFolderQuietly(home)
}

/** Starts the measuring half under tsx in the checkout and returns what it printed. */
function runMeasurement({ root, records }) {
  const child = spawnSync(
    process.execPath,
    ['--import', 'tsx', THIS_FILE, '--measure', MEASURE_FLAG_VALUE, '--root', root, '--records', String(records)],
    { cwd: root, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'inherit'], timeout: MEASUREMENT_TIMEOUT_MS }
  )
  if (child.status !== 0) throw new Error(`The measurement failed (exit ${child.status})`)
  const lastLine = child.stdout.trim().split('\n').at(-1)
  return JSON.parse(lastLine)
}

function main(options) {
  const records = options.getNumber('--records', DEFAULT_RECORDS)
  writeResult(
    measureInCheckout(options, (root) => runMeasurement({ root, records })),
    options.get('--out')
  )
}

if (isMainModule(import.meta.url)) {
  const options = readOptions(process.argv.slice(2))
  if (options.get('--measure') === MEASURE_FLAG_VALUE) await measureInProcess(options)
  else main(options)
}
