import { describe, it, expect } from 'vitest'
import { spawnSync } from 'child_process'
import {
  buildHookCommand,
  hasPosixGuard,
  hookMarker,
  hookShellFor,
  isWorkscribeHook,
  isGuardedCommand,
  isPinnedCommand,
  pinnedBinaryPath,
  pinnedNodePath,
} from '../../src/capture/hooks/hook-command'
import { findExecutable } from '../../src/utils/find-executable'

const PINNED = buildHookCommand({
  nodePath: '/opt/node/bin/node',
  binaryPath: '/opt/bin/workscribe',
  args: '_hook --source claude-code',
})
const BARE = buildHookCommand({ nodePath: '/opt/node/bin/node', binaryPath: null, args: '_hook --source claude-code' })

describe('buildHookCommand', () => {
  it('guards a pinned command on both the Node.js and workscribe paths, and never fails', () => {
    expect(PINNED).toBe(
      'test -x "/opt/node/bin/node" && test -x "/opt/bin/workscribe" && "/opt/node/bin/node" "/opt/bin/workscribe" _hook --source claude-code || true'
    )
  })

  it('guards the bare fallback on workscribe being on PATH', () => {
    expect(BARE).toBe('command -v workscribe >/dev/null 2>&1 && workscribe _hook --source claude-code || true')
  })
})

describe('isPinnedCommand', () => {
  it.each([
    [PINNED, true],
    ['"/opt/node/bin/node" "/opt/bin/workscribe" _hook --source claude-code', true],
    ['/opt/bin/workscribe _hook --source claude-code', true],
    [BARE, false],
    ['workscribe _hook --source claude-code', false],
  ])('%s → %s', (command, expected) => {
    expect(isPinnedCommand(command)).toBe(expected)
  })
})

describe('isGuardedCommand', () => {
  it.each([
    [PINNED, true],
    [BARE, true],
    ['"/opt/node/bin/node" "/opt/bin/workscribe" _hook --source claude-code', false],
    ['workscribe _hook --source claude-code', false],
    ['test -x "/opt/bin/workscribe" && "/opt/bin/workscribe" _hook --source claude-code', false],
  ])('%s → %s', (command, expected) => {
    expect(isGuardedCommand(command)).toBe(expected)
  })
})

describe('pinnedNodePath', () => {
  it('reads the Node.js path from pinned commands, guarded or not', () => {
    expect(pinnedNodePath(PINNED)).toBe('/opt/node/bin/node')
    expect(pinnedNodePath('"/usr/bin/node" "/x/workscribe" _hook')).toBe('/usr/bin/node')
  })

  it('is null for a bare command', () => {
    expect(pinnedNodePath(BARE)).toBeNull()
  })
})

describe('pinnedBinaryPath', () => {
  it('reads the Workscribe script path from pinned commands, guarded or not', () => {
    expect(pinnedBinaryPath(PINNED)).toBe('/opt/bin/workscribe')
    expect(pinnedBinaryPath('"/usr/bin/node" "/x/workscribe" _hook')).toBe('/x/workscribe')
  })

  it('reads paths with spaces, which are quoted', () => {
    const command = buildHookCommand({
      nodePath: '/opt/my node/bin/node',
      binaryPath: '/opt/my tools/workscribe',
      args: '_hook --source claude-code',
    })

    expect(pinnedBinaryPath(command)).toBe('/opt/my tools/workscribe')
    expect(pinnedNodePath(command)).toBe('/opt/my node/bin/node')
  })

  it('is null for a bare command', () => {
    expect(pinnedBinaryPath(BARE)).toBeNull()
  })
})

