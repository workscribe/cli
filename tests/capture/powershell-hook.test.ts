import { describe, it, expect } from 'vitest'
import fs from 'fs'
import path from 'path'
import {
  composePowerShellHook,
  DEFAULT_INGEST_SECONDS,
  type PowerShellHookSettings,
} from '../../src/capture/powershell-hook'
import { powerShellLiteral } from '../../src/utils/powershell-literal'

const TEMPLATE = fs.readFileSync(path.join(__dirname, '..', '..', 'shell', 'hook.ps1'), 'utf-8')
const CRYPTO = fs.readFileSync(path.join(__dirname, '..', '..', 'shell', 'spool-crypto.ps1'), 'utf-8')

const settings = (overrides: Partial<PowerShellHookSettings> = {}): PowerShellHookSettings => ({
  node: 'C:\\Program Files\\nodejs\\node.exe',
  script: 'C:\\Users\\dev\\AppData\\Roaming\\npm\\node_modules\\@workscribe\\cli\\dist\\index.js',
  spoolDirectory: 'C:\\Users\\dev\\AppData\\Local\\Workscribe\\spool',
  filtersFile: 'C:\\Users\\dev\\AppData\\Local\\Workscribe\\capture-filters.json',
  pauseFlag: 'C:\\Users\\dev\\AppData\\Local\\Workscribe\\paused',
  uninstalledFlag: 'C:\\Users\\dev\\AppData\\Local\\Workscribe\\uninstalled',
  alertsFile: 'C:\\Users\\dev\\.workscribe\\alerts.pending',
  stateDirectory: 'C:\\Users\\dev\\AppData\\Local\\Workscribe',
  ...overrides,
})

describe('composePowerShellHook', () => {
  it('fills in every setting and leaves no token', () => {
    const hook = composePowerShellHook(TEMPLATE, CRYPTO, settings())

    expect(hook).not.toMatch(/__WORKSCRIBE_/)
    expect(hook).toContain("Node          = 'C:\\Program Files\\nodejs\\node.exe'")
    expect(hook).toContain("SpoolDir      = 'C:\\Users\\dev\\AppData\\Local\\Workscribe\\spool'")
    expect(hook).toContain(`IngestSeconds = ${DEFAULT_INGEST_SECONDS}`)
  })

  it('puts the completion script in the one file, as code and once, after the prompt and before the loaded flag', () => {
    const completions = "Register-ArgumentCompleter -Native -CommandName 'workscribe' -ScriptBlock { 'it''s' }"

    const hook = composePowerShellHook(TEMPLATE, CRYPTO, settings({ completions }))

    expect(hook.split(completions)).toHaveLength(2)
    expect(hook).not.toContain('__WORKSCRIBE_COMPLETIONS__')
    expect(hook.indexOf('function global:prompt')).toBeLessThan(hook.indexOf(completions))
    expect(hook.indexOf(completions)).toBeLessThan(hook.indexOf('$global:WorkscribeHookLoaded = $true'))
  })

  it('registers nothing when it is given no completion script', () => {
    const hook = composePowerShellHook(TEMPLATE, CRYPTO, settings())

    expect(hook).not.toContain('Register-ArgumentCompleter')
    expect(hook).not.toMatch(/__WORKSCRIBE_/)
  })

  it('does not read a $ in the completion script as a replacement pattern', () => {
    const hook = composePowerShellHook(TEMPLATE, CRYPTO, settings({ completions: "$& $1 $$ '$`'" }))

    expect(hook).toContain("$& $1 $$ '$`'")
  })

  it('puts the encrypt function inside the one file, once', () => {
    const hook = composePowerShellHook(TEMPLATE, CRYPTO, settings())

    expect(hook.match(/function Protect-SpoolRecord/g)).toHaveLength(1)
    expect(hook.indexOf('function Protect-SpoolRecord')).toBeLessThan(
      hook.indexOf('$global:WorkscribeHookLoaded = $true')
    )
  })

  it('leaves the node and script empty when the install can not be pinned', () => {
    const hook = composePowerShellHook(TEMPLATE, CRYPTO, settings({ node: null, script: null }))

    expect(hook).toContain("Node          = ''")
    expect(hook).toContain("Script        = ''")
  })

  it('doubles a quote in a path, so a user called O’Brien or D’Arcy does not end the string', () => {
    const hook = composePowerShellHook(TEMPLATE, CRYPTO, settings({ spoolDirectory: "C:\\Users\\D'Arcy\\spool" }))

    expect(hook).toContain("SpoolDir      = 'C:\\Users\\D''Arcy\\spool'")
    expect(powerShellLiteral('O\u2019Brien')).toBe('O\u2019\u2019Brien')
  })

  it('does not read a $ in a path as part of a replacement', () => {
    const hook = composePowerShellHook(TEMPLATE, CRYPTO, settings({ pauseFlag: 'C:\\Users\\$&\\paused' }))

    expect(hook).toContain("PauseFlag     = 'C:\\Users\\$&\\paused'")
  })

  it('refuses a setting with a line break', () => {
    expect(() => composePowerShellHook(TEMPLATE, CRYPTO, settings({ stateDirectory: 'C:\\a\nb' }))).toThrow(
      /line break/
    )
  })

  it('keeps the import interval at a sensible least and writes it as a number', () => {
    expect(composePowerShellHook(TEMPLATE, CRYPTO, settings({ ingestSeconds: 1 }))).toContain('IngestSeconds = 5')
    expect(composePowerShellHook(TEMPLATE, CRYPTO, settings({ ingestSeconds: 120.9 }))).toContain('IngestSeconds = 120')
  })

  it('refuses a template that holds a token it was not given a value for', () => {
    expect(() => composePowerShellHook(`${TEMPLATE}\n$x = '__WORKSCRIBE_UNKNOWN__'`, CRYPTO, settings())).toThrow(
      /__WORKSCRIBE_UNKNOWN__/
    )
  })

  it('has a token for every setting the template reads', () => {
    for (const token of [
      '__WORKSCRIBE_NODE__',
      '__WORKSCRIBE_SCRIPT__',
      '__WORKSCRIBE_SPOOL_DIR__',
      '__WORKSCRIBE_FILTERS_FILE__',
      '__WORKSCRIBE_PAUSE_FLAG__',
      '__WORKSCRIBE_ALERTS_FILE__',
      '__WORKSCRIBE_STATE_DIR__',
      '__WORKSCRIBE_INGEST_SECONDS__',
      '# __WORKSCRIBE_CRYPTO__',
    ]) {
      expect(TEMPLATE).toContain(token)
    }
  })
})

describe('the PowerShell hook template', () => {
  it('uses only syntax Windows PowerShell 5.1 reads', () => {
    const code = TEMPLATE.split('\n')
      .filter((templateLine) => !templateLine.trimStart().startsWith('#'))
      .join('\n')
    expect(code).not.toMatch(/&&|\|\||\?\?|\?\.|\?\s*\(|\bForEach-Object\s+-Parallel\b|\[ordered\]|::new\(/)
  })

  it('starts the marked block the other hooks start, with its version', () => {
    expect(TEMPLATE).toContain('# workscribe:hook:start')
    expect(TEMPLATE).toMatch(/^# workscribe:hook-version 4$/m)
    expect(TEMPLATE).toContain('# workscribe:hook:end')
  })
})
