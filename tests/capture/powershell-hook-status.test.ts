import { describe, it, expect } from 'vitest'
import {
  isBlockingExecutionPolicy,
  parseDisabledNote,
  pinnedPathsOfPowerShellHook,
  powerShellHookProblems,
  promptToolAfterHook,
  type PowerShellHookFacts,
} from '../../src/capture/powershell-hook-status'

const BLOCK = `# workscribe:hook:start
if (Test-Path 'C:\\x\\hook.ps1') { . 'C:\\x\\hook.ps1' }
# workscribe:hook:end`
const PINNED_HOOK = "  Node          = 'C:\\node\\node.exe'\n  Script        = 'C:\\npm\\workscribe.js'\n"

const facts = (overrides: Partial<PowerShellHookFacts> = {}): PowerShellHookFacts => ({
  profileText: `${BLOCK}\n`,
  hookText: PINNED_HOOK,
  disabledNote: null,
  executionPolicy: 'RemoteSigned',
  exists: () => true,
  ...overrides,
})

describe('promptToolAfterHook', () => {
  it.each([
    ['oh-my-posh init pwsh --config x | Invoke-Expression', 'oh-my-posh'],
    ['& oh-my-posh.exe init pwsh | Invoke-Expression', 'oh-my-posh'],
    ['Set-PoshPrompt -Theme paradox', 'oh-my-posh'],
    ['Invoke-Expression (&starship init powershell)', 'starship'],
  ])('finds %s after the block', (initLine, tool) => {
    expect(promptToolAfterHook(`${BLOCK}\n${initLine}\n`)).toBe(tool)
  })

  it('is fine with a prompt tool that starts before the block', () => {
    expect(promptToolAfterHook(`oh-my-posh init pwsh | Invoke-Expression\n${BLOCK}\n`)).toBeNull()
  })

  it('ignores a commented line and a profile with no block', () => {
    expect(promptToolAfterHook(`${BLOCK}\n# oh-my-posh init pwsh | Invoke-Expression\n`)).toBeNull()
    expect(promptToolAfterHook('starship init powershell')).toBeNull()
  })
})

describe('pinnedPathsOfPowerShellHook', () => {
  it('reads the pinned Node and script, with a doubled quote undone', () => {
    expect(pinnedPathsOfPowerShellHook("Node = 'C:\\D''Arcy\\node.exe'\nScript = 'C:\\w.js'")).toEqual({
      node: "C:\\D'Arcy\\node.exe",
      script: 'C:\\w.js',
    })
  })

  it('undoes a doubled typographic quote too, as powerShellLiteral writes it', () => {
    expect(pinnedPathsOfPowerShellHook("Node = 'C:\\O’’Neil\\node.exe'\nScript = 'C:\\w.js'").node).toBe(
      'C:\\O’Neil\\node.exe'
    )
  })

  it('says none for an empty pin', () => {
    expect(pinnedPathsOfPowerShellHook("Node          = ''\nScript        = ''")).toEqual({ node: null, script: null })
  })
})

describe('isBlockingExecutionPolicy', () => {
  it.each([
    ['AllSigned', true],
    ['restricted', true],
    ['RemoteSigned', false],
    ['Bypass', false],
    ['Unrestricted', false],
    [null, false],
  ])('%s → %s', (policy, blocks) => {
    expect(isBlockingExecutionPolicy(policy)).toBe(blocks)
  })
})

describe('parseDisabledNote', () => {
  it('reads the reason, with or without the byte order mark Windows PowerShell 5.1 can add', () => {
    expect(parseDisabledNote('{"reason":"constrained-language-mode"}')).toEqual({ reason: 'constrained-language-mode' })
    expect(parseDisabledNote('\uFEFF{"reason":"x"}')).toEqual({ reason: 'x' })
  })

  it('is null for anything else', () => {
    expect(parseDisabledNote('')).toBeNull()
    expect(parseDisabledNote('not json')).toBeNull()
    expect(parseDisabledNote('{"reason":3}')).toBeNull()
  })
})

describe('powerShellHookProblems', () => {
  it('has nothing to say about a working hook', () => {
    expect(powerShellHookProblems(facts())).toEqual([])
  })

  it('tells when Constrained Language Mode turned the hook off', () => {
    const [problem] = powerShellHookProblems(facts({ disabledNote: { reason: 'constrained-language-mode' } }))

    expect(problem.message).toContain('Constrained Language Mode')
  })

  it('tells when a prompt tool replaced the wrapped prompt', () => {
    const [problem] = powerShellHookProblems(facts({ profileText: `${BLOCK}\nstarship init powershell\n` }))

    expect(problem.message).toContain('starship')
    expect(problem.fix).toContain('above the Workscribe block')
  })

  it('tells when the execution policy blocks the hook', () => {
    const [problem] = powerShellHookProblems(facts({ executionPolicy: 'AllSigned' }))

    expect(problem.message).toContain('AllSigned')
  })

  it('tells when there is no Node to import with, and when it is gone', () => {
    const unpinned = powerShellHookProblems(facts({ hookText: "Node          = ''\nScript        = ''" }))
    const gone = powerShellHookProblems(facts({ exists: (file) => !file.endsWith('node.exe') }))

    expect(unpinned[0].message).toContain('no Node')
    expect(gone).toHaveLength(1)
    expect(gone[0].message).toContain('C:\\node\\node.exe')
  })

  it('tells when the profile sources a hook file that is gone', () => {
    const [problem] = powerShellHookProblems(facts({ hookText: null }))

    expect(problem.message).toContain('hook file that is gone')
    expect(problem.fix).toContain('workscribe init')
  })

  it('tells when the profile has no block, and says nothing for a profile that could not be read', () => {
    const [problem] = powerShellHookProblems(facts({ profileText: '# my profile\n', hookText: null }))

    expect(problem.message).toContain("isn't installed")
    expect(powerShellHookProblems(facts({ profileText: null, hookText: null }))).toEqual([])
  })

  it('tells when the block or the hook file is older than this version', () => {
    const olderBlock = `# workscribe:hook:start\n# workscribe:hook-version 1\n# workscribe:hook:end\n`
    const current = powerShellHookProblems(facts({ profileText: olderBlock, expectedVersion: 1 }))
    const older = powerShellHookProblems(facts({ profileText: olderBlock, expectedVersion: 2 }))
    const olderFile = powerShellHookProblems(
      facts({
        profileText: olderBlock.replace('version 1', 'version 2'),
        hookText: `${PINNED_HOOK}# workscribe:hook-version 1\n`,
        expectedVersion: 2,
      })
    )

    expect(current).toEqual([])
    expect(older.map((problem) => problem.message)).toEqual(['Your PowerShell hook is from an older version.'])
    expect(olderFile.map((problem) => problem.message)).toEqual(['Your PowerShell hook is from an older version.'])
  })

  it('lists every problem it finds', () => {
    const problems = powerShellHookProblems(
      facts({ profileText: `${BLOCK}\nstarship init powershell`, executionPolicy: 'Restricted' })
    )

    expect(problems).toHaveLength(2)
  })
})
