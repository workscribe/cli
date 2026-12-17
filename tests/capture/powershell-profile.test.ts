import { describe, it, expect } from 'vitest'
import { askPowerShell, findPowerShellTargets, parsePowerShellAnswer } from '../../src/capture/powershell-profile'

const encode = (text: string): string => Buffer.from(text, 'utf-8').toString('base64')

describe('parsePowerShellAnswer', () => {
  it('reads the profile path and the policy', () => {
    const output = `${encode('C:\\Users\\dev\\OneDrive\\Documents\\PowerShell\\profile.ps1')}\r\nRemoteSigned\r\n`

    expect(parsePowerShellAnswer(output)).toEqual({
      profilePath: 'C:\\Users\\dev\\OneDrive\\Documents\\PowerShell\\profile.ps1',
      executionPolicy: 'RemoteSigned',
    })
  })

  it('keeps a path with accents, an apostrophe and a space, which no console code page could carry', () => {
    const profilePath = "C:\\Users\\José O'Neil\\Documents\\WindowsPowerShell\\profile.ps1"

    expect(parsePowerShellAnswer(`${encode(profilePath)}\nUndefined\n`)?.profilePath).toBe(profilePath)
  })

  it('has no policy when the second line is missing', () => {
    expect(parsePowerShellAnswer(`${encode('/home/dev/.config/powershell/profile.ps1')}\n`)).toEqual({
      profilePath: '/home/dev/.config/powershell/profile.ps1',
      executionPolicy: null,
    })
  })

  it.each([
    ['nothing', ''],
    ['text that is not base64', 'The term pwsh is not recognized'],
    ['a relative path', `${encode('profile.ps1')}\nRemoteSigned`],
  ])('says nothing for %s', (_name, output) => {
    expect(parsePowerShellAnswer(output)).toBeNull()
  })

  it('ignores a byte order mark before the answer', () => {
    expect(parsePowerShellAnswer(`\uFEFF${encode('C:\\p\\profile.ps1')}\nBypass`)?.executionPolicy).toBe('Bypass')
  })
})

describe('askPowerShell', () => {
  const answer = `${encode('C:\\p\\profile.ps1')}\nRestricted\n`

  it('starts the edition with no profile and no prompts, and asks for both facts in one start', () => {
    const calls: { file: string; args: string[] }[] = []

    const result = askPowerShell('pwsh', (file, args) => {
      calls.push({ file, args })
      return { status: 0, stdout: answer }
    })

    expect(result).toEqual({ profilePath: 'C:\\p\\profile.ps1', executionPolicy: 'Restricted' })
    expect(calls).toHaveLength(1)
    expect(calls[0].args.slice(0, 3)).toEqual(['-NoLogo', '-NoProfile', '-NonInteractive'])
    expect(calls[0].args.at(-1)).toContain('$PROFILE.CurrentUserAllHosts')
    expect(calls[0].args.at(-1)).toContain('Get-ExecutionPolicy')
  })

  it('has no answer when it failed to start, timed out or exited with an error', () => {
    expect(askPowerShell('pwsh', () => ({ status: null, stdout: '' }))).toBeNull()
    expect(askPowerShell('pwsh', () => ({ status: 1, stdout: answer }))).toBeNull()
  })
})

describe('findPowerShellTargets', () => {
  const installed =
    (...commands: string[]) =>
    (command: string) =>
      commands.includes(command) ? `/bin/${command}` : null
  const ask = (executable: string) => ({
    profilePath: `/profiles/${executable.split('/').at(-1)}.ps1`,
    executionPolicy: 'RemoteSigned',
  })

  it('gives each edition that is installed, with its own profile and policy', () => {
    const found = findPowerShellTargets({ find: installed('pwsh', 'powershell'), ask })

    expect(found.targets).toEqual([
      { name: 'pwsh', rcFile: '/profiles/pwsh.ps1', executable: 'pwsh', executionPolicy: 'RemoteSigned' },
      {
        name: 'powershell',
        rcFile: '/profiles/powershell.ps1',
        executable: 'powershell',
        executionPolicy: 'RemoteSigned',
      },
    ])
  })

  it('skips an edition that is not installed, and says which one gave no answer', () => {
    const found = findPowerShellTargets({
      find: installed('pwsh', 'powershell'),
      ask: (executable) => (executable.endsWith('pwsh') ? null : ask(executable)),
    })

    expect(found.targets.map((target) => target.name)).toEqual(['powershell'])
    expect(found.unanswered).toEqual(['pwsh'])
    expect(findPowerShellTargets({ find: installed(), ask }).targets).toEqual([])
  })

  it('asks only the edition --shell named', () => {
    const asked: string[] = []

    findPowerShellTargets({
      only: 'powershell',
      find: installed('pwsh', 'powershell'),
      ask: (executable) => {
        asked.push(executable)
        return ask(executable)
      },
    })

    expect(asked).toEqual(['/bin/powershell'])
  })
})
