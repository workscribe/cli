import { spawnSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

// After `uninstall`, hooks already loaded in open shells, agents and editors still call the CLI. None of it may bring
// the data folders back. These run the real entry point in a child process with a home of its own.

const ENTRY = path.resolve(__dirname, '../../src/index.ts')
const VERSION_PRELOAD = path.resolve(__dirname, '../helpers/define-version.cjs')
const SUBPROCESS_TIMEOUT_MS = 30_000
const MARKER = '.workscribe-uninstalled'

let home: string
let environment: NodeJS.ProcessEnv

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'workscribe-uninstalled-'))
  environment = {
    ...process.env,
    HOME: home,
    USERPROFILE: home,
    LOCALAPPDATA: path.join(home, 'Local'),
    APPDATA: path.join(home, 'Roaming'),
  }
  delete environment.XDG_DATA_HOME
  delete environment.XDG_STATE_HOME
  delete environment.XDG_CONFIG_HOME
  delete environment.WORKSCRIBE_DEBUG
  fs.writeFileSync(path.join(home, MARKER), '')
})

afterEach(() => {
  fs.rmSync(home, { recursive: true, force: true })
})

function workscribe(args: string[], input = '') {
  return spawnSync(process.execPath, ['--require', VERSION_PRELOAD, '--import', 'tsx', ENTRY, ...args], {
    input,
    env: environment,
    encoding: 'utf-8',
    timeout: SUBPROCESS_TIMEOUT_MS,
  })
}

const hookPayload = JSON.stringify({
  hook_event_name: 'PostToolUse',
  session_id: 'session-1',
  tool_name: 'Bash',
  tool_input: { command: 'npm test' },
  tool_response: { stdout: 'ok', stderr: '' },
  cwd: os.tmpdir(),
})

describe('after uninstall, automatic commands create nothing', () => {
  const cases: Array<[string, () => string[], string]> = [
    ['_capture', () => ['_capture', '--cmd', 'npm test', '--cwd', home, '--exit', '0'], ''],
    ['_hook', () => ['_hook', '--source', 'claude-code'], hookPayload],
    ['_ingest', () => ['_ingest'], ''],
    ['context', () => ['context', '--json'], ''],
    ['alerts --check', () => ['alerts', '--check'], ''],
    ['status', () => ['status'], ''],
  ]

  it.each(cases)(
    '%s',
    (_name, args, input) => {
      const result = workscribe(args(), input)
      expect(result.status).toBe(0)
      expect(fs.readdirSync(home)).toEqual([MARKER])
    },
    SUBPROCESS_TIMEOUT_MS
  )
})
