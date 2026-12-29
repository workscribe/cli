import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { log } from '../../src/utils/logger'
import { installPowerShell, type PowerShellStepDeps } from '../../src/cli/init-powershell'
import { powerShellHookFileIn } from '../../src/capture/powershell-install'
import { readProfile } from '../../src/capture/profile-file'
import type { PowerShellTarget } from '../../src/capture/shell-targets'

const mockLog = log as unknown as Record<string, ReturnType<typeof vi.fn>>

let root: string
let templateDirectory: string

function editionAt(name: string, executionPolicy: string | null = 'RemoteSigned'): PowerShellTarget {
  return {
    name,
    rcFile: path.join(root, name, 'Documents', 'profile.ps1'),
    executable: name,
    executionPolicy,
  }
}

function depsFor(targets: PowerShellTarget[], overrides: Partial<PowerShellStepDeps> = {}): PowerShellStepDeps {
  return {
    find: () => ({ targets, unanswered: [] }),
    confirmUpdate: async () => true,
    templateDirectory,
    dataFolder: path.join(root, 'data'),
    binaryPath: '/npm/bin/workscribe',
    nodePath: '/usr/bin/node',
    settings: {
      spoolDirectory: path.join(root, 'state', 'spool'),
      filtersFile: path.join(root, 'state', 'capture-filters.json'),
      pauseFlag: path.join(root, 'state', 'paused'),
      uninstalledFlag: path.join(root, 'uninstalled'),
      alertsFile: path.join(root, 'alerts.pending'),
      stateDirectory: path.join(root, 'state'),
      completions: "Register-ArgumentCompleter -Native -CommandName 'workscribe' -ScriptBlock { }",
    },
    ...overrides,
  }
}

const hookFileText = (): string => fs.readFileSync(powerShellHookFileIn(path.join(root, 'data')), 'utf-8')
const messages = (method: string): string[] => mockLog[method].mock.calls.map((call) => String(call[0]))

beforeEach(() => {
  vi.clearAllMocks()
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'workscribe-init-ps-'))
  templateDirectory = path.join(root, 'templates')
  fs.mkdirSync(templateDirectory)
  fs.copyFileSync(path.join(__dirname, '..', '..', 'shell', 'hook.ps1'), path.join(templateDirectory, 'hook.ps1'))
  fs.writeFileSync(
    path.join(templateDirectory, 'spool-crypto.ps1'),
    'function Protect-SpoolRecord { param($Json) $Json }'
  )
})

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true })
})

describe('installPowerShell', () => {
  it('writes the hook file once and a block into the profile of each edition', async () => {
    const editions = [editionAt('pwsh'), editionAt('powershell')]

    const installed = await installPowerShell(null, depsFor(editions))

    expect(installed.map((target) => target.name)).toEqual(['pwsh', 'powershell'])
    for (const edition of editions) {
      expect(readProfile(edition.rcFile)?.text).toContain('# workscribe:hook:start')
    }
    expect(messages('success')).toHaveLength(2)
    const bytes = fs.readFileSync(powerShellHookFileIn(path.join(root, 'data')))
    expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf])
  })

  it('puts tab completion in the hook file and says so (WOR-239)', async () => {
    await installPowerShell(null, depsFor([editionAt('pwsh')]))

    expect(hookFileText()).toContain("Register-ArgumentCompleter -Native -CommandName 'workscribe'")
    expect(messages('info')).toContain('Tab completion for workscribe is part of the hook')
  })

  it('pins the hook to the Node and script it runs from, and to the spool folder', async () => {
    await installPowerShell(null, depsFor([editionAt('pwsh')]))

    const text = hookFileText()
    expect(text).toContain("Node          = '/usr/bin/node'")
    expect(text).toContain("Script        = '/npm/bin/workscribe'")
    expect(text).toContain(`SpoolDir      = '${path.join(root, 'state', 'spool')}'`)
    expect(text).toContain('function Protect-SpoolRecord')
    expect(text).not.toMatch(/__WORKSCRIBE_[A-Z_]+__/)
  })

  it('leaves the background import off when the install cannot be pinned', async () => {
    await installPowerShell(null, depsFor([editionAt('pwsh')], { binaryPath: null }))

    expect(hookFileText()).toContain("Node          = ''")
  })

  it('rewrites the hook file on every run, so a moved Node is repaired, and leaves a current profile alone', async () => {
    const edition = editionAt('pwsh')
    await installPowerShell(null, depsFor([edition]))
    const before = fs.readFileSync(edition.rcFile)

    await installPowerShell(null, depsFor([edition], { nodePath: '/new/node' }))

    expect(hookFileText()).toContain("Node          = '/new/node'")
    expect(fs.readFileSync(edition.rcFile).equals(before)).toBe(true)
    expect(messages('info').some((line) => line.includes('up to date'))).toBe(true)
  })

  it('adds nothing to an edition whose policy would make its profile print an error, and carries on with the other', async () => {
    const restricted = editionAt('powershell', 'Restricted')
    const fine = editionAt('pwsh')

    await installPowerShell(null, depsFor([fine, restricted]))

    expect(fs.existsSync(restricted.rcFile)).toBe(false)
    expect(readProfile(fine.rcFile)?.text).toContain('# workscribe:hook:start')
    expect(messages('warn').join('\n')).toContain('Restricted')
    expect(messages('plain').join('\n')).toContain('Set-ExecutionPolicy -Scope CurrentUser RemoteSigned')
  })

  it('says so when PowerShell is not there, and when an edition would not answer', async () => {
    expect(await installPowerShell(null, depsFor([]))).toEqual([])
    expect(messages('warn').join('\n')).toContain('Could not find PowerShell')

    vi.clearAllMocks()
    const result = await installPowerShell(
      null,
      depsFor([], { find: () => ({ targets: [], unanswered: ['powershell'] }) })
    )

    expect(result).toEqual([])
    expect(messages('warn').join('\n')).toContain('Windows PowerShell 5.1')
  })

  it('asks only for the edition --shell named', async () => {
    const asked: (string | null)[] = []

    await installPowerShell(
      'pwsh',
      depsFor([], { find: (only) => (asked.push(only), { targets: [], unanswered: [] }) })
    )

    expect(asked).toEqual(['pwsh'])
  })

  it('does not stop the other edition when one profile cannot be written', async () => {
    const blocked = editionAt('pwsh')
    fs.mkdirSync(path.dirname(blocked.rcFile), { recursive: true })
    fs.mkdirSync(blocked.rcFile) // a folder where the profile should be
    const fine = editionAt('powershell')

    await installPowerShell(null, depsFor([blocked, fine]))

    expect(readProfile(fine.rcFile)?.text).toContain('# workscribe:hook:start')
    expect(messages('warn').join('\n')).toContain(`Couldn't update ${blocked.rcFile}`)
  })

  it('tells when the templates are missing instead of writing a broken hook', async () => {
    fs.rmSync(path.join(templateDirectory, 'spool-crypto.ps1'))

    await installPowerShell(null, depsFor([editionAt('pwsh')]))

    expect(messages('warn').join('\n')).toContain('Hook template not found')
    expect(fs.existsSync(powerShellHookFileIn(path.join(root, 'data')))).toBe(false)
  })
})
