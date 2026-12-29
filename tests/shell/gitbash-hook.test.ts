import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { execFileSync, spawnSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { composeGitBashHook } from '../../src/capture/gitbash-hook'
import { syncCaptureFilters } from '../../src/capture/capture-filters'
import { parseSpoolLine, type SpoolRecord } from '../../src/capture/spool/record'

// The real Git Bash template, run in a real bash against a spool folder in a temp folder. The hook needs bash 4.2 (Git for
// Windows ships 5.2; macOS's /bin/bash is 3.2, where these tests skip and one checks that the hook starts nothing).
const TEMPLATE = fs.readFileSync(path.join(__dirname, '..', '..', 'shell', 'hook.gitbash'), 'utf-8')
vi.setConfig({ testTimeout: 30_000 })

const IS_NEW_ENOUGH = '(( BASH_VERSINFO[0] > 4 || (BASH_VERSINFO[0] == 4 && BASH_VERSINFO[1] >= 2) ))'
const hasShell = (shell: string, test: string): boolean => spawnSync(shell, ['-c', test]).status === 0
const HAS_BASH = hasShell('bash', IS_NEW_ENOUGH)
const OLD_BASH = ['/bin/bash', '/usr/bin/bash'].find((shell) => fs.existsSync(shell) && !hasShell(shell, IS_NEW_ENOUGH))

interface Sandbox {
  root: string
  /** A git repo with one commit on `main` */
  repo: string
  spool: string
  filtersFile: string
  pauseFlag: string
  uninstalledFlag: string
  home: string
  hookFile: string
  callsFile: string
}

/** A folder as Git Bash spells it (`C:\\Users\\dev` is `/c/Users/dev`); anywhere else, as it is. */
function seenByBash(directory: string): string {
  if (process.platform !== 'win32') return directory
  const converted = spawnSync('bash', ['-c', 'cygpath -u "$1"', 'bash', directory], { encoding: 'utf-8' })
  return converted.stdout.trim()
}

function git(directory: string, ...gitArguments: string[]): string {
  return execFileSync('git', ['-C', directory, ...gitArguments], { encoding: 'utf-8' }).trim()
}

function makeSandbox(settings: { pinned: boolean } = { pinned: false }): Sandbox {
  // On Windows the sandbox is under the home folder: Git Bash mounts the temp folder as /tmp, a path the hook can neither
  // place on a drive nor match against an excluded folder
  const base = process.platform === 'win32' ? os.homedir() : os.tmpdir()
  const root = fs.realpathSync(fs.mkdtempSync(path.join(base, 'workscribe-gitbash-')))
  const repo = path.join(root, 'repo')
  const home = path.join(root, 'home')
  const spool = path.join(root, 'spool')
  fs.mkdirSync(repo)
  fs.mkdirSync(home)
  git(repo, 'init', '-q')
  git(repo, 'symbolic-ref', 'HEAD', 'refs/heads/main')
  git(repo, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-q', '--allow-empty', '-m', 'init')
  const callsFile = path.join(root, 'calls')
  // A stand-in for Node: appends its arguments on one line, so the background import shows
  const node = path.join(root, 'fake-node')
  fs.writeFileSync(node, `#!/bin/sh\necho "$@" >> '${callsFile}'\n`, { mode: 0o755 })
  const hookFile = path.join(root, 'hook.sh')
  const filtersFile = path.join(root, 'capture-filters.json')
  const pauseFlag = path.join(root, 'paused')
  const uninstalledFlag = path.join(root, 'uninstalled')
  fs.writeFileSync(
    hookFile,
    composeGitBashHook(TEMPLATE, {
      node: settings.pinned ? node : null,
      script: settings.pinned ? 'workscribe-script.js' : null,
      spoolDirectory: spool,
      filtersFile,
      pauseFlag,
      uninstalledFlag,
    })
  )
  return { root, repo, spool, filtersFile, pauseFlag, uninstalledFlag, home, hookFile, callsFile }
}

interface RunResult {
  stdout: string
  stderr: string
  records: SpoolRecord[]
  lines: string[]
}

/** Sources the hook in a plain bash, runs the script in `directory`, and reads back what the hook spooled. */
function run(
  sandbox: Sandbox,
  script: string,
  options: { directory?: string; environment?: Record<string, string>; shell?: string } = {}
): RunResult {
  const child = spawnSync(
    options.shell ?? 'bash',
    ['--norc', '-c', `source '${sandbox.hookFile}'; cd "$WORKSCRIBE_DIRECTORY"; ${script}`],
    {
      encoding: 'utf-8',
      env: {
        ...process.env,
        HOME: sandbox.home,
        WORKSCRIBE_DIRECTORY: options.directory ?? sandbox.repo,
        ...options.environment,
      },
    }
  )
  const lines = spoolLines(sandbox)
  return {
    stdout: child.stdout ?? '',
    stderr: child.stderr ?? '',
    lines,
    records: lines.map((line) => parseSpoolLine(line)).filter((record): record is SpoolRecord => record !== null),
  }
}

function spoolLines(sandbox: Sandbox): string[] {
  if (!fs.existsSync(sandbox.spool) || !fs.statSync(sandbox.spool).isDirectory()) return []
  return fs
    .readdirSync(sandbox.spool)
    .filter((name) => name.endsWith('.jsonl'))
    .sort()
    .flatMap((name) => fs.readFileSync(path.join(sandbox.spool, name), 'utf-8').split('\n'))
    .filter((line) => line !== '')
}

/** A first prompt, then the command at the next one: what the DEBUG trap and PROMPT_COMMAND do in a session. */
const session = (command: string) => `_workscribe_precmd; ${command}; _workscribe_precmd`

/** A first prompt, then each command at its own prompt, so each is recorded (the trap keeps the last command of a line). */
const prompts = (...commands: string[]) =>
  `_workscribe_precmd; ${commands.map((command) => `${command}; _workscribe_precmd`).join('; ')}`

/** A record for text the trap can't deliver (it only sees simple commands): the hook's own variable, then a prompt. */
const recording = (variable: string) =>
  `_workscribe_precmd; trap - DEBUG; _workscribe_last_cmd="$${variable}"; _workscribe_cmd_start=''; _workscribe_precmd`

async function waitFor<Value>(read: () => Value | null, timeoutMs = 10_000): Promise<Value | null> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const value = read()
    if (value !== null || Date.now() > deadline) return value
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
}

/** The filters file as the CLI writes it, through the real writer. */
function writeFilters(sandbox: Sandbox, excludedFolders: string[]): void {
  syncCaptureFilters(excludedFolders, { filePath: sandbox.filtersFile, homeDirectory: os.homedir() })
}

const roots: string[] = []
const sandboxOf = (settings?: { pinned: boolean }): Sandbox => {
  const sandbox = makeSandbox(settings)
  roots.push(sandbox.root)
  return sandbox
}
afterAll(() => {
  for (const root of roots) fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

describe.skipIf(!HAS_BASH)('the Git Bash hook', () => {
  let sandbox: Sandbox
  beforeAll(() => {
    sandbox = sandboxOf()
  })

  it('spools a command with the folder, branch, exit, shell and times, and prints nothing', () => {
    const result = run(sandbox, session('true vercel-check'))

    expect(result.stdout).toBe('')
    expect(result.stderr).toBe('')
    expect(result.records).toHaveLength(1)
    const [record] = result.records
    expect(record).toMatchObject({
      v: 1,
      shell: 'bash',
      cmd: 'true vercel-check',
      cwd: seenByBash(sandbox.repo),
      ok: true,
      exit: 0,
      branch: 'main',
    })
    expect(record.id).toMatch(/^[\w.-]+:\d+$/)
    expect(Date.parse(record.endedAt)).toBeGreaterThanOrEqual(Date.parse(record.startedAt))
    expect(Math.abs(Date.now() - Date.parse(record.endedAt))).toBeLessThan(60_000)
  })

  it("records a failed command's exit code, not the hook's", () => {
    const sandboxOfFailure = sandboxOf()
    const [record] = run(sandboxOfFailure, session("bash -c 'exit 7'")).records

    expect(record).toMatchObject({ ok: false, exit: 7 })
  })

  it('writes the time in UTC, to the millisecond, in the file named for that day and session', () => {
    const own = sandboxOf()
    run(own, session('true'))

    const [name] = fs.readdirSync(own.spool)
    const [record] = spoolLines(own).map((line) => parseSpoolLine(line) as SpoolRecord)
    expect(record.endedAt).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/)
    expect(name).toBe(`${record.endedAt.slice(0, 10).replaceAll('-', '')}-${name.slice(9, -6)}.jsonl`)
    expect(name).toMatch(/^\d{8}-[\w.-]+\.jsonl$/)
  })

  it('records a command that was never timed with no duration', () => {
    const own = sandboxOf()
    const [record] = run(
      own,
      // The trap stamps a start on `trap - DEBUG` itself, so the start is cleared as a shell that never timed it
      '_workscribe_precmd; trap - DEBUG; _workscribe_last_cmd="make"; _workscribe_cmd_start=""; _workscribe_precmd'
    ).records

    expect(record.startedAt).toBe(record.endedAt)
  })

  it('numbers the commands of a session, and tells two sessions apart', () => {
    const own = sandboxOf()
    const first = run(own, `${session('true one')}; true two; _workscribe_precmd`)
    const second = run(own, session('true three'))

    expect(first.records.map((record) => record.id.split(':')[1])).toEqual(['1', '2'])
    expect(new Set([...first.records, ...second.records].map((record) => record.id.split(':')[0])).size).toBe(2)
  })

  it('writes whole seconds when the shell has no EPOCHREALTIME, as a bash older than 5 does', () => {
    const own = sandboxOf()

    const [record] = run(own, `unset EPOCHREALTIME; ${session('true')}`).records

    expect(record.endedAt).toMatch(/\.000Z$/)
    expect(Math.abs(Date.now() - Date.parse(record.endedAt))).toBeLessThan(60_000)
  })

  describe('writing the command as JSON', () => {
    const TEXTS = [
      'echo "double" and \'single\'',
      'echo back\\slash \\\\ \\" \\n literal',
      'printf "a\nb"',
      'tab\tseparated\tcolumns',
      'carriage\rreturn',
      'bell\x07 escape\x1b[0m backspace\b formfeed\f unit\x1f',
      'accents é ü, 日本語, emoji 🎉',
      'echo $HOME `date` $(id) %s %d & | ; > <',
      'unicode literal \\u0041 and {"json":"looking"}',
      '  leading and trailing spaces  ',
    ]

    it.each(TEXTS.map((text) => [JSON.stringify(text), text]))('reads %s back as the same text', (_label, text) => {
      const own = sandboxOf()
      const result = run(own, recording('WORKSCRIBE_TEXT'), { environment: { WORKSCRIBE_TEXT: text } })

      expect(result.lines).toHaveLength(1)
      expect(result.records).toHaveLength(1)
      expect(result.records[0].cmd).toBe(text)
    })

    it('cuts a very long command, and a record is never a line over what an import reads', () => {
      const own = sandboxOf()
      const result = run(own, recording('WORKSCRIBE_TEXT'), { environment: { WORKSCRIBE_TEXT: 'x'.repeat(40_000) } })

      expect(result.records).toHaveLength(1)
      expect(result.records[0].cmd).toHaveLength(16_000)
      expect(result.lines[0].length).toBeLessThan(64 * 1024)
    })

    it('cuts a command that is still too long once its escapes are counted, harder', () => {
      const own = sandboxOf()
      const result = run(own, recording('WORKSCRIBE_TEXT'), {
        environment: { WORKSCRIBE_TEXT: '\u0001'.repeat(16_000) },
      })

      expect(result.records).toHaveLength(1)
      expect(result.records[0].cmd).toHaveLength(4000)
    })

    it('writes a folder with a space, an apostrophe and a dollar sign', () => {
      const own = sandboxOf()
      const directory = path.join(own.root, "it's a $folder")
      fs.mkdirSync(directory)

      const result = run(own, session('true'), { directory })

      expect(result.records).toHaveLength(1)
      expect(result.records[0].cwd).toBe(seenByBash(directory))
    })
  })

  describe('the branch', () => {
    it('is read from .git/HEAD without git, from any depth of the repository', () => {
      const own = sandboxOf()
      const deep = path.join(own.repo, 'a', 'b')
      fs.mkdirSync(deep, { recursive: true })

      expect(run(own, session('true'), { directory: deep }).records[0].branch).toBe('main')
    })

    it('is a branch name with a slash and a quote as they are', () => {
      const own = sandboxOf()
      git(own.repo, 'symbolic-ref', 'HEAD', 'refs/heads/feat/WOR-240-git-bash')

      expect(run(own, session('true')).records[0].branch).toBe('feat/WOR-240-git-bash')
    })

    it("follows a worktree's gitdir file", () => {
      const own = sandboxOf()
      const worktree = path.join(own.root, 'worktree')
      git(own.repo, 'worktree', 'add', '-q', '-b', 'side', worktree)

      expect(run(own, session('true'), { directory: worktree }).records[0].branch).toBe('side')
    })

    it('is null for a detached HEAD', () => {
      const own = sandboxOf()
      git(own.repo, 'checkout', '-q', '--detach')

      const [record] = run(own, session('true')).records
      expect(record.branch).toBeNull()
    })

    it('is left out for a folder with no repository, so the import asks git', () => {
      const own = sandboxOf()
      const plain = path.join(own.root, 'plain')
      fs.mkdirSync(plain)

      const [record] = run(own, session('true'), { directory: plain }).records
      expect(record).toBeDefined()
      expect('branch' in record).toBe(false)
    })

    it("is left out for a HEAD it can't read plainly", () => {
      const own = sandboxOf()
      fs.writeFileSync(path.join(own.repo, '.git', 'HEAD'), 'ref: refs/heads/.invalid\n')

      const [record] = run(own, session('true')).records
      expect('branch' in record).toBe(false)
    })
  })

  describe('what is never written', () => {
    it('is anything run while capture is paused', () => {
      const own = sandboxOf()
      fs.writeFileSync(own.pauseFlag, '')

      expect(run(own, session('true')).lines).toEqual([])
    })

    it('is anything run after an uninstall in a shell left open, which gets no folder back', () => {
      const own = sandboxOf()
      fs.writeFileSync(own.uninstalledFlag, '')
      fs.rmSync(own.spool, { recursive: true, force: true })

      expect(run(own, session('true')).lines).toEqual([])
      expect(fs.existsSync(own.spool)).toBe(false)
    })

    it('is a command run in a folder capture.excludePaths names, or inside one', () => {
      const own = sandboxOf()
      const excluded = path.join(own.root, 'Secret Client')
      const inside = path.join(excluded, 'src')
      fs.mkdirSync(inside, { recursive: true })
      // The file as the CLI writes it
      writeFilters(own, [excluded])

      expect(run(own, session('true'), { directory: excluded }).lines).toEqual([])
      expect(run(own, session('true'), { directory: inside }).lines).toEqual([])
      expect(run(own, session('true')).records).toHaveLength(1)
    })

    it("is not stopped by a folder that only starts like an excluded one's name", () => {
      const own = sandboxOf()
      const excluded = path.join(own.root, 'client')
      const sibling = path.join(own.root, 'client-two')
      fs.mkdirSync(excluded)
      fs.mkdirSync(sibling)
      writeFilters(own, [excluded])

      expect(run(own, session('true'), { directory: sibling }).records).toHaveLength(1)
    })

    it('is read from every entry of the list, whatever the others are', () => {
      const own = sandboxOf()
      const first = path.join(own.root, 'one')
      const second = path.join(own.root, 'two')
      fs.mkdirSync(first)
      fs.mkdirSync(second)
      writeFilters(own, [first, second])

      expect(run(own, session('true'), { directory: second }).lines).toEqual([])
    })

    it('writes everything when the list is empty, missing or damaged', () => {
      const own = sandboxOf()
      writeFilters(own, [])
      expect(run(own, session('true')).records).toHaveLength(1)
      fs.writeFileSync(own.filtersFile, '{ not json')
      expect(run(own, session('true')).records).toHaveLength(2)
      fs.rmSync(own.filtersFile)
      expect(run(own, session('true')).records).toHaveLength(3)
    })

    it('is the line of a first prompt, or the rc-file lines before it', () => {
      const own = sandboxOf()

      expect(run(own, '_workscribe_precmd').lines).toEqual([])
      expect(run(own, 'export AFTER_THE_HOOK=1; _workscribe_precmd').lines).toEqual([])
    })
  })

  describe('the spool folder', () => {
    it('stops a file at its cap and counts the commands it had no room for', () => {
      const own = sandboxOf()
      const result = run(own, `_workscribe_file_cap=400; ${prompts('true one', 'true two', 'true three')}`)

      expect(result.records).toHaveLength(1)
      const [countFile] = fs.readdirSync(own.spool).filter((name) => name.endsWith('.dropped'))
      expect(Number(fs.readFileSync(path.join(own.spool, countFile), 'utf-8'))).toBe(2)
    })

    it('counts a file the import has taken from nothing, so a claim never costs the next command', () => {
      const own = sandboxOf()
      const claim = `mv "$WORKSCRIBE_DIRECTORY/../spool"/*.jsonl "$WORKSCRIBE_DIRECTORY/../claimed"`

      const result = run(own, `_workscribe_file_cap=400; ${prompts('true one', claim)}`)

      // The record of the `mv` fits a file that holds nothing, though the one before it filled the cap
      expect(result.records.map((record) => record.cmd)).toEqual([expect.stringContaining('mv ')])
      expect(fs.existsSync(path.join(own.root, 'claimed'))).toBe(true)
    })

    it('removes record files from two days back or more, and keeps the rest', () => {
      const own = sandboxOf()
      fs.mkdirSync(own.spool)
      const old = path.join(own.spool, '20200101-old.jsonl')
      const recent = path.join(
        own.spool,
        `${new Date(Date.now() - 86_400_000).toISOString().slice(0, 10).replaceAll('-', '')}-yesterday.jsonl`
      )
      const note = path.join(own.spool, '20200101-old.dropped')
      for (const file of [old, recent, note]) fs.writeFileSync(file, '3\n')

      run(own, session('true'))

      expect(fs.existsSync(old)).toBe(false)
      expect(fs.existsSync(recent)).toBe(true)
      // A count of dropped records is the import's to collect, whatever its age
      expect(fs.existsSync(note)).toBe(true)
    })

    it('starts the folder and the file again when the folder was removed while the shell was open', () => {
      const own = sandboxOf()
      const removal = `rm -rf "$WORKSCRIBE_DIRECTORY/../spool"`

      const result = run(own, prompts('true one', removal, 'true two', 'true three'))

      // The `rm` itself and the command before it are lost with the folder; the next record makes it again
      expect(result.records.map((record) => record.cmd)).toContain('true three')
    })

    it('prints nothing for a user who has set failglob and has no spool file yet', () => {
      const own = sandboxOf()

      const result = run(own, `shopt -s failglob; ${session('true')}`)

      expect(result.stderr).toBe('')
      expect(result.records).toHaveLength(1)
    })

    it('makes the folder when it is not there', () => {
      const own = sandboxOf()
      expect(fs.existsSync(own.spool)).toBe(false)

      expect(run(own, session('true')).records).toHaveLength(1)
    })

    it('records nothing and prints nothing when the folder can not be written', () => {
      const own = sandboxOf()
      fs.writeFileSync(own.spool, 'a file where the folder should be')

      const result = run(own, session('true'))

      expect(result.stdout).toBe('')
      expect(result.stderr).toBe('')
    })
  })

  describe('the background import', () => {
    const calls = (sandbox: Sandbox): string[] =>
      fs.existsSync(sandbox.callsFile) ? fs.readFileSync(sandbox.callsFile, 'utf-8').split('\n').filter(Boolean) : []

    it('starts once, with the pinned Node and script, after the first command written', async () => {
      const own = sandboxOf({ pinned: true })

      run(own, `${session('true one')}; true two; _workscribe_precmd`)

      await waitFor(() => (calls(own).length > 0 ? true : null))
      // Give a second start the time it would need to show
      await new Promise((resolve) => setTimeout(resolve, 500))
      expect(calls(own)).toEqual(['--disable-warning=ExperimentalWarning workscribe-script.js _ingest'])
    })

    it('starts again when the interval has passed', async () => {
      const own = sandboxOf({ pinned: true })

      run(own, `${session('true one')}; _workscribe_last_ingest=0; true two; _workscribe_precmd`)

      await waitFor(() => (calls(own).length > 1 ? true : null))
      expect(calls(own)).toHaveLength(2)
    })

    it('starts nothing when the install is not pinned, and the commands are still written', async () => {
      const own = sandboxOf({ pinned: false })

      const result = run(own, session('true'))

      await new Promise((resolve) => setTimeout(resolve, 500))
      expect(calls(own)).toEqual([])
      expect(result.records).toHaveLength(1)
    })

    it('asks for an import after a command that did not fit a full file, which only an import empties', async () => {
      const own = sandboxOf({ pinned: true })

      const result = run(own, `_workscribe_file_cap=10; ${session('true')}`)

      await waitFor(() => (calls(own).length > 0 ? true : null))
      expect(result.records).toHaveLength(0)
      expect(calls(own)).toHaveLength(1)
    })

    it('starts nothing for a command that was not written', async () => {
      const own = sandboxOf({ pinned: true })
      fs.writeFileSync(own.pauseFlag, '')

      run(own, session('true'))

      await new Promise((resolve) => setTimeout(resolve, 500))
      expect(calls(own)).toEqual([])
    })
  })

  it('checks for alerts with the pinned Node, as the other hooks do', async () => {
    const own = sandboxOf({ pinned: true })
    fs.mkdirSync(path.join(own.home, '.workscribe'))
    fs.writeFileSync(path.join(own.home, '.workscribe', 'alerts.pending'), '{}')

    run(own, session('true'))

    const alerts = await waitFor(() => {
      const lines = fs.existsSync(own.callsFile) ? fs.readFileSync(own.callsFile, 'utf-8').split('\n') : []
      return lines.some((line) => line.includes('alerts --check')) ? lines : null
    })
    expect(alerts).not.toBeNull()
  })
})

describe.skipIf(OLD_BASH === undefined)('a bash older than 4.2', () => {
  it('loads the hook and starts nothing: no trap, no prompt command, no record, no output', () => {
    const own = sandboxOf()

    const result = run(own, 'echo "[$PROMPT_COMMAND]"; trap -p DEBUG; true; echo done', { shell: OLD_BASH })

    expect(result.stdout).toBe('[]\ndone\n')
    expect(result.stderr).toBe('')
    expect(result.lines).toEqual([])
  })
})

describe('the template', () => {
  const code = TEMPLATE.split('\n').filter((line) => !line.trimStart().startsWith('#'))
  const functionBodies = (): Map<string, string[]> => {
    const bodies = new Map<string, string[]>()
    let current: string[] | null = null
    for (const line of code) {
      const start = /^(_workscribe_\w+)\(\) \{$/.exec(line)
      if (start) {
        current = []
        bodies.set(start[1], current)
      } else if (line === '}') current = null
      else current?.push(line)
    }
    return bodies
  }

  it('starts no subshell: no command substitution and no backtick anywhere', () => {
    const substitutions = code.filter((line) => /`|\$\((?!\()/.test(line))
    expect(substitutions).toEqual([])
  })

  it('runs an external command only to remove old files and make the folder, once a file, never per prompt', () => {
    const runners = [...functionBodies()].filter(([, body]) => body.some((line) => /\bcommand (rm|mkdir)\b/.test(line)))
    expect(runners.map(([name]) => name).sort()).toEqual(['_workscribe_append', '_workscribe_clean_old'])
    const outsideFiles =
      functionBodies()
        .get('_workscribe_append')
        ?.findIndex((line) => /command mkdir/.test(line)) ?? -1
    expect(outsideFiles).toBeGreaterThan(-1)
  })

  it('starts a process in the background only to import, and in the foreground only to check alerts', () => {
    const starts = code.filter((line) => /"\$_workscribe_node"|command workscribe/.test(line))
    expect(starts.map((line) => (line.includes('_ingest') ? 'import' : 'alerts'))).toEqual([
      'import',
      'alerts',
      'alerts',
    ])
  })

  it('is one hook block, with its version, that holds no secret or machine path of its own', () => {
    expect(TEMPLATE).toMatch(/^# workscribe:hook:start$/m)
    expect(TEMPLATE).toMatch(/^# workscribe:hook-version 5$/m)
    expect(TEMPLATE.trimEnd().endsWith('# workscribe:hook:end')).toBe(true)
    expect(code.join('\n')).not.toMatch(/C:\\|\/Users\//)
  })
})
