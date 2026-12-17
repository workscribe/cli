#!/usr/bin/env node
// What the import pays to decrypt (WOR-236, RFC §3.3 D2): Node starts Windows PowerShell once and sends it a batch of
// DPAPI-encrypted spool lines. Each sample is a fresh `powershell.exe` start, so every one is a cold start; the number
// decides how long a command that reads may wait for it (READ_COMMAND_DECRYPT_TIMEOUT_MS in src/capture/spool/dpapi.ts).
//
//   node scripts/measure/decrypt-from-node.mjs [--root <checkout with node_modules>] [--runs 10] [--out file]
//
// Windows only (DPAPI): anywhere else it writes `{ "skipped": true }`.
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { performance } from 'node:perf_hooks'
import { isMainModule, readOptions, REPO_ROOT, writeResult } from './environment.mjs'

const BATCH_SIZES = [1, 50, 500]
const DEFAULT_RUNS = 10
const MEASURE_FLAG_VALUE = 'run'
const DECRYPT_TIMEOUT_MS = 60_000
const THIS_FILE = fileURLToPath(import.meta.url)

const percentile = (values, fraction) => {
  const sorted = [...values].sort((first, second) => first - second)
  return sorted[Math.min(sorted.length, Math.max(1, Math.ceil(fraction * sorted.length))) - 1]
}

/** Encrypts `count` records with the hook's own function, in Windows PowerShell, and returns the base64 lines. */
function encryptRecords(root, count) {
  // Inside a single-quoted PowerShell string, only a quote needs escaping, and it is doubled
  const cryptoScript = path.join(root, 'shell', 'spool-crypto.ps1').replaceAll("'", "''")
  const command =
    `. '${cryptoScript}'; 1..${count} | ForEach-Object { ` +
    `Protect-SpoolRecord -Json ('{"v":1,"id":"measure:' + $_ + '","shell":"pwsh","cmd":"npm run build -- --record-' + $_ + '","cwd":"C:\\\\work","ok":true,"exit":0,` +
    `"startedAt":"2026-12-05T09:14:02.113Z","endedAt":"2026-12-05T09:14:09.870Z","branch":"main"}') }`
  const child = spawnSync(
    'powershell.exe',
    ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', command],
    { encoding: 'utf-8', maxBuffer: 256 * 1024 * 1024 }
  )
  if (child.status !== 0) throw new Error(`Could not encrypt records: ${child.stderr}`)
  const lines = child.stdout.split(/\r?\n/).filter((line) => line !== '')
  if (lines.length !== count) throw new Error(`Expected ${count} encrypted records, got ${lines.length}`)
  return lines
}

/** The measuring half: runs under tsx in the checkout, so it can load the TypeScript source. */
async function measureInProcess(options) {
  const root = path.resolve(options.get('--root', REPO_ROOT))
  const runs = options.getNumber('--runs', DEFAULT_RUNS)
  const { createDpapiDecryptor } = await import(
    pathToFileURL(path.join(root, 'src', 'capture', 'spool', 'dpapi.ts')).href
  )
  const decrypt = createDpapiDecryptor({ timeoutMs: DECRYPT_TIMEOUT_MS })
  const batches = []
  for (const records of BATCH_SIZES) {
    const lines = encryptRecords(root, records)
    const milliseconds = []
    for (let run = 0; run < runs; run++) {
      const started = performance.now()
      const answers = decrypt(lines)
      const elapsed = performance.now() - started
      // A sample that failed measured a failure, not a decrypt: it must not become a number in the table
      if (answers.length !== lines.length || answers.some((answer) => answer.kind !== 'text')) {
        throw new Error(
          `A batch of ${records} records was not decrypted (run ${run + 1}): the timings would be of a failure`
        )
      }
      milliseconds.push(elapsed)
    }
    batches.push({
      records,
      runs,
      p50: percentile(milliseconds, 0.5),
      p95: percentile(milliseconds, 0.95),
    })
  }
  process.stdout.write(JSON.stringify({ batches }))
}

function main(options) {
  if (process.platform !== 'win32') return writeResult({ skipped: true }, options.get('--out'))
  // Absolute before it is forwarded: the child runs with the checkout as its working directory
  const root = path.resolve(options.get('--root', REPO_ROOT))
  const child = spawnSync(
    process.execPath,
    [
      '--import',
      'tsx',
      THIS_FILE,
      '--measure',
      MEASURE_FLAG_VALUE,
      '--root',
      root,
      '--runs',
      String(options.getNumber('--runs', DEFAULT_RUNS)),
    ],
    { cwd: root, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'inherit'], timeout: 30 * 60 * 1000 }
  )
  if (child.status !== 0) throw new Error(`The measurement failed (exit ${child.status})`)
  writeResult(JSON.parse(child.stdout.trim().split('\n').at(-1)), options.get('--out'))
}

if (isMainModule(import.meta.url)) {
  const options = readOptions(process.argv.slice(2))
  if (options.get('--measure') === MEASURE_FLAG_VALUE) await measureInProcess(options)
  else main(options)
}
