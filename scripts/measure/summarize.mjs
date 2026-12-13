#!/usr/bin/env node
// Turns the JSON files of a measurement run into the table of RFC §10: each measure, its value, its goal, whether it
// met it.   node scripts/measure/summarize.mjs --dir measurements/<run>
import fs from 'node:fs'
import path from 'node:path'
import { compareToGoal, GOALS, STATUS } from './lib.mjs'
import { isMainModule, readOptions } from './environment.mjs'

const EDITIONS = Object.freeze([
  { id: 'pwsh7', label: 'pwsh 7' },
  { id: 'powershell5', label: 'Windows PowerShell 5.1' },
])
const SIZES = Object.freeze(['small', 'large'])
const RESULT_TEXT = {
  [STATUS.PASS]: 'pass',
  [STATUS.MISS]: 'MISS',
  [STATUS.NO_GOAL]: 'no goal set',
  [STATUS.NOT_MEASURED]: 'not measured',
}

const fixed = (value) => (value === null || value === undefined ? '—' : value.toFixed(2))

function goalText(goal) {
  if (!goal) return 'to be set'
  return goal.max !== undefined ? `≤ ${goal.max}` : `≥ ${goal.min}`
}

function row({ measure, value, goal, unit }) {
  const shown = unit === '' && Number.isInteger(value) ? String(value) : fixed(value)
  const withUnit = (text) => `${text} ${unit}`.trim()
  const goalCell = goal ? withUnit(goalText(goal)) : goalText(goal)
  return `| ${measure} | ${withUnit(shown)} | ${goalCell} | ${RESULT_TEXT[compareToGoal(value, goal)]} |`
}

function machineLines({ before, after, editions }) {
  const machine = (after ?? before)?.machine
  if (!machine) return []
  const lines = [`Machine: ${machine.platform} ${machine.release}, ${machine.cpus} CPUs, Node ${machine.node}`]
  for (const { id, label } of EDITIONS) {
    const edition = editions[id]
    if (edition) {
      lines.push(
        `${label} ${edition.version}; Defender real-time monitoring: ${edition.defenderRealtimeMonitoring ?? 'unknown'}`
      )
    }
    if (edition && !edition.historyAvailable) {
      lines.push(
        `WARNING: ${label} could not read the command history, so its prompt numbers measured an empty command`
      )
    }
  }
  return [...lines, '']
}

function promptRows(editions) {
  const rows = []
  for (const { id, label } of EDITIONS) {
    const edition = editions[id]
    if (!edition) continue
    const prompt = (measure, timing) =>
      row({ measure: `${label}: ${measure}`, value: timing?.p95, goal: GOALS.promptP95Ms, unit: 'ms' })
    rows.push(prompt('time added to the prompt, p95, in a repo', edition.promptInRepo))
    rows.push(prompt('prompt p95 outside a repo', edition.promptOutsideRepo))
    if (edition.promptInRepoProtectedData) {
      rows.push(prompt('prompt p95 with ProtectedData added', edition.promptInRepoProtectedData))
      rows.push(prompt('prompt p95 with ConvertFrom-SecureString added', edition.promptInRepoSecureString))
    }
  }
  return rows
}

const RUN_SIDES = Object.freeze([
  { label: 'before', captureKey: 'before', ingestKey: 'beforeIngest' },
  { label: 'after', captureKey: 'after', ingestKey: 'afterIngest' },
])
const PROCESS_KINDS = Object.freeze([
  { kind: 'plain', name: 'command' },
  { kind: 'aiSession', name: 'AI-session command' },
])
const DPAPI_METHODS = Object.freeze([
  { method: 'ConvertFrom-SecureString', encrypt: 'secureStringEncrypt', decrypt: 'secureStringDecrypt' },
  { method: 'ProtectedData', encrypt: 'protectedDataEncrypt', decrypt: 'protectedDataDecrypt' },
])

function ingestRows(results) {
  return RUN_SIDES.filter(({ ingestKey }) => results[ingestKey]).map(({ label, ingestKey }) =>
    row({
      measure: `Ingest throughput, ${label} (a Node proxy, no decryption)`,
      value: results[ingestKey].recordsPerSecond,
      goal: GOALS.ingestPerSecond,
      unit: 'records/s',
    })
  )
}

function timingRows({ measure, label, summary }) {
  return [
    row({ measure: `${measure}, p50, ${label}`, value: summary.p50, goal: null, unit: 'ms' }),
    row({ measure: `${measure}, p95, ${label}`, value: summary.p95, goal: GOALS.hookP95Ms, unit: 'ms' }),
  ]
}

