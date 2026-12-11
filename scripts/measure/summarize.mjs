#!/usr/bin/env node
// Turns the JSON files of a measurement run into the table of RFC §10: each measure, its value, its goal, whether it
// met it.   node scripts/measure/summarize.mjs --dir measurements/<run>
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { compareToGoal, GOALS } from './lib.mjs'

const EDITIONS = [
  ['pwsh7', 'pwsh 7'],
  ['powershell5', 'Windows PowerShell 5.1'],
]
const STATUS_MARK = { pass: 'pass', miss: 'MISS', 'no-goal': 'no goal set', 'not-measured': 'not measured' }

const fixed = (value) => (value === null || value === undefined ? '—' : value.toFixed(2))
const goalText = (goal) => (!goal ? 'to be set' : goal.max !== undefined ? `≤ ${goal.max}` : `≥ ${goal.min}`)

function row(measure, value, goal, unit) {
  const status = compareToGoal(value, goal)
  const withUnit = (text) => `${text} ${unit}`.trim()
  const goalCell = goal ? withUnit(goalText(goal)) : goalText(goal)
  return `| ${measure} | ${withUnit(fixed(value))} | ${goalCell} | ${STATUS_MARK[status]} |`
}

/** The markdown report from what a run wrote: `{ before, after }` capture and ingest results, `editions` by id. */
export function buildReport({ before, after, beforeIngest, afterIngest, editions }) {
  const lines = []
  const machine = (after ?? before)?.machine
  if (machine) {
    lines.push(`Machine: ${machine.platform} ${machine.release}, ${machine.cpus} CPUs, Node ${machine.node}`)
    for (const [id, label] of EDITIONS) {
      const edition = editions[id]
      if (edition) {
        lines.push(
          `${label} ${edition.version}; Defender real-time monitoring: ${edition.defenderRealtimeMonitoring ?? 'unknown'}`
        )
      }
    }
    lines.push('')
  }
  lines.push('| Measure | Value | Goal | Result |', '|---|---|---|---|')

  for (const [id, label] of EDITIONS) {
    const edition = editions[id]
    if (!edition) continue
    lines.push(
      row(
        `${label}: time added to the prompt, p95, in a repo`,
        edition.promptInRepo?.p95 ?? null,
        GOALS.promptP95Ms,
        'ms'
      )
    )
    lines.push(
      row(`${label}: prompt p95 outside a repo`, edition.promptOutsideRepo?.p95 ?? null, GOALS.promptP95Ms, 'ms')
    )
    if (edition.promptInRepoProtectedData) {
      lines.push(
        row(
          `${label}: prompt p95 with ProtectedData added`,
          edition.promptInRepoProtectedData.p95,
          GOALS.promptP95Ms,
          'ms'
        )
      )
      lines.push(
        row(
          `${label}: prompt p95 with ConvertFrom-SecureString added`,
          edition.promptInRepoSecureString.p95,
          GOALS.promptP95Ms,
          'ms'
        )
      )
    }
  }

  for (const [label, result] of [
    ['before', beforeIngest],
    ['after', afterIngest],
  ]) {
    if (result)
      lines.push(
        row(
          `Ingest throughput, ${label} (a Node proxy, no decryption)`,
          result.recordsPerSecond,
          GOALS.ingestPerSecond,
          'records/s'
        )
      )
  }

  for (const [label, result] of [
    ['before', before],
    ['after', after],
  ]) {
    if (!result) continue
    lines.push(row(`\`_hook\` Stop, p95, ${label}`, result.hook.stopPinned.p95, GOALS.hookP95Ms, 'ms'))
    lines.push(row(`\`_hook\` PostToolUse edit, p95, ${label}`, result.hook.editPinned.p95, GOALS.hookP95Ms, 'ms'))
    lines.push(row(`\`_capture\` end to end, p95, ${label}`, result.capture.plain.timing.p95, null, 'ms'))
    lines.push(
      row(`\`_capture\` AI session end to end, p95, ${label}`, result.capture.aiSession.timing.p95, null, 'ms')
    )
    for (const [kind, name] of [
      ['plain', 'command'],
      ['aiSession', 'AI-session command'],
    ]) {
      const processes = result.capture[kind].processes
      lines.push(
        row(
          `Processes per ${name}, ${label} (${processes.measuredGit} git + Node + ${processes.addedHook} in the hook)`,
          processes.total,
          GOALS.processesPerCapture,
          ''
        )
      )
    }
  }

  for (const [id, label] of EDITIONS) {
    const dpapi = editions[id]?.dpapi
    if (!dpapi) continue
    for (const size of ['small', 'large']) {
      const sizeLabel = `${dpapi[size].bytes} B`
      lines.push(
        row(
          `${label}: DPAPI encrypt, ConvertFrom-SecureString, ${sizeLabel}, mean`,
          dpapi[size].secureStringEncrypt.mean,
          GOALS.dpapiPerRecordMs,
          'ms'
        )
      )
      lines.push(
        row(
          `${label}: DPAPI encrypt, ProtectedData.Protect, ${sizeLabel}, mean`,
          dpapi[size].protectedDataEncrypt.mean,
          GOALS.dpapiPerRecordMs,
          'ms'
        )
      )
    }
    const cold = editions[id].coldLoad
    if (cold.addedByAssemblyOnlyMs) {
      lines.push(
        row(
          `${label}: shell-start cost of loading System.Security alone, p50`,
          cold.addedByAssemblyOnlyMs.p50,
          GOALS.dpapiColdLoadMs,
          'ms'
        )
      )
    }
    lines.push(
      row(
        `${label}: shell-start cost of System.Security + a first Protect call, p50`,
        cold.addedByProtectedDataMs.p50,
        GOALS.dpapiColdLoadMs,
        'ms'
      )
    )
    lines.push(
      row(
        `${label}: shell-start cost of ConvertFrom-SecureString, p50`,
        cold.addedBySecureStringMs.p50,
        GOALS.dpapiColdLoadMs,
        'ms'
      )
    )
  }

  const faster = []
  for (const [id, label] of EDITIONS) {
    const dpapi = editions[id]?.dpapi
    if (!dpapi) continue
    const secure = dpapi.small.secureStringEncrypt.mean
    const direct = dpapi.small.protectedDataEncrypt.mean
    faster.push(
      `${label}: ${direct <= secure ? 'ProtectedData.Protect' : 'ConvertFrom-SecureString'} is faster per record (${fixed(direct)} ms against ${fixed(secure)} ms)`
    )
  }
  if (faster.length > 0) lines.push('', 'DPAPI method:', ...faster.map((text) => `- ${text}`))
  return lines.join('\n')
}

function readJson(directory, name) {
  const file = path.join(directory, name)
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf-8')) : null
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  const directory = args[args.indexOf('--dir') + 1]
  if (!directory) {
    console.error('Usage: summarize.mjs --dir <measurement folder>')
    process.exit(1)
  }
  const editions = {}
  for (const [id] of EDITIONS) editions[id] = readJson(directory, `${id}.json`)
  console.log(
    buildReport({
      before: readJson(directory, 'before.capture.json'),
      after: readJson(directory, 'after.capture.json'),
      beforeIngest: readJson(directory, 'before.ingest.json'),
      afterIngest: readJson(directory, 'after.ingest.json'),
      editions,
    })
  )
}