// Claude Code runs hook commands through the shell; with the binary gone they must exit 0 and print nothing
describe('the guarded commands in a real shell', () => {
  // By its full path, since PATH is emptied below. Git for Windows has no /bin/sh the host can start
  const SH = findExecutable('sh') ?? '/bin/sh'

  it.each([
    [
      'pinned, binary removed',
      buildHookCommand({
        nodePath: process.execPath,
        binaryPath: '/nonexistent/workscribe',
        args: '_hook --source claude-code',
      }),
    ],
    [
      'pinned, Node.js removed',
      buildHookCommand({
        nodePath: '/nonexistent/node',
        binaryPath: '/nonexistent/workscribe',
        args: '_hook --source claude-code',
      }),
    ],
  ])('%s: exits 0 silently', (_name, command) => {
    const result = spawnSync('sh', ['-c', command], { encoding: 'utf-8' })
    expect(result.status).toBe(0)
    expect(result.stdout).toBe('')
    expect(result.stderr).toBe('')
  })

  it('bare, workscribe not on PATH: exits 0 silently', () => {
    const result = spawnSync(SH, ['-c', BARE], { encoding: 'utf-8', env: { PATH: '/nonexistent' } })
    expect(result.status).toBe(0)
    expect(result.stdout).toBe('')
    expect(result.stderr).toBe('')
  })

  it('the old unguarded form does fail — the reason for the guard', () => {
    const result = spawnSync(
      'sh',
      ['-c', `"${process.execPath}" "/nonexistent/workscribe" _hook --source claude-code`],
      {
        encoding: 'utf-8',
      }
    )
    expect(result.status).not.toBe(0)
  })
})

describe('hookMarker and isWorkscribeHook', () => {
  it('names the source the hook reports', () => {
    expect(hookMarker('claude-code')).toBe('_hook --source claude-code')
  })

  it.each([
    [PINNED, true],
    [BARE, true],
    ['workscribe _hook --source claude-code --event Stop || true', true],
    ['workscribe _hook --source claude-code', true],
    ['workscribe _hook --source claude-codex', false],
    ['echo hello', false],
  ])('%s → %s for claude-code', (command, expected) => {
    expect(isWorkscribeHook(command, 'claude-code')).toBe(expected)
  })

  it("never lets one agent's name claim another's hooks", () => {
    const vscode = 'workscribe _hook --source copilot-vscode || true'

    expect(isWorkscribeHook(vscode, 'copilot')).toBe(false)
    expect(isWorkscribeHook(vscode, 'copilot-vscode')).toBe(true)
  })
})

// ─── Windows (WOR-241) ────────────────────────────────────────────────────────

const ARGS = '_hook --source claude-code'
const WINDOWS_NODE = 'C:\\Program Files\\nodejs\\node.exe'
const WINDOWS_SCRIPT = 'C:\\Users\\Dev Name\\AppData\\Roaming\\npm\\node_modules\\@workscribe\\cli\\dist\\index.js'
const windowsCommand = (shell: 'bash' | 'cmd' | 'powershell', nodePath = WINDOWS_NODE, binaryPath = WINDOWS_SCRIPT) =>
  buildHookCommand({ nodePath, binaryPath, args: ARGS, shell })

describe('buildHookCommand for a Windows shell', () => {
  it('writes cmd.exe a plain command of quoted paths, backslashes as given, with no POSIX guard', () => {
    expect(windowsCommand('cmd')).toBe(`"${WINDOWS_NODE}" "${WINDOWS_SCRIPT}" ${ARGS}`)
  })

  it('writes Git Bash forward slashes, since bash collapses a backslash inside double quotes', () => {
    expect(windowsCommand('bash')).toBe(
      '"C:/Program Files/nodejs/node.exe" "C:/Users/Dev Name/AppData/Roaming/npm/node_modules/@workscribe/cli/dist/index.js" ' +
        ARGS
    )
  })

  it('writes PowerShell the call operator and single-quoted literals', () => {
    expect(windowsCommand('powershell')).toBe(`& '${WINDOWS_NODE}' '${WINDOWS_SCRIPT}' ${ARGS}`)
  })

  it('doubles a quote in a PowerShell path, and leaves a $ alone inside single quotes', () => {
    expect(windowsCommand('powershell', "C:\\Dev's\\node.exe", 'C:\\$HOME\\index.js')).toBe(
      `& 'C:\\Dev''s\\node.exe' 'C:\\$HOME\\index.js' ${ARGS}`
    )
  })

  it.each(['bash', 'cmd', 'powershell'] as const)('falls back to a bare command for %s, with no guard', (shell) => {
    expect(buildHookCommand({ nodePath: WINDOWS_NODE, binaryPath: null, args: ARGS, shell })).toBe(
      'workscribe _hook --source claude-code'
    )
  })

  it('leaves the posix command exactly as it was, whether or not the shell is named', () => {
    const named = buildHookCommand({
      nodePath: '/opt/node/bin/node',
      binaryPath: '/opt/bin/workscribe',
      args: ARGS,
      shell: 'posix',
    })
    expect(named).toBe(PINNED)
  })
})

