import { spawnSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

// WOR-241, RFC §6: `_hook` never exits non-zero and never prints to stderr, whatever it is given, because an agent
// shows or logs a failing hook on every prompt and tool call. These run the real entry point in a child process.

const ENTRY = path.resolve(__dirname, '../../src/index.ts')
const VERSION_PRELOAD = path.resolve(__dirname, '../helpers/define-version.cjs')
const SUBPROCESS_TIMEOUT_MS = 30_000

let workFolder: string
let environment: NodeJS.ProcessEnv

beforeAll(() => {
  workFolder = fs.mkdtempSync(path.join(os.tmpdir(), 'workscribe-hook-exit-'))
  // The data, state and config folders are all a regular file, so nothing can be created or opened under them
  const blocker = path.join(workFolder, 'not-a-folder')
  fs.writeFileSync(blocker, 'a file where a folder should be')
  environment = {
    ...process.env,
    HOME: workFolder,
    USERPROFILE: workFolder,
    XDG_DATA_HOME: blocker,
    XDG_STATE_HOME: blocker,
    XDG_CONFIG_HOME: blocker,
    LOCALAPPDATA: blocker,
    APPDATA: blocker,
  }
  delete environment.WORKSCRIBE_DEBUG
})

afterAll(() => {
  fs.rmSync(workFolder, { recursive: true, force: true })
})

function runHook(args: string[], stdin: string) {
  return spawnSync(process.execPath, ['--require', VERSION_PRELOAD, '--import', 'tsx', ENTRY, '_hook', ...args], {
    input: stdin,
    env: environment,
    encoding: 'utf-8',
    timeout: SUBPROCESS_TIMEOUT_MS,
  })
}

const claudeBashPayload = JSON.stringify({
  hook_event_name: 'PostToolUse',
  session_id: 'session-1',
  tool_name: 'Bash',
  tool_input: { command: 'npm test' },
  tool_response: { stdout: 'ok', stderr: '' },
  cwd: os.tmpdir(),
})

describe('_hook exits 0 with nothing on stderr', () => {
  const cases: Array<[string, string[], string]> = [
    ['a valid payload, with a data folder that cannot be opened', ['--source', 'claude-code'], claudeBashPayload],
    ['a valid Antigravity payload', ['--source', 'antigravity'], '{"hookEventName":"PostToolUse"}'],
    ['invalid JSON', ['--source', 'claude-code'], '{ not json'],
    ['an empty stdin', ['--source', 'claude-code'], ''],
    ['an unknown source', ['--source', 'no-such-agent'], claudeBashPayload],
    ['no source at all', [], claudeBashPayload],
    ['an unknown event', ['--source', 'claude-code', '--event', 'NoSuchEvent'], claudeBashPayload],
    ['a payload that is not an object', ['--source', 'claude-code'], '[1, 2, 3]'],
  ]

  it.each(cases)(
    '%s',
    (_name, args, stdin) => {
      const result = runHook(args, stdin)
      expect(result.error).toBeUndefined()
      expect(result.status).toBe(0)
      expect(result.stderr).toBe('')
    },
    SUBPROCESS_TIMEOUT_MS
  )

  it(
    'when its stdin is closed before it reads anything',
    () => {
      const result = spawnSync(
        process.execPath,
        ['--require', VERSION_PRELOAD, '--import', 'tsx', ENTRY, '_hook', '--source', 'claude-code'],
        { env: environment, encoding: 'utf-8', timeout: SUBPROCESS_TIMEOUT_MS, stdio: ['ignore', 'pipe', 'pipe'] }
      )
      expect(result.status).toBe(0)
      expect(result.stderr).toBe('')
    },
    SUBPROCESS_TIMEOUT_MS
  )
})
