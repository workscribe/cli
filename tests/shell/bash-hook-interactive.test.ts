import { describe, it, expect, beforeAll, vi } from 'vitest'
import { spawnSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { injectBinaryPath } from '../../src/capture/shell-hook'

// The bash hook reads each line from history, which only an interactive shell keeps: these tests type their lines
// into `bash -i` on stdin, against a stub `workscribe` that appends the command of every capture (WOR-260)
const HOOK = path.join(__dirname, '..', '..', 'shell', 'hook.bash')
const IS_WINDOWS = process.platform === 'win32'
const HAS_BASH = spawnSync('bash', ['-c', 'exit 0']).status === 0
const HAS_PROMPT_ARRAY =
  spawnSync('bash', ['-c', '(( BASH_VERSINFO[0] * 100 + BASH_VERSINFO[1] >= 501 ))']).status === 0
const RECORD_END = '\u001e'
const SHELL_TIMEOUT_MS = 30_000
vi.setConfig({ testTimeout: SHELL_TIMEOUT_MS + 5000 })

interface Session {
  /** Lines typed at the prompt, one after another */
  typed: string[]
  /** rc lines before and after the hook */
  before?: string[]
  after?: string[]
  /** The hook written into the rc file, as `init` does, instead of sourced from another file */
  isInline?: boolean
  /** What the history file holds when the shell starts */
  history?: string[]
  hook?: string
}

let root: string

beforeAll(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'workscribe-bash-')))
})

function stubFolder(callsFile: string): string {
  const binDir = fs.mkdtempSync(path.join(root, 'bin-'))
  const stub = `#!/bin/sh\n[ "$1" = _capture ] && printf '%s\\036' "$3" >> '${callsFile}'\n`
  fs.writeFileSync(path.join(binDir, 'workscribe'), stub, { mode: 0o755 })
  return binDir
}

/** Runs one interactive shell and returns the commands captured, sorted: the captures run in the background. */
function captured({ typed, before = [], after = [], isInline = false, history = [], hook = HOOK }: Session): string[] {
  const home = fs.mkdtempSync(path.join(root, 'home-'))
  const callsFile = path.join(home, 'calls')
  const historyFile = path.join(home, 'history')
  const rcFile = path.join(home, 'rc')
  fs.writeFileSync(historyFile, history.map((line) => `${line}\n`).join(''))
  const hookLines = isInline ? fs.readFileSync(hook, 'utf-8') : `source '${hook}'`
  fs.writeFileSync(rcFile, [...before, hookLines, ...after, ''].join('\n'))

  spawnSync('bash', ['--rcfile', rcFile, '-i'], {
    cwd: home,
    // `wait` keeps the shell open until the background captures have written
    input: [...typed, 'wait', 'exit', ''].join('\n'),
    env: { PATH: `${stubFolder(callsFile)}:/usr/bin:/bin`, HOME: home, HISTFILE: historyFile },
    encoding: 'utf-8',
    timeout: SHELL_TIMEOUT_MS,
  })

  const calls = fs.existsSync(callsFile) ? fs.readFileSync(callsFile, 'utf-8').split(RECORD_END) : []
  return calls.filter((command) => command !== '' && command !== 'wait').sort()
}

const sorted = (...commands: string[]) => [...commands].sort()

