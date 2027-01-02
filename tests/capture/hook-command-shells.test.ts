import { spawnSync, type SpawnSyncReturns } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildHookCommand, type HookShell } from '../../src/capture/hooks/hook-command'

// WOR-241, R8: the commands Workscribe writes for a Windows shell run in that shell with a space in a path. The
// agents themselves are not run; what is checked is the quoting, in the real shells where they exist (cmd.exe only on
// Windows, PowerShell and bash wherever they are installed). Windows CI runs these and blocks on them (WOR-242).

const ARGUMENTS = '_hook --source claude-code'
const IS_WINDOWS = process.platform === 'win32'

let spacedFolder: string
let scriptPath: string

beforeAll(() => {
  spacedFolder = fs.mkdtempSync(path.join(os.tmpdir(), 'workscribe hook shells '))
  scriptPath = path.join(spacedFolder, 'fake workscribe.js')
  // Stands in for the CLI: it says what it was started with
  fs.writeFileSync(scriptPath, "process.stdout.write(process.argv.slice(2).join(' '))\n")
})

afterAll(() => {
  fs.rmSync(spacedFolder, { recursive: true, force: true })
})

function isAvailable(program: string, versionArguments: string[]): boolean {
  const result = spawnSync(program, versionArguments, { stdio: 'ignore', timeout: 20_000 })
  return result.error === undefined && result.status === 0
}

/** Git Bash, by its usual place on Windows (the `bash` on PATH there may be WSL's); `bash` elsewhere. */
function findBash(): string | null {
  if (!IS_WINDOWS) return isAvailable('bash', ['--version']) ? 'bash' : null
  const candidates = ['C:\\Program Files\\Git\\bin\\bash.exe', 'C:\\Program Files (x86)\\Git\\bin\\bash.exe']
  return candidates.find((candidate) => fs.existsSync(candidate)) ?? null
}

const bashPath = findBash()
const powerShellPrograms = ['pwsh', 'powershell'].filter((program) =>
  isAvailable(program, ['-NoProfile', '-NonInteractive', '-Command', '$PSVersionTable.PSVersion.Major'])
)

function commandFor(shell: HookShell): string {
  return buildHookCommand({ nodePath: process.execPath, binaryPath: scriptPath, args: ARGUMENTS, shell })
}

function expectScriptRan(result: SpawnSyncReturns<string>): void {
  expect(result.error).toBeUndefined()
  expect(result.stderr).toBe('')
  expect(result.stdout).toBe(ARGUMENTS)
  expect(result.status).toBe(0)
}

describe('the cmd.exe form', () => {
  // Node's shell launcher starts `cmd.exe /d /s /c "<command>"`: /s removes the outer pair it adds, so the command's own
  // quotes stay. How Antigravity starts cmd.exe is not documented (see the fixtures README)
  it.skipIf(!IS_WINDOWS)('runs from a path with spaces', () => {
    const result = spawnSync(commandFor('cmd'), { encoding: 'utf-8', shell: true })
    expectScriptRan(result)
  })
})

// The whole suite: a `describe` whose only test is `each` over nothing has no test, which vitest fails
describe.skipIf(powerShellPrograms.length === 0)('the PowerShell form', () => {
  it.each(powerShellPrograms)('runs from a path with spaces in %s', (program) => {
    const result = spawnSync(program, ['-NoProfile', '-NonInteractive', '-Command', commandFor('powershell')], {
      encoding: 'utf-8',
    })
    expectScriptRan(result)
  })
})

describe('the Git Bash form', () => {
  it.skipIf(bashPath === null)('runs from a path with spaces', () => {
    const result = spawnSync(bashPath as string, ['-c', commandFor('bash')], { encoding: 'utf-8' })
    expectScriptRan(result)
  })
})