describe('hookShellFor', () => {
  it.each([
    ['win32', 'cmd'],
    ['darwin', 'posix'],
    ['linux', 'posix'],
  ] as const)('%s → %s', (platform, expected) => {
    expect(hookShellFor(platform)).toBe(expected)
  })
})

describe('reading a Windows command', () => {
  const forms = [
    ['cmd', windowsCommand('cmd'), WINDOWS_NODE, WINDOWS_SCRIPT],
    ['bash', windowsCommand('bash'), 'C:/Program Files/nodejs/node.exe', WINDOWS_SCRIPT.replace(/\\/g, '/')],
    ['powershell', windowsCommand('powershell'), WINDOWS_NODE, WINDOWS_SCRIPT],
  ] as const

  it.each(forms)('%s: pinned, with its Node and script paths read back', (_shell, command, nodePath, binaryPath) => {
    expect(isPinnedCommand(command)).toBe(true)
    expect(pinnedNodePath(command)).toBe(nodePath)
    expect(pinnedBinaryPath(command)).toBe(binaryPath)
    expect(isWorkscribeHook(command, 'claude-code')).toBe(true)
    expect(hasPosixGuard(command)).toBe(false)
  })

  it('reads an apostrophe back out of a PowerShell path', () => {
    const command = windowsCommand('powershell', "C:\\Dev's\\node.exe", "C:\\Dev's\\index.js")
    expect(pinnedNodePath(command)).toBe("C:\\Dev's\\node.exe")
    expect(pinnedBinaryPath(command)).toBe("C:\\Dev's\\index.js")
  })

  it('reads a path on a UNC share and an unquoted drive path as pinned', () => {
    expect(isPinnedCommand('"\\\\server\\share\\node.exe" "\\\\server\\share\\index.js" _hook')).toBe(true)
    expect(isPinnedCommand('C:\\tools\\workscribe.cmd _hook --source claude-code')).toBe(true)
    expect(isPinnedCommand('C:/tools/workscribe.cmd _hook --source claude-code')).toBe(true)
  })

  it('reads the bare Windows command as not pinned, with no paths', () => {
    const bare = 'workscribe _hook --source claude-code'
    expect(isPinnedCommand(bare)).toBe(false)
    expect(pinnedNodePath(bare)).toBeNull()
    expect(pinnedBinaryPath(bare)).toBeNull()
  })
})

describe('isGuardedCommand by the shell the machine writes', () => {
  const bareWindows = 'workscribe _hook --source claude-code'

  it('counts any command as guarded for a Windows shell: the CLI is the guard', () => {
    for (const shell of ['bash', 'cmd', 'powershell'] as const) {
      expect(isGuardedCommand(windowsCommand(shell), shell)).toBe(true)
      expect(isGuardedCommand(bareWindows, shell)).toBe(true)
    }
  })

  it('keeps the posix rule: an unguarded or bare-legacy command stays unguarded, a guarded one stays guarded', () => {
    expect(isGuardedCommand(bareWindows)).toBe(false)
    expect(isGuardedCommand(bareWindows, 'posix')).toBe(false)
    expect(isGuardedCommand('"/opt/node/bin/node" "/opt/bin/workscribe" _hook --source claude-code')).toBe(false)
    expect(isGuardedCommand(PINNED)).toBe(true)
    expect(isGuardedCommand(BARE)).toBe(true)
  })
})
