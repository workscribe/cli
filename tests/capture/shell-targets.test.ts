import { describe, it, expect } from 'vitest'
import path from 'path'
import { chooseShell, shellNameOf, wantsPowerShell } from '../../src/capture/shell-targets'

const windows = { platform: 'win32' as const, home: 'C:\\Users\\dev' }
const mac = { platform: 'darwin' as const, home: '/Users/dev' }

describe('shellNameOf', () => {
  it.each([
    ['/bin/zsh', 'zsh'],
    ['/usr/bin/bash', 'bash'],
    ['C:\\Program Files\\Git\\usr\\bin\\bash.exe', 'bash'],
    ['C:/Program Files/Git/bin/BASH.EXE', 'bash'],
    ['pwsh', 'pwsh'],
    ['powershell.exe', 'powershell'],
    ['', ''],
  ])('%s → %s', (shell, name) => {
    expect(shellNameOf(shell)).toBe(name)
  })
})

describe('chooseShell', () => {
  it('uses the shell $SHELL names on macOS and Linux, as before', () => {
    const choice = chooseShell({ ...mac, env: { SHELL: '/bin/zsh' } })

    expect(choice).toMatchObject({
      posix: { name: 'zsh', rcFile: path.join('/Users/dev', '.zshrc') },
      powerShell: false,
      error: null,
    })
  })

  it('finds nothing for an unknown shell', () => {
    expect(chooseShell({ ...mac, env: { SHELL: '/bin/tcsh' } }).posix).toBeNull()
  })

  it('wants the PowerShell editions on Windows when there is no $SHELL', () => {
    expect(chooseShell({ ...windows, env: {} })).toMatchObject({ powerShell: true, edition: null, posix: null })
  })

  it('does not take PSModulePath, which every Windows process has, for PowerShell', () => {
    const env = { PSModulePath: 'C:\\Windows\\system32\\WindowsPowerShell\\v1.0\\Modules', SHELL: '/usr/bin/bash' }

    expect(chooseShell({ ...windows, env })).toMatchObject({ powerShell: false, posix: { name: 'bash' } })
  })

  it('keeps Git Bash as bash when $SHELL is a Windows path', () => {
    const env = { SHELL: 'C:\\Program Files\\Git\\usr\\bin\\bash.exe' }

    expect(chooseShell({ ...windows, env }).posix).toMatchObject({
      name: 'bash',
      rcFile: path.join('C:\\Users\\dev', '.bashrc'),
    })
  })

  it('takes --shell over $SHELL', () => {
    expect(chooseShell({ ...windows, env: { SHELL: '/bin/bash' }, requested: 'pwsh' })).toMatchObject({
      powerShell: true,
      edition: 'pwsh',
    })
    expect(chooseShell({ ...mac, env: { SHELL: '/bin/zsh' }, requested: 'fish' }).posix?.name).toBe('fish')
    expect(chooseShell({ ...windows, env: {}, requested: 'powershell.exe' }).edition).toBe('powershell')
  })

  it('refuses PowerShell off Windows, and a shell it does not know, with a plain message', () => {
    expect(chooseShell({ ...mac, env: {}, requested: 'pwsh' }).error).toContain('only available on Windows')
    expect(chooseShell({ ...mac, env: {}, requested: 'tcsh' }).error).toContain('Unknown shell "tcsh"')
  })
})

describe('wantsPowerShell', () => {
  it('is false off Windows however the environment looks', () => {
    expect(wantsPowerShell({ ...mac, env: {} })).toBe(false)
  })
})
