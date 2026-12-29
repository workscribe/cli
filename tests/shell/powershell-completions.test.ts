// Tab completion in a real PowerShell (WOR-239): the hook as `init` writes it, started the way a new window starts,
// asked with TabExpansion2, which is the engine the Tab key uses. Windows PowerShell 5.1 runs in the Windows CI job.
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { spawnSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { Command } from 'commander'

// Most commands reach the database module: nothing here runs one
vi.mock('../../src/db', () => ({}))

import { registerAllCommands } from '../../src/cli/commands'
import { getCompletionTree } from '../../src/cli/completions'
import { composePowerShellHook } from '../../src/capture/powershell-hook'
import { powerShellCompletion } from '../../src/utils/completion-scripts'

const IS_WINDOWS = process.platform === 'win32'
const TEMPLATES = path.join(__dirname, '..', '..', 'shell')
const BYTE_ORDER_MARK = '﻿'

const EDITIONS: [string, string][] = [
  ['PowerShell 7', 'pwsh'],
  ...(IS_WINDOWS ? [['Windows PowerShell 5.1', 'powershell.exe'] as [string, string]] : []),
].filter(([, executable]) => spawnSync(executable, ['-NoLogo', '-NoProfile', '-Command', 'exit 0']).status === 0)

const STAND_IN_CRYPTO = `function Protect-SpoolRecord {
  param([string]$Json)
  [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($Json))
}`

let root: string
let hookFile: string

beforeAll(() => {
  const program = new Command()
  registerAllCommands(program)
  root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "workscribe-ps-completions-José O'Neil-")))
  const crypto = IS_WINDOWS ? fs.readFileSync(path.join(TEMPLATES, 'spool-crypto.ps1'), 'utf-8') : STAND_IN_CRYPTO
  const template = fs.readFileSync(path.join(TEMPLATES, 'hook.ps1'), 'utf-8')
  const settings = {
    node: null,
    script: null,
    spoolDirectory: path.join(root, 'spool'),
    filtersFile: path.join(root, 'capture-filters.json'),
    pauseFlag: path.join(root, 'paused'),
    uninstalledFlag: path.join(root, 'uninstalled'),
    alertsFile: path.join(root, 'alerts.pending'),
    stateDirectory: root,
  }
  hookFile = path.join(root, 'hook.ps1')
  const completions = powerShellCompletion(getCompletionTree(program))
  fs.writeFileSync(hookFile, BYTE_ORDER_MARK + composePowerShellHook(template, crypto, { ...settings, completions }))
})

afterAll(() => {
  fs.rmSync(root, { recursive: true, force: true })
})

interface OfferedResult {
  /** What Tab offered, by the line typed */
  output: Record<string, string[]>
  stderr: string
}

/** What Tab offers for each line, with the cursor at its end, after the hook is sourced. */
function offered(executable: string, lines: string[]): OfferedResult {
  const script = `
. '${hookFile.replaceAll("'", "''")}'
$lines = ConvertFrom-Json '${JSON.stringify(lines).replaceAll("'", "''")}'
foreach ($line in $lines) {
  $result = TabExpansion2 -inputScript $line -cursorColumn $line.Length
  $texts = @($result.CompletionMatches | ForEach-Object { $_.CompletionText })
  Write-Output ('[' + $line + '] ' + ($texts -join ' '))
}`
  const file = path.join(root, `ask-${Math.random().toString(36).slice(2)}.ps1`)
  fs.writeFileSync(file, BYTE_ORDER_MARK + script)
  const child = spawnSync(executable, ['-NoLogo', '-NoProfile', '-NonInteractive', '-File', file], {
    encoding: 'utf-8',
    cwd: root,
  })
  const output: Record<string, string[]> = {}
  for (const line of (child.stdout ?? '').split(/\r?\n/)) {
    const match = /^\[(.*)\] ?(.*)$/.exec(line)
    if (match) output[match[1]] = match[2] === '' ? [] : match[2].split(' ')
  }
  return { output, stderr: child.stderr ?? '' }
}

describe.skipIf(EDITIONS.length === 0)('tab completion in a real PowerShell', () => {
  describe.each(EDITIONS)('in %s', (_name, executable) => {
    const LINES = [
      'workscribe sta',
      'workscribe STA',
      'workscribe config ',
      'workscribe summary --',
      'workscribe summary --format ',
      'workscribe summary --da',
      'workscribe completions p',
      'workscribe sessions summary ',
      'workscribe zzz',
      'workscribe ',
      'workscribe summary --zz',
    ]
    let result: OfferedResult
    // One start of the shell for all the lines; a loaded CI runner takes its time
    beforeAll(() => {
      result = offered(executable, LINES)
    }, 60_000)

    it('completes a command by its prefix, whatever the case', () => {
      expect(result.output['workscribe sta']).toEqual(['status'])
      expect(result.output['workscribe STA']).toEqual(['status'])
    })

    it('offers every public command and no hidden one', () => {
      const all = result.output['workscribe ']
      expect(all).toEqual(expect.arrayContaining(['status', 'summary', 'sessions', 'init', 'uninstall']))
      expect(all).not.toContain('_capture')
      expect(all).not.toContain('_hook')
    })

    it('completes a subcommand, however deep', () => {
      expect(result.output['workscribe config ']).toEqual(expect.arrayContaining(['get', 'set']))
      expect(result.output['workscribe sessions summary ']).toContain('set')
    })

    // Windows PowerShell 5.1 gives a bare double dash to no completer at all (its own file completion takes it), so
    // the options are asked for from the first letter there
    it.runIf(executable === 'pwsh')(
      'completes the options of the command typed so far, from a bare double dash',
      () => {
        expect(result.output['workscribe summary --']).toEqual(expect.arrayContaining(['--date', '--format']))
      }
    )

    it('completes the value of an option after a space, and the option itself while it is being typed', () => {
      expect(result.output['workscribe summary --format ']).toEqual(
        expect.arrayContaining(['json', 'markdown', 'text'])
      )
      expect(result.output['workscribe summary --da']).toEqual(['--date'])
    })

    it('completes the values a command takes', () => {
      expect(result.output['workscribe completions p']).toEqual(expect.arrayContaining(['powershell', 'pwsh']))
    })

    it('offers nothing, and no error, for a word nothing starts with', () => {
      expect(result.output['workscribe zzz']).toEqual([])
      expect(result.output['workscribe summary --zz']).toEqual([])
      expect(result.stderr).toBe('')
    })
  })
})
