import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { spawnSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { createDpapiDecryptor } from '../../src/capture/spool/dpapi'
import { decodeSpoolLines, parseSpoolLine, type SpoolRecord } from '../../src/capture/spool/record'
import { askPowerShell } from '../../src/capture/powershell-profile'
import {
  composeInstalledHook,
  installIntoProfile,
  powerShellHookFileIn,
  removeFromProfile,
  removeHookFile,
  writeHookFile,
} from '../../src/capture/powershell-install'
import { encodeProfile, readProfile } from '../../src/capture/profile-file'
import type { PowerShellTarget } from '../../src/capture/shell-targets'

// The block `init` writes, in a real PowerShell: install into a profile whose folder has a space, an accent and an
// apostrophe, start a session that sources that profile, and check a command is captured; then take the block out and
// check the profile is as it was. Off Windows the encrypt step is a base64 stand-in, because DPAPI is Windows only.
const TEMPLATES = path.join(__dirname, '..', '..', 'shell')
const IS_WINDOWS = process.platform === 'win32'
vi.setConfig({ testTimeout: 60_000 })

const STAND_IN_CRYPTO = `function Protect-SpoolRecord {
  param([Parameter(Mandatory = $true)][string]$Json)
  return [Convert]::ToBase64String([System.Text.UTF8Encoding]::new($false).GetBytes($Json))
}`
const BYTE_ORDER_MARK = '﻿'
const quoted = (text: string): string => `'${text.replaceAll("'", "''")}'`

function isInstalled(executable: string): boolean {
  return spawnSync(executable, ['-NoLogo', '-NoProfile', '-Command', 'exit 0']).status === 0
}

const EDITIONS: [string, string][] = [
  ['PowerShell 7', 'pwsh'],
  ...(IS_WINDOWS ? [['Windows PowerShell 5.1', 'powershell.exe'] as [string, string]] : []),
].filter(([, executable]) => isInstalled(executable))

interface Sandbox {
  root: string
  /** A folder with a space, an accent and an apostrophe, where the profile and the data folder are */
  home: string
  profile: string
  dataFolder: string
  stateFolder: string
  repo: string
}

function makeSandbox(): Sandbox {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'workscribe-ps-profile-')))
  const home = path.join(root, "José O'Neil")
  const repo = path.join(root, 'repo')
  fs.mkdirSync(home, { recursive: true })
  fs.mkdirSync(repo)
  const stateFolder = path.join(home, 'state')
  fs.mkdirSync(stateFolder)
  return {
    root,
    home,
    profile: path.join(home, 'Documents', 'PowerShell', 'profile.ps1'),
    dataFolder: path.join(home, 'data'),
    stateFolder,
    repo,
  }
}

function targetOf(sandbox: Sandbox): PowerShellTarget {
  return { name: 'pwsh', rcFile: sandbox.profile, executable: 'pwsh', executionPolicy: 'RemoteSigned' }
}

/** What `init` does for one edition: the hook file, then the block. */
async function install(sandbox: Sandbox): Promise<string> {
  const hookFile = powerShellHookFileIn(sandbox.dataFolder)
  const crypto = IS_WINDOWS ? fs.readFileSync(path.join(TEMPLATES, 'spool-crypto.ps1'), 'utf-8') : STAND_IN_CRYPTO
  writeHookFile(
    hookFile,
    composeInstalledHook(
      { template: fs.readFileSync(path.join(TEMPLATES, 'hook.ps1'), 'utf-8'), crypto },
      {
        node: null,
        script: null,
        spoolDirectory: path.join(sandbox.stateFolder, 'spool'),
        filtersFile: path.join(sandbox.stateFolder, 'capture-filters.json'),
        pauseFlag: path.join(sandbox.stateFolder, 'paused'),
        uninstalledFlag: path.join(sandbox.stateFolder, 'uninstalled'),
        alertsFile: path.join(sandbox.root, 'alerts.pending'),
        stateDirectory: sandbox.stateFolder,
      }
    )
  )
  const outcome = await installIntoProfile({ target: targetOf(sandbox), hookFile })
  expect(['installed', 'unchanged', 'updated']).toContain(outcome.kind)
  return hookFile
}

/** Starts PowerShell, sources the profile the way a new window does, types one command and shows the prompt. */
function session(executable: string, sandbox: Sandbox): { output: string; status: number | null } {
  const script = `
. ${quoted(sandbox.profile)}
Set-Location -LiteralPath ${quoted(sandbox.repo)}
Add-History -InputObject ([pscustomobject]@{
  CommandLine = 'npm test'; ExecutionStatus = 'Completed'
  StartExecutionTime = [DateTime]::Now.AddSeconds(-1); EndExecutionTime = [DateTime]::Now })
$null = prompt
Write-Output ('profile-marker=' + $global:ProfileMarker)
`
  const scriptFile = path.join(sandbox.root, 'session.ps1')
  fs.writeFileSync(scriptFile, BYTE_ORDER_MARK + script)
  const policy = IS_WINDOWS ? ['-ExecutionPolicy', 'Bypass'] : []
  const child = spawnSync(executable, ['-NoLogo', '-NoProfile', '-NonInteractive', ...policy, '-File', scriptFile], {
    encoding: 'utf-8',
  })
  return { output: `${child.stdout}${child.stderr}`, status: child.status }
}

