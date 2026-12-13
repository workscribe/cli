// Pure helpers for the capture measurements (WOR-229): statistics, the git process count, the goals of RFC §10.

const MEDIAN = 0.5
const P95 = 0.95

/** The value at percentile `fraction` (0–1) of the samples, by nearest rank; null for no samples. */
export function percentile(samples, fraction) {
  if (samples.length === 0) return null
  const sorted = [...samples].sort((first, second) => first - second)
  const rank = Math.ceil(fraction * sorted.length)
  return sorted[Math.min(sorted.length, Math.max(1, rank)) - 1]
}

/** What a list of timings (ms) is reported as. */
export function summarizeSamples(samples) {
  if (samples.length === 0) return { count: 0, min: null, mean: null, p50: null, p95: null, max: null }
  const total = samples.reduce((sum, sample) => sum + sample, 0)
  return {
    count: samples.length,
    min: Math.min(...samples),
    mean: total / samples.length,
    p50: percentile(samples, MEDIAN),
    p95: percentile(samples, P95),
    max: Math.max(...samples),
  }
}

/**
 * How many git processes a run started, from a `GIT_TRACE2_EVENT` file (one JSON event per line). Only the top-level
 * `start` events count: a child git, or a helper git started, has a session id that nests under its parent's (`a/b`).
 */
export function countGitStarts(traceText) {
  let starts = 0
  for (const line of traceText.split('\n')) {
    if (!line.trim()) continue
    try {
      const event = JSON.parse(line)
      if (event.event === 'start' && typeof event.sid === 'string' && !event.sid.includes('/')) starts++
    } catch {
      // A line cut short by a process that was still writing is not an event
    }
  }
  return starts
}

/** The `# workscribe:hook-version N` of a hook script's text; a script without the line is version 1. */
export function hookVersionOf(scriptText) {
  const match = /^# workscribe:hook-version (\d+)/m.exec(scriptText)
  return match ? Number(match[1]) : 1
}

/** How a measured value stands against its goal. */
export const STATUS = Object.freeze({
  PASS: 'pass',
  MISS: 'miss',
  NO_GOAL: 'no-goal',
  NOT_MEASURED: 'not-measured',
})

/** Whether a measured value meets its goal: `{ max }` or `{ min }`; no goal (null) is only reported. */
export function compareToGoal(value, goal) {
  if (value === null || value === undefined) return STATUS.NOT_MEASURED
  if (!goal) return STATUS.NO_GOAL
  const meetsGoal = goal.max !== undefined ? value <= goal.max : value >= goal.min
  return meetsGoal ? STATUS.PASS : STATUS.MISS
}

/** Git processes plus the Node process itself plus the hook's own `git rev-parse` before version 3. */
export function processCreations({ gitStarts, hookVersion }) {
  const nodeProcess = 1
  const hookRevParse = hookVersion < 3 ? 1 : 0
  return {
    measuredGit: gitStarts,
    addedNode: nodeProcess,
    addedHook: hookRevParse,
    total: gitStarts + nodeProcess + hookRevParse,
  }
}

/** The goals of RFC §10 for each measure. */
export const GOALS = Object.freeze({
  promptP95Ms: { max: 5 },
  ingestPerSecond: { min: 200 },
  hookP95Ms: null,
  processesPerCapture: { max: 3 },
  dpapiPerRecordMs: { max: 1 },
  dpapiColdLoadMs: { max: 20 },
})