function captureRowsOf({ label, result }) {
  const processRows = PROCESS_KINDS.map(({ kind, name }) => {
    const { measuredGit, addedHook, total } = result.capture[kind].processes
    return row({
      measure: `Processes per ${name}, ${label} (${measuredGit} git + Node + ${addedHook} in the hook)`,
      value: total,
      goal: GOALS.processesPerCapture,
      unit: '',
    })
  })
  return [
    ...timingRows({ measure: '`_hook` Stop', label, summary: result.hook.stopPinned }),
    ...timingRows({ measure: '`_hook` PostToolUse edit', label, summary: result.hook.editPinned }),
    ...timingRows({ measure: '`_capture` end to end', label, summary: result.capture.plain.timing }),
    ...timingRows({ measure: '`_capture` AI session end to end', label, summary: result.capture.aiSession.timing }),
    ...processRows,
  ]
}

function captureRows(results) {
  return RUN_SIDES.filter(({ captureKey }) => results[captureKey]).flatMap(({ label, captureKey }) =>
    captureRowsOf({ label, result: results[captureKey] })
  )
}

function dpapiRowsOfSize({ label, dpapi, size }) {
  const bytes = `${dpapi[size].bytes} B`
  return DPAPI_METHODS.flatMap(({ method, encrypt, decrypt }) => [
    row({
      measure: `${label}: DPAPI encrypt, ${method}, ${bytes}, mean`,
      value: dpapi[size][encrypt].mean,
      goal: GOALS.dpapiPerRecordMs,
      unit: 'ms',
    }),
    row({
      measure: `${label}: DPAPI decrypt, ${method}, ${bytes}, mean`,
      value: dpapi[size][decrypt].mean,
      goal: null,
      unit: 'ms',
    }),
  ])
}

function coldLoadRows({ label, coldLoad }) {
  const startCost = (measure, added) =>
    row({ measure: `${label}: ${measure}, p50`, value: added?.p50, goal: GOALS.dpapiColdLoadMs, unit: 'ms' })
  return [
    startCost('shell-start cost of loading System.Security, beyond a first cmdlet', coldLoad.addedByAssemblyOnlyMs),
    startCost(
      'shell-start cost of System.Security + a first Protect call, beyond a first cmdlet',
      coldLoad.addedByProtectedDataMs
    ),
    startCost(
      'shell-start cost of a first ConvertFrom-SecureString, beyond a first cmdlet',
      coldLoad.addedBySecureStringMs
    ),
  ]
}

function dpapiRows(editions) {
  return EDITIONS.filter(({ id }) => editions[id]?.dpapi).flatMap(({ id, label }) => [
    ...SIZES.flatMap((size) => dpapiRowsOfSize({ label, dpapi: editions[id].dpapi, size })),
    ...coldLoadRows({ label, coldLoad: editions[id].coldLoad }),
  ])
}

function dpapiVerdictLines(editions) {
  const verdicts = []
  for (const { id, label } of EDITIONS) {
    const dpapi = editions[id]?.dpapi
    if (!dpapi) continue
    const secure = dpapi.small.secureStringEncrypt.mean
    const direct = dpapi.small.protectedDataEncrypt.mean
    const faster = direct <= secure ? 'ProtectedData.Protect' : 'ConvertFrom-SecureString'
    verdicts.push(`- ${label}: ${faster} is faster per record (${fixed(direct)} ms against ${fixed(secure)} ms)`)
  }
  return verdicts.length > 0 ? ['', 'DPAPI method:', ...verdicts] : []
}

/** The markdown report from what a run wrote: `{ before, after }` capture and ingest results, `editions` by id. */
export function buildReport(results) {
  return [
    ...machineLines(results),
    '| Measure | Value | Goal | Result |',
    '|---|---|---|---|',
    ...promptRows(results.editions),
    ...ingestRows(results),
    ...captureRows(results),
    ...dpapiRows(results.editions),
    ...dpapiVerdictLines(results.editions),
  ].join('\n')
}

function readJson(directory, name) {
  const file = path.join(directory, name)
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf-8')) : null
}

if (isMainModule(import.meta.url)) {
  const directory = readOptions(process.argv.slice(2)).get('--dir')
  if (!directory) {
    console.error('Usage: summarize.mjs --dir <measurement folder>')
    process.exit(1)
  }
  console.log(
    buildReport({
      before: readJson(directory, 'before.capture.json'),
      after: readJson(directory, 'after.capture.json'),
      beforeIngest: readJson(directory, 'before.ingest.json'),
      afterIngest: readJson(directory, 'after.ingest.json'),
      editions: Object.fromEntries(EDITIONS.map(({ id }) => [id, readJson(directory, `${id}.json`)])),
    })
  )
}
