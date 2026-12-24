import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { execFileSync, spawnSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { composePowerShellHook } from '../../src/capture/powershell-hook'
import { createDpapiDecryptor } from '../../src/capture/spool/dpapi'
import { decodeSpoolLines, parseSpoolLine, type SpoolRecord } from '../../src/capture/spool/record'
import { pathKey } from '../../src/utils/path-key'

// The real hook, composed the way `init` will, run in real PowerShell sessions: each test is one session that loads the
// hook, runs a few "commands" and calls `prompt` after each, as the shell does. A command is a line of history (Add-History)
// and some PowerShell that leaves `$?` and `$LASTEXITCODE` as the command would. Off Windows the encrypt step is a stand-in
// (base64), because DPAPI is Windows only; on Windows the real one runs and the real decryptor reads it back.
const TEMPLATES = path.join(__dirname, '..', '..', 'shell')
const IS_WINDOWS = process.platform === 'win32'
vi.setConfig({ testTimeout: 60_000 })

const STAND_IN_CRYPTO = `function Protect-SpoolRecord {
  param([Parameter(Mandatory = $true)][string]$Json)
  return [Convert]::ToBase64String([System.Text.UTF8Encoding]::new($false).GetBytes($Json))
}`

/** The environment git runs in: a pre-commit hook sets GIT_DIR and GIT_INDEX_FILE, which would point these repos at the real one. */
function cleanGitEnvironment(): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')))
}

function runGit(...args: string[]): string {
  return execFileSync('git', args, { encoding: 'utf-8', env: cleanGitEnvironment() }).trim()
}

function isInstalled(executable: string): boolean {
  return spawnSync(executable, ['-NoLogo', '-NoProfile', '-Command', 'exit 0']).status === 0
}

const EDITIONS: [string, string][] = [
  ['PowerShell 7', 'pwsh'],
  ...(IS_WINDOWS ? [['Windows PowerShell 5.1', 'powershell.exe'] as [string, string]] : []),
].filter(([, executable]) => isInstalled(executable))

interface Step {
  /** What the history says the user typed; none is a prompt with no command, as empty Enter and Ctrl+C give */
  command?: string
  /** PowerShell that leaves the state that command would have: a failing cmdlet, a native exit code */
  run?: string
}

interface Sandbox {
  root: string
  repo: string
  stateDirectory: string
  spoolDirectory: string
  filtersFile: string
  pauseFlag: string
  uninstalledFlag: string
  alertsFile: string
}

interface Session {
  prompts: string[]
  output: string
}

function makeSandbox(): Sandbox {
  // `.native` expands a Windows 8.3 name (RUNNER~1), which is the spelling PowerShell's $PWD reports
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'workscribe-ps-hook-')))
  const repo = path.join(root, 'repo')
  fs.mkdirSync(repo)
  const git = (...args: string[]) => runGit('-C', repo, ...args)
  git('init', '-q', '-b', 'main')
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-q', '--allow-empty', '-m', 'init')
  const stateDirectory = path.join(root, 'state')
  fs.mkdirSync(stateDirectory)
  return {
    root,
    repo,
    stateDirectory,
    spoolDirectory: path.join(stateDirectory, 'spool'),
    filtersFile: path.join(stateDirectory, 'capture-filters.json'),
    pauseFlag: path.join(stateDirectory, 'paused'),
    uninstalledFlag: path.join(stateDirectory, 'uninstalled'),
    alertsFile: path.join(root, 'alerts.pending'),
  }
}

/** Windows PowerShell 5.1 reads a file with no byte order mark as the ANSI code page, which would garble text outside it. */
const BYTE_ORDER_MARK = '\uFEFF'

const quoted = (text: string): string => `'${text.replaceAll("'", "''")}'`