function spooledCommands(sandbox: Sandbox): string[] {
  const folder = path.join(sandbox.stateFolder, 'spool')
  if (!fs.existsSync(folder)) return []
  const lines = fs
    .readdirSync(folder)
    .filter((name) => name.endsWith('.jsonl'))
    .flatMap((name) => fs.readFileSync(path.join(folder, name), 'utf-8').split('\n'))
    .filter((line) => line !== '')
  const decoded = IS_WINDOWS
    ? decodeSpoolLines(lines, createDpapiDecryptor({ timeoutMs: 30_000 }))
    : lines.map((line) => ({ kind: 'text' as const, text: Buffer.from(line, 'base64').toString('utf-8') }))
  return decoded.map((entry) => (parseSpoolLine(entry.kind === 'text' ? entry.text : '') as SpoolRecord).cmd)
}

let sandbox: Sandbox

beforeEach(() => {
  sandbox = makeSandbox()
})
afterEach(() => {
  fs.rmSync(sandbox.root, { recursive: true, force: true })
})

describe.skipIf(EDITIONS.length === 0)('the PowerShell profile block', () => {
  describe.each(EDITIONS)('in %s', (_name, executable) => {
    it('captures a command in a new session after init made the profile and the hook', async () => {
      await install(sandbox)

      const result = session(executable, sandbox)

      expect(result.status).toBe(0)
      expect(spooledCommands(sandbox)).toEqual(['npm test'])
    })

    it('adds to a profile Windows PowerShell wrote as UTF-16, which still runs, and removes cleanly', async () => {
      const original = '$global:ProfileMarker = "from-the-user"\r\nSet-Alias g git\r\n'
      fs.mkdirSync(path.dirname(sandbox.profile), { recursive: true })
      fs.writeFileSync(
        sandbox.profile,
        encodeProfile({ text: original.replaceAll('\r\n', '\n'), encoding: 'utf16le', eol: '\r\n' })
      )

      await install(sandbox)
      const afterInstall = session(executable, sandbox)

      expect(afterInstall.status).toBe(0)
      expect(afterInstall.output).toContain('profile-marker=from-the-user')
      expect(spooledCommands(sandbox)).toEqual(['npm test'])
      expect(readProfile(sandbox.profile)).toMatchObject({ encoding: 'utf16le', eol: '\r\n' })

      const removal = removeFromProfile(targetOf(sandbox))
      expect(removal.kind).toBe('removed')
      expect(removeHookFile(powerShellHookFileIn(sandbox.dataFolder))).toBe(true)
      fs.rmSync(path.join(sandbox.stateFolder, 'spool'), { recursive: true, force: true })

      const afterRemoval = session(executable, sandbox)

      expect(afterRemoval.status).toBe(0)
      expect(afterRemoval.output).toContain('profile-marker=from-the-user')
      expect(spooledCommands(sandbox)).toEqual([])
      expect(readProfile(sandbox.profile)).toMatchObject({
        text: original.replaceAll('\r\n', '\n'),
        encoding: 'utf16le',
        eol: '\r\n',
      })
    })

    it('starts without a word when the hook file is gone, since the block checks for it first', async () => {
      const hookFile = await install(sandbox)
      fs.rmSync(hookFile)

      const result = session(executable, sandbox)

      expect(result.status).toBe(0)
      expect(result.output.trim()).toBe('profile-marker=')
    })

    it('installing twice leaves one block', async () => {
      await install(sandbox)
      await install(sandbox)

      const text = readProfile(sandbox.profile)!.text
      expect(text.match(/# workscribe:hook:start/g)).toHaveLength(1)
    })
  })

  it.skipIf(IS_WINDOWS)(
    'asks the shell for its profile in a home folder with a space, an accent and an apostrophe',
    () => {
      const answer = askPowerShell('pwsh', (file, args, timeoutMs) => {
        const child = spawnSync(file, args, {
          encoding: 'utf-8',
          timeout: timeoutMs,
          env: { ...process.env, HOME: sandbox.home, XDG_CONFIG_HOME: '' },
        })
        return { status: child.status, stdout: child.stdout }
      })

      expect(answer).not.toBeNull()
      expect(answer!.profilePath).toBe(path.join(sandbox.home, '.config', 'powershell', 'profile.ps1'))
      expect(answer!.executionPolicy).toBeTruthy()
    }
  )

  it.runIf(IS_WINDOWS)('asks each edition for its real profile and policy', () => {
    for (const [, executable] of EDITIONS) {
      const answer = askPowerShell(executable)

      const why = answer
        ? ''
        : (() => {
            const child = spawnSync(
              executable,
              ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', 'Get-ExecutionPolicy'],
              {
                encoding: 'utf-8',
                windowsHide: true,
              }
            )
            return `status ${child.status}, out ${child.stdout}, err ${child.stderr}, PSModulePath ${process.env.PSModulePath?.slice(0, 200)}`
          })()
      expect(answer, `${executable} gave no answer: ${why}`).not.toBeNull()
      expect(answer?.profilePath).toMatch(/profile\.ps1$/)
      expect(path.win32.isAbsolute(answer!.profilePath)).toBe(true)
      expect(answer!.executionPolicy).toBeTruthy()
    }
  })
})
