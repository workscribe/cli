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

/**
 * What the completer gives for a line when the shell passes it an empty word, as Windows PowerShell 5.1 does for a bare
 * double dash. It is called directly, with its registration caught, since TabExpansion2 decides the word itself.
 */
function offeredForEmptyWord(executable: string, line: string): string[] {
  const script = `
function Register-ArgumentCompleter { param([switch]$Native, $CommandName, $ScriptBlock) $global:Completer = $ScriptBlock }
. '${hookFile.replaceAll("'", "''")}'
$line = '${line.replaceAll("'", "''")}'
$ast = [System.Management.Automation.Language.Parser]::ParseInput($line, [ref]$null, [ref]$null).EndBlock.Statements[0].PipelineElements[0]
$results = & $global:Completer '' $ast $line.Length
Write-Output (@($results | ForEach-Object { $_.CompletionText }) -join ' ')`
  const file = path.join(root, `empty-${Math.random().toString(36).slice(2)}.ps1`)
  fs.writeFileSync(file, BYTE_ORDER_MARK + script)
  const child = spawnSync(executable, ['-NoLogo', '-NoProfile', '-NonInteractive', '-File', file], {
    encoding: 'utf-8',
    cwd: root,
  })
  const printed = (child.stdout ?? '').trim()
  return printed === '' ? [] : printed.split(' ')
}

describe.skipIf(EDITIONS.length === 0)('tab completion in a real PowerShell', () => {
  describe.each(EDITIONS)('in %s', (_name, executable) => {
    const LINES = [
      'workscribe sta',
      'workscribe STA',
      'workscribe config ',
      'workscribe summary --',
      'workscribe completions p',
      'workscribe sessions summary ',
      'workscribe zzz',
      'workscribe ',
      'workscribe summary --zz',
    ]
    let result: OfferedResult
    beforeAll(() => {
      result = offered(executable, LINES)
    })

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

    it('completes the options of the command typed so far', () => {
      expect(result.output['workscribe summary --']).toEqual(expect.arrayContaining(['--date', '--format']))
    })

    it('completes the options after a bare double dash even when the shell passes an empty word', () => {
      expect(offeredForEmptyWord(executable, 'workscribe summary --')).toEqual(
        expect.arrayContaining(['--date', '--format'])
      )
      expect(offeredForEmptyWord(executable, 'workscribe summary ')).toEqual([])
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