function composeHook(sandbox: Sandbox, node: { node: string; script: string } | null = null): string {
  const template = fs.readFileSync(path.join(TEMPLATES, 'hook.ps1'), 'utf-8')
  const crypto = IS_WINDOWS ? fs.readFileSync(path.join(TEMPLATES, 'spool-crypto.ps1'), 'utf-8') : STAND_IN_CRYPTO
  const composed = composePowerShellHook(template, crypto, {
    node: node?.node ?? null,
    script: node?.script ?? null,
    spoolDirectory: sandbox.spoolDirectory,
    filtersFile: sandbox.filtersFile,
    pauseFlag: sandbox.pauseFlag,
    uninstalledFlag: sandbox.uninstalledFlag,
    alertsFile: sandbox.alertsFile,
    stateDirectory: sandbox.stateDirectory,
  })
  const hookFile = path.join(sandbox.root, 'hook.ps1')
  fs.writeFileSync(hookFile, BYTE_ORDER_MARK + composed)
  return hookFile
}

interface SessionOptions {
  /** PowerShell run before the hook loads: a prompt of the user's own, a language mode */
  before?: string
  /** PowerShell run right after it loads */
  after?: string
  startIn?: string
  node?: { node: string; script: string } | null
}

function runSession(executable: string, sandbox: Sandbox, steps: Step[], options: SessionOptions = {}): Session {
  const hookFile = composeHook(sandbox, options.node ?? null)
  const body = steps
    .map(
      (step) => `${
        step.command === undefined
          ? ''
          : `Add-History -InputObject ([pscustomobject]@{
  CommandLine = ${quoted(step.command)}; ExecutionStatus = 'Completed'
  StartExecutionTime = [DateTime]::Now.AddSeconds(-2); EndExecutionTime = [DateTime]::Now })`
      }
${step.run ?? '$null = 1'}
$prompts += (prompt)`
    )
    .join('\n')
  const script = `${options.before ?? ''}
. ${quoted(hookFile)}
Set-Location -LiteralPath ${quoted(options.startIn ?? sandbox.repo)}
${options.after ?? ''}
$prompts = @()
${body}
Write-Output ('@@PROMPTS@@' + (ConvertTo-Json -InputObject @($prompts) -Compress))
`
  const scriptFile = path.join(sandbox.root, 'session.ps1')
  fs.writeFileSync(scriptFile, BYTE_ORDER_MARK + script)
  const policy = IS_WINDOWS ? ['-ExecutionPolicy', 'Bypass'] : []
  const child = spawnSync(executable, ['-NoLogo', '-NoProfile', '-NonInteractive', ...policy, '-File', scriptFile], {
    encoding: 'utf-8',
  })
  const marker = child.stdout.split('\n').find((outputLine) => outputLine.startsWith('@@PROMPTS@@'))
  if (child.status !== 0 || marker === undefined) {
    throw new Error(`${executable} session failed (${child.status}): ${child.stdout}\n${child.stderr}`)
  }
  return { prompts: JSON.parse(marker.slice('@@PROMPTS@@'.length)) as string[], output: child.stdout }
}

function spoolFiles(sandbox: Sandbox, extension = '.jsonl'): string[] {
  if (!fs.existsSync(sandbox.spoolDirectory)) return []
  return fs
    .readdirSync(sandbox.spoolDirectory)
    .filter((name) => name.endsWith(extension))
    .map((name) => path.join(sandbox.spoolDirectory, name))
}

/** The records the session spooled, read the way the import reads them (the real decryptor on Windows). */
function spooledRecords(sandbox: Sandbox): SpoolRecord[] {
  const lines = spoolFiles(sandbox).flatMap((file) =>
    fs
      .readFileSync(file, 'utf-8')
      .split('\n')
      .filter((spooled) => spooled !== '')
  )
  const decoded = IS_WINDOWS
    ? decodeSpoolLines(lines, createDpapiDecryptor({ timeoutMs: 30_000 }))
    : lines.map((spooled) => ({ kind: 'text' as const, text: Buffer.from(spooled, 'base64').toString('utf-8') }))
  return decoded.map((entry) => {
    expect(entry.kind).toBe('text')
    const parsed = parseSpoolLine(entry.kind === 'text' ? entry.text : '')
    expect(parsed).not.toBeNull()
    return parsed as SpoolRecord
  })
}

const CMDLET_FAILURE = 'Get-Item -LiteralPath (Join-Path $PWD "no-such-file") -ErrorAction SilentlyContinue'
const nativeExit = (code: number, executable: string) =>
  `& ${quoted(executable)} -NoLogo -NoProfile -Command 'exit ${code}'`