describe.skipIf(IS_WINDOWS || !HAS_BASH)('the bash hook at a prompt', () => {
  it.each(['echo one && echo two', 'false || echo other', 'echo a; echo b', 'echo a | wc -c', '(echo sub)'])(
    'records the whole line: %s',
    (line) => {
      expect(captured({ typed: [line] })).toEqual([line])
    }
  )

  it('records a command typed over several lines as one', () => {
    const heredoc = captured({ typed: ['cat <<EOF', 'body', 'EOF'] })
    const continued = captured({ typed: ['echo a &&', 'echo b'] })

    // bash 3.2 keeps only a heredoc's first line in history; the CLI stores no body either way
    expect(heredoc).toHaveLength(1)
    expect(heredoc[0].startsWith('cat <<EOF')).toBe(true)
    expect(continued).toHaveLength(1)
    expect(continued[0]).toMatch(/^echo a &&\s+echo b$/)
  })

  it('records a loop once, as typed', () => {
    const line = 'for i in 1 2; do echo $i; done'

    expect(captured({ typed: [line] })).toEqual([line])
  })

  it('records nothing for an empty Enter, a comment or a syntax error', () => {
    expect(captured({ typed: ['echo a', '', '# a note', 'echo (', ''] })).toEqual(['echo a'])
  })

  it('records no prompt function, and keeps a DEBUG trap set before a sourced hook', () => {
    const before = [
      `trap 'echo "$BASH_COMMAND" >> "$HOME/../seen"' DEBUG`,
      'PROMPT_COMMAND="my_prompt;"',
      'my_prompt() { :; }',
    ]
    fs.rmSync(path.join(root, 'seen'), { force: true })

    expect(captured({ before, typed: ['echo one && echo two', ''] })).toEqual(['echo one && echo two'])
    expect(fs.readFileSync(path.join(root, 'seen'), 'utf-8')).toContain('echo two')
  })

  it('works written into the rc file, with a trap already set', () => {
    const before = [`trap ':' DEBUG`]

    expect(captured({ before, isInline: true, typed: ['echo a | wc -c'] })).toEqual(['echo a | wc -c'])
  })

  it.each(['ignoredups', 'ignoreboth', 'erasedups'])('records each repeat under HISTCONTROL=%s', (control) => {
    const line = 'll / && echo a>/dev/null'
    const after = [`HISTCONTROL=${control}`, "alias ll='ls -d'"]

    expect(captured({ after, typed: [line, line] })).toEqual(sorted(line, line))
  })

  it('records the command, not the line before it, for a line history ignores', () => {
    const typed = ['echo one && echo two', ' echo one']

    expect(captured({ after: ['HISTCONTROL=ignorespace'], typed })).toEqual(sorted('echo one && echo two', 'echo one'))
  })

  it('records the first command when history is off', () => {
    expect(captured({ typed: ['set +o history', 'true git-push'] })).toContain('true git-push')
  })

  it('reads the line whatever HISTTIMEFORMAT is', () => {
    expect(captured({ after: ["HISTTIMEFORMAT='%F %T '"], typed: ['echo a; echo b'] })).toEqual(['echo a; echo b'])
  })

  it('records nothing from the history file at the first prompt', () => {
    expect(captured({ history: ['rm -rf old-command'], typed: ['', 'echo new'] })).toEqual(['echo new'])
  })

  it('records nothing run by a prompt entry added after the hook', () => {
    const after = ['PROMPT_COMMAND="$PROMPT_COMMAND; history -a; history -n"']

    expect(captured({ after, typed: ['echo a', '', ''] })).toEqual(['echo a'])
  })

  it('records once when sourced twice', () => {
    expect(captured({ after: [`source '${HOOK}'`], typed: ['echo a; echo b'] })).toEqual(['echo a; echo b'])
  })

  it('takes over from the version 3 hook when the new one is sourced in the same shell', () => {
    const old = [
      '_workscribe_preexec() { :; }',
      '_workscribe_precmd() { :; }',
      "trap '_workscribe_preexec' DEBUG",
      'PROMPT_COMMAND="_workscribe_precmd"',
    ]

    expect(captured({ before: old, typed: ['echo a; echo b'] })).toEqual(['echo a; echo b'])
  })

  it('passes the exit status on to the next prompt function, without closing a `set -e` shell', () => {
    const before = [`PROMPT_COMMAND='printf "%s\\n" $? >> "$HOME/../status"'`]
    fs.rmSync(path.join(root, 'status'), { force: true })

    captured({ before, typed: ['(exit 3)'] })
    expect(fs.readFileSync(path.join(root, 'status'), 'utf-8').split('\n')).toContain('3')

    expect(captured({ typed: ['set -e', 'false && true', 'echo alive'] })).toContain('echo alive')
  })

  it('records through the pinned form init writes', () => {
    const calls = path.join(root, 'pinned-calls')
    const script = path.join(root, 'pinned.js')
    fs.writeFileSync(script, `require('fs').appendFileSync(${JSON.stringify(calls)}, process.argv[4] + '\\n')`, {
      mode: 0o755,
    })
    const hook = path.join(root, 'hook.pinned')
    fs.writeFileSync(hook, injectBinaryPath(fs.readFileSync(HOOK, 'utf-8'), script, process.execPath))

    captured({ hook, typed: ['echo a; echo b', 'sleep 1'] })

    expect(fs.readFileSync(calls, 'utf-8')).toContain('echo a; echo b\n')
  })

  it('works under `set -u`, with no PROMPT_COMMAND yet', () => {
    const before = ['unset PROMPT_COMMAND', 'set -u']

    expect(captured({ before, typed: ['echo a; echo b', ''] })).toEqual(['echo a; echo b'])
  })

  it('records nothing from inside functions under `set -T`', () => {
    const before = ['my_prompt() { true inside; }', 'PROMPT_COMMAND=my_prompt', 'set -T']

    expect(captured({ before, typed: ['', 'echo a; echo b', ''] })).toEqual(['echo a; echo b'])
  })

  it.skipIf(!HAS_PROMPT_ARRAY)('keeps an array PROMPT_COMMAND, also one added to after the hook', () => {
    const before = ['first_prompt() { echo first >> "$HOME/../array"; }', 'PROMPT_COMMAND=(first_prompt)']
    const after = [`PROMPT_COMMAND+=('history -a')`]
    fs.rmSync(path.join(root, 'array'), { force: true })

    expect(captured({ before, after, typed: ['echo a; echo b', '', ''] })).toEqual(['echo a; echo b'])
    expect(fs.readFileSync(path.join(root, 'array'), 'utf-8')).toContain('first')
  })
})