let sandbox: Sandbox

beforeEach(() => {
  sandbox = makeSandbox()
})

afterEach(() => {
  fs.rmSync(sandbox.root, { recursive: true, force: true })
})

describe.skipIf(EDITIONS.length === 0)('the PowerShell hook', () => {
  describe.each(EDITIONS)('in %s', (_name, executable) => {
    it('writes one record for a command that worked, as the import reads it', () => {
      runSession(executable, sandbox, [{ command: 'npm test' }])

      const [saved] = spooledRecords(sandbox)
      expect(spooledRecords(sandbox)).toHaveLength(1)
      expect(saved).toMatchObject({
        v: 1,
        cmd: 'npm test',
        cwd: sandbox.repo,
        ok: true,
        exit: 0,
        branch: 'main',
        shell: executable === 'pwsh' ? 'pwsh' : 'powershell',
      })
      expect(saved.id).toMatch(/^[0-9a-f]{32}:\d+$/)
      expect(Date.parse(saved.endedAt) - Date.parse(saved.startedAt)).toBeGreaterThanOrEqual(1500)
      expect(path.basename(spoolFiles(sandbox)[0])).toMatch(/^\d{8}-[0-9a-f]{32}\.jsonl$/)
    })

    it('does not keep the command readable in the spool file', () => {
      runSession(executable, sandbox, [{ command: 'echo some-secret-token-value' }])

      const text = fs.readFileSync(spoolFiles(sandbox)[0], 'utf-8')
      expect(text).not.toContain('some-secret-token-value')
      if (IS_WINDOWS)
        expect(Buffer.from(text.trim(), 'base64').toString('utf-8')).not.toContain('some-secret-token-value')
    })

    it("records a native command's exit code", () => {
      runSession(executable, sandbox, [{ command: 'git push', run: nativeExit(3, executable) }])

      expect(spooledRecords(sandbox)[0]).toMatchObject({ ok: false, exit: 3 })
    })

    it('records a failed cmdlet as failed with no code, however stale $LASTEXITCODE is', () => {
      runSession(executable, sandbox, [
        { command: 'git push', run: nativeExit(3, executable) },
        { command: 'Get-Item nope', run: CMDLET_FAILURE },
      ])

      const records = spooledRecords(sandbox)
      expect(records[0]).toMatchObject({ ok: false, exit: 3 })
      expect(records[1]).toMatchObject({ ok: false, exit: -1 })
    })

    it('records a command that worked after a failure as exit 0', () => {
      runSession(executable, sandbox, [
        { command: 'git push', run: nativeExit(3, executable) },
        { command: 'git status', run: '$null = 1' },
      ])

      expect(spooledRecords(sandbox)[1]).toMatchObject({ ok: true, exit: 0 })
    })

    it('records nothing for an empty Enter or Ctrl+C, and a command only once', () => {
      runSession(executable, sandbox, [{ command: 'npm test' }, {}, { run: CMDLET_FAILURE }, {}])

      expect(spooledRecords(sandbox)).toHaveLength(1)
    })

    it('records a commit as the command that was typed, with the branch it was on', () => {
      runSession(executable, sandbox, [{ command: 'git commit -m "feat: add the thing"' }])

      expect(spooledRecords(sandbox)[0]).toMatchObject({ cmd: 'git commit -m "feat: add the thing"', branch: 'main' })
    })

    it('reads the branch of a worktree from its own HEAD, and none for a detached one', () => {
      const worktree = path.join(sandbox.root, 'worktree')
      runGit('-C', sandbox.repo, 'worktree', 'add', '-q', '-b', 'feature/x', worktree)
      const detached = path.join(sandbox.root, 'detached')
      runGit('-C', sandbox.repo, 'worktree', 'add', '-q', '--detach', detached)

      runSession(executable, sandbox, [{ command: 'one' }], { startIn: worktree })
      runSession(executable, sandbox, [{ command: 'two' }], { startIn: detached })
      runSession(executable, sandbox, [{ command: 'three' }], { startIn: sandbox.root })

      const byCommand = Object.fromEntries(spooledRecords(sandbox).map((saved) => [saved.cmd, saved]))
      expect(byCommand.one.branch).toBe('feature/x')
      expect(byCommand.two.branch).toBeNull()
      expect(byCommand.three.branch).toBeNull()
    })

    it('records a command run in a folder of a repo, with the branch of the repo', () => {
      const inside = path.join(sandbox.repo, 'src', 'deep')
      fs.mkdirSync(inside, { recursive: true })

      runSession(executable, sandbox, [{ command: 'ls' }], { startIn: inside })

      expect(spooledRecords(sandbox)[0]).toMatchObject({ cwd: inside, branch: 'main' })
    })

    it('records a command run in a provider that is not the file system, with no branch', () => {
      runSession(executable, sandbox, [{ command: 'Get-ChildItem' }], { after: 'Set-Location Env:' })

      const [saved] = spooledRecords(sandbox)
      expect(saved.cmd).toBe('Get-ChildItem')
      expect(saved.cwd.toLowerCase()).toContain('env:')
      expect(saved.branch).toBeUndefined()
    })

    it('records nothing while capture is paused', () => {
      fs.writeFileSync(sandbox.pauseFlag, '')

      runSession(executable, sandbox, [{ command: 'npm test' }])

      expect(spoolFiles(sandbox)).toEqual([])
    })

    it('writes nothing and creates no folder once Workscribe is uninstalled, though the window stayed open', () => {
      fs.writeFileSync(sandbox.uninstalledFlag, '')
      fs.rmSync(sandbox.spoolDirectory, { recursive: true, force: true })

      runSession(executable, sandbox, [{ command: 'npm test' }])

      expect(fs.existsSync(sandbox.spoolDirectory)).toBe(false)
    })

    it('records nothing in an excluded folder, and still records one elsewhere', () => {
      const excluded = path.join(sandbox.root, 'client')
      fs.mkdirSync(path.join(excluded, 'api'), { recursive: true })
      fs.writeFileSync(
        sandbox.filtersFile,
        JSON.stringify({ version: 1, excludePaths: [excluded], prefixes: [pathKey(excluded, 'win32')] })
      )

      runSession(executable, sandbox, [{ command: 'in the folder' }], { startIn: excluded })
      runSession(executable, sandbox, [{ command: 'below it' }], { startIn: path.join(excluded, 'api') })
      runSession(executable, sandbox, [{ command: 'elsewhere' }])

      expect(spooledRecords(sandbox).map((saved) => saved.cmd)).toEqual(['elsewhere'])
    })

    it('does not exclude a folder that only starts with the same letters', () => {
      const excluded = path.join(sandbox.root, 'client')
      const neighbour = path.join(sandbox.root, 'client-old')
      fs.mkdirSync(excluded)
      fs.mkdirSync(neighbour)
      fs.writeFileSync(
        sandbox.filtersFile,
        JSON.stringify({ version: 1, excludePaths: [excluded], prefixes: [pathKey(excluded, 'win32')] })
      )

      runSession(executable, sandbox, [{ command: 'in the neighbour' }], { startIn: neighbour })

      expect(spooledRecords(sandbox)).toHaveLength(1)
    })

    it('keeps a long command, cut, and the record valid', () => {
      runSession(executable, sandbox, [{ command: `echo ${'x'.repeat(20_000)}` }])

      const [saved] = spooledRecords(sandbox)
      expect(saved.cmd).toHaveLength(16_000)
      expect(saved.cmd.startsWith('echo xxx')).toBe(true)
    })

    it('escapes what JSON needs: quotes, backslashes, tabs, new lines, other control characters, and unicode', () => {
      const command = 'echo "a\\b"\t`n é 日本語 \u0001 end'

      runSession(executable, sandbox, [{ command }])

      expect(spooledRecords(sandbox)[0].cmd).toBe(command)
    })

    it('stops a file at its cap and counts what it could not keep', () => {
      // One record's size depends on the folder and on the encryption, so the cap is set from a measured record
      runSession(executable, sandbox, [{ command: 'one' }])
      const oneRecordBytes = fs.statSync(spoolFiles(sandbox)[0]).size
      fs.rmSync(sandbox.spoolDirectory, { recursive: true, force: true })

      runSession(executable, sandbox, [{ command: 'one' }, { command: 'two' }, { command: 'three' }], {
        after: `$global:WorkscribeHook.FileCapBytes = ${Math.floor(oneRecordBytes * 1.5)}`,
      })

      const [dropped] = spoolFiles(sandbox, '.dropped')
      expect(spooledRecords(sandbox)).toHaveLength(1)
      expect(Number(fs.readFileSync(dropped, 'utf-8').trim())).toBe(2)
      expect(path.basename(dropped)).toMatch(/^\d{8}-[0-9a-f]{32}\.dropped$/)
    })

    it('charges the cap to the file as it is, so a file the import claimed leaves room in the next', () => {
      runSession(executable, sandbox, [{ command: 'one' }])
      const oneRecordBytes = fs.statSync(spoolFiles(sandbox)[0]).size
      fs.rmSync(sandbox.spoolDirectory, { recursive: true, force: true })

      // The import claims the file after each command by renaming it, so every record starts a file of its own
      runSession(executable, sandbox, [{ command: 'one' }, { command: 'two' }, { command: 'three' }], {
        after: `$global:WorkscribeHook.FileCapBytes = ${Math.floor(oneRecordBytes * 1.5)}
$global:WorkscribeHook.OriginalPrompt = { Get-ChildItem -LiteralPath $global:WorkscribeHook.Settings.SpoolDir -Filter '*.jsonl' | ForEach-Object { Rename-Item -LiteralPath $_.FullName -NewName ($_.Name + '.ingesting' + [guid]::NewGuid().ToString('N')) }; 'PS> ' }`,
      })

      expect(spoolFiles(sandbox, '')).not.toEqual([])
      expect(spoolFiles(sandbox, '.dropped')).toEqual([])
      const claimed = fs.readdirSync(sandbox.spoolDirectory).filter((name) => name.includes('.ingesting'))
      expect(claimed).toHaveLength(3)
    })

    it('deletes spool files older than a day when it loads, and no others', () => {
      fs.mkdirSync(sandbox.spoolDirectory, { recursive: true })
      const old = path.join(sandbox.spoolDirectory, '20200101-old.jsonl')
      const recent = path.join(sandbox.spoolDirectory, '20200102-other.jsonl')
      const unrelated = path.join(sandbox.spoolDirectory, 'notes.txt')
      for (const file of [old, recent, unrelated]) fs.writeFileSync(file, 'x')
      const longAgo = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000)
      fs.utimesSync(old, longAgo, longAgo)
      fs.utimesSync(unrelated, longAgo, longAgo)

      runSession(executable, sandbox, [{ command: 'npm test' }])

      expect(fs.existsSync(old)).toBe(false)
      expect(fs.existsSync(recent)).toBe(true)
      expect(fs.existsSync(unrelated)).toBe(true)
    })

    it('shows the prompt that was there, with $? and $LASTEXITCODE as the command left them', () => {
      const session = runSession(
        executable,
        sandbox,
        [
          { command: 'Get-Item nope', run: CMDLET_FAILURE },
          { command: 'git push', run: nativeExit(7, executable) },
          { command: 'ls', run: '$null = 1' },
        ],
        { before: 'function prompt { "ok=$($?) exit=$($global:LASTEXITCODE)> " }' }
      )

      expect(session.prompts).toEqual(['ok=False exit=> ', 'ok=False exit=7> ', 'ok=True exit=7> '])
    })

    it('shows the default prompt when there was none of the user`s own', () => {
      const session = runSession(executable, sandbox, [{ command: 'ls' }])

      expect(session.prompts[0]).toContain(sandbox.repo)
      expect(session.prompts[0]).toMatch(/> $/)
    })

    it('says nothing on the console', () => {
      const session = runSession(executable, sandbox, [{ command: 'ls' }, { command: 'pwd' }])

      expect(session.output.replace(/@@PROMPTS@@.*\n?/, '').trim()).toBe('')
    })

    it('loads once: a second load changes nothing', () => {
      const session = runSession(executable, sandbox, [{ command: 'ls' }], {
        after: `. ${quoted(path.join(sandbox.root, 'hook.ps1'))}`,
      })

      expect(session.prompts).toHaveLength(1)
      expect(spooledRecords(sandbox)).toHaveLength(1)
    })

    it('leaves a note and does nothing in Constrained Language Mode', () => {
      // The whole session is constrained from that line on, so this one only loads the hook and looks at what it left
      const hookFile = composeHook(sandbox)
      const scriptFile = path.join(sandbox.root, 'constrained.ps1')
      fs.writeFileSync(
        scriptFile,
        `${BYTE_ORDER_MARK}$ExecutionContext.SessionState.LanguageMode = 'ConstrainedLanguage'\n. ${quoted(hookFile)}\nWrite-Output ('loaded=' + [bool]$global:WorkscribeHookLoaded)\n`
      )
      const policy = IS_WINDOWS ? ['-ExecutionPolicy', 'Bypass'] : []

      const child = spawnSync(
        executable,
        ['-NoLogo', '-NoProfile', '-NonInteractive', ...policy, '-File', scriptFile],
        {
          encoding: 'utf-8',
        }
      )

      expect(child.status).toBe(0)
      const note = JSON.parse(fs.readFileSync(path.join(sandbox.stateDirectory, 'hook-disabled.json'), 'utf-8'))
      expect(note.reason).toBe('constrained-language-mode')
      expect(child.stdout).not.toContain('loaded=True')
      expect(spoolFiles(sandbox)).toEqual([])
    })

    it('removes the note when it loads normally', () => {
      const note = path.join(sandbox.stateDirectory, 'hook-disabled.json')
      fs.writeFileSync(note, '{}')

      runSession(executable, sandbox, [{ command: 'ls' }])

      expect(fs.existsSync(note)).toBe(false)
    })

    describe('the background import', () => {
      function fakeIngest(): { node: string; script: string; calls: string } {
        const calls = path.join(sandbox.root, 'ingest-calls')
        const script = path.join(sandbox.root, 'fake-workscribe.js')
        fs.writeFileSync(
          script,
          `require('fs').appendFileSync(${JSON.stringify(calls)}, process.argv.slice(2).join(' ') + '\\n')\n`
        )
        return { node: process.execPath, script, calls }
      }

      const waitForCalls = (calls: string, count: number): string[] => {
        const deadline = Date.now() + 15_000
        for (;;) {
          const lines = fs.existsSync(calls) ? fs.readFileSync(calls, 'utf-8').split('\n').filter(Boolean) : []
          if (lines.length >= count || Date.now() > deadline) return lines
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100)
        }
      }

      it('starts _ingest once after the first record, and not again within the interval', () => {
        const ingest = fakeIngest()

        runSession(executable, sandbox, [{ command: 'one' }, { command: 'two' }, { command: 'three' }], {
          node: ingest,
        })

        expect(waitForCalls(ingest.calls, 1)).toEqual(['_ingest'])
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500)
        expect(waitForCalls(ingest.calls, 1)).toHaveLength(1)
      })

      it('starts nothing without a pinned Node', () => {
        const ingest = fakeIngest()

        runSession(executable, sandbox, [{ command: 'one' }])

        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500)
        expect(fs.existsSync(ingest.calls)).toBe(false)
      })

      it('starts nothing when nothing was written (paused)', () => {
        const ingest = fakeIngest()
        fs.writeFileSync(sandbox.pauseFlag, '')

        runSession(executable, sandbox, [{ command: 'one' }], { node: ingest })

        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500)
        expect(fs.existsSync(ingest.calls)).toBe(false)
      })

      it('runs `alerts --check` from the second prompt on, when alerts are waiting', () => {
        const ingest = fakeIngest()
        fs.writeFileSync(sandbox.alertsFile, '')
        fs.mkdirSync(sandbox.spoolDirectory, { recursive: true })

        runSession(executable, sandbox, [{ command: 'one' }, { command: 'two' }, { command: 'three' }], {
          node: ingest,
          // Keep the import out of this count
          after: '$global:WorkscribeHook.LastIngestAt = [DateTime]::UtcNow.AddDays(1)',
        })

        expect(fs.readFileSync(ingest.calls, 'utf-8').split('\n').filter(Boolean)).toEqual([
          'alerts --check',
          'alerts --check',
        ])
      })
    })
  })
})
