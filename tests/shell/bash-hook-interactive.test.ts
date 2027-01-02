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
const HAS_READLINE_LINE = spawnSync('bash', ['-c', '[[ ${BASH_VERSINFO[0]} -ge 4 ]]']).status === 0
// `PS0`, which says a line was entered, is bash 4.4 and later
const HAS_PS0 = spawnSync('bash', ['-c', '[[ $((BASH_VERSINFO[0] * 100 + BASH_VERSINFO[1])) -ge 404 ]]']).status === 0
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
  /** Seconds the stub stays running after a capture, so the shell can be asked about it */
  linger?: number
}

let root: string

beforeAll(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'workscribe-bash-')))
})

function stubFolder(callsFile: string, linger: number): string {
  const binDir = fs.mkdtempSync(path.join(root, 'bin-'))
  const stub = `#!/bin/sh\n[ "$1" = _capture ] && { printf '%s\\036' "$3" >> '${callsFile}'; printf '%s\\036' "$7" >> '${callsFile}.status'; printf '%s\\036' "\${9:-none}" >> '${callsFile}.duration'; exec sleep ${linger}; }\n`
  fs.writeFileSync(path.join(binDir, 'workscribe'), stub, { mode: 0o755 })
  return binDir
}

/** Runs one interactive shell: the commands captured, sorted since captures run in the background, and more. */
function session(options: Session) {
  const { typed, before = [], after = [], isInline = false, history = [], hook = HOOK, linger = 0 } = options
  const home = fs.mkdtempSync(path.join(root, 'home-'))
  const callsFile = path.join(home, 'calls')
  const historyFile = path.join(home, 'history')
  const rcFile = path.join(home, 'rc')
  fs.writeFileSync(historyFile, history.map((line) => `${line}\n`).join(''))
  const hookLines = isInline ? fs.readFileSync(hook, 'utf-8') : `source '${hook}'`
  fs.writeFileSync(rcFile, [...before, hookLines, ...after, ''].join('\n'))

  const shell = spawnSync('bash', ['--rcfile', rcFile, '-i'], {
    cwd: home,
    input: [...typed, 'exit', ''].join('\n'),
    env: { PATH: `${stubFolder(callsFile, linger)}:/usr/bin:/bin`, HOME: home, HISTFILE: historyFile },
    // The captures run in the background and aren't the shell's jobs, so `wait` can't cover them. They inherit this
    // fourth pipe, and `spawnSync` returns only once every holder of it has exited
    stdio: ['pipe', 'pipe', 'pipe', 'pipe'],
    encoding: 'utf-8',
    timeout: SHELL_TIMEOUT_MS,
  })

  const read = (file: string) =>
    (fs.existsSync(file) ? fs.readFileSync(file, 'utf-8').split(RECORD_END) : []).filter((entry) => entry !== '')
  const commands = read(callsFile).sort()
  const durations = read(`${callsFile}.duration`)
  return { commands, statuses: read(`${callsFile}.status`), durations, errors: shell.stderr }
}

const captured = (options: Session): string[] => session(options).commands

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

  // Its trap stays, and calls the new function with no status to return
  it.each(['true', 'set -u'])('runs under the version 3 trap without errors after `%s`', (setting) => {
    const old = ['_workscribe_preexec() { :; }', "trap '_workscribe_preexec' DEBUG"]

    const { errors } = session({ before: old, typed: [setting, 'echo a', 'echo b'] })

    expect(errors).not.toMatch(/numeric argument|unbound variable/)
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

  // A tool that loads later and takes the DEBUG trap at the first prompt, as `bash-preexec` and atuin do
  const TAKES_THE_TRAP = [
    'PROMPT_COMMAND="$PROMPT_COMMAND"$\'\\n\'\'[[ -n "${tool_loaded:-}" ]] || { trap ":" DEBUG; tool_loaded=1; }\'',
  ]

  it('records every line when a tool loaded after it takes the DEBUG trap', () => {
    const typed = ['echo a; echo b', 'echo c | wc -c', '# a note', '']

    expect(captured({ after: TAKES_THE_TRAP, typed })).toEqual(sorted('echo a; echo b', 'echo c | wc -c'))
  })

  it('records a typed command that reads like a PROMPT_COMMAND entry', () => {
    const before = ["PROMPT_COMMAND='echo match'"]

    expect(captured({ before, typed: ['echo match', ''] })).toEqual(['echo match'])
  })

  it('records the line typed, not what it put in history', () => {
    expect(captured({ typed: ['history -s npm test'] })).toEqual(['history -s npm test'])
  })

  it.skipIf(!HAS_PROMPT_ARRAY)('keeps working when a PROMPT_COMMAND array has gaps under `set -u`', () => {
    const before = ['PROMPT_COMMAND=(true)']

    const commands = captured({ before, typed: ['set -u', 'PROMPT_COMMAND[10]=true', 'echo alive', 'echo later'] })

    expect(commands).toEqual(expect.arrayContaining(['echo alive', 'echo later']))
  })

  it('keeps an earlier trap that prints, under `set -T`', () => {
    const before = ["trap 'echo trace' DEBUG", 'set -T']

    const { commands, errors } = session({ before, typed: ['echo a; echo b', 'echo c'] })

    expect(commands).toEqual(sorted('echo a; echo b', 'echo c'))
    expect(errors).not.toContain('command not found')
  })

  it('shows an earlier trap the exit status it would have seen', () => {
    const before = [`trap 'echo "$? $BASH_COMMAND" >> "$HOME/../statuses"' DEBUG`]
    fs.rmSync(path.join(root, 'statuses'), { force: true })

    captured({ before, typed: ['false; echo next'] })

    expect(fs.readFileSync(path.join(root, 'statuses'), 'utf-8')).toContain('1 echo next')
  })

  it('adds no ERR trap call and closes no `set -e` shell when it passes the status on', () => {
    const before = [`trap ':' DEBUG`, `trap 'echo failed >> "$HOME/../errors"' ERR`]
    fs.rmSync(path.join(root, 'errors'), { force: true })

    captured({ before, typed: ['false', 'echo a'] })

    expect(fs.readFileSync(path.join(root, 'errors'), 'utf-8')).toBe('failed\n')
    expect(captured({ before: [`trap ':' DEBUG`], typed: ['set -e', 'false && true', 'echo alive'] })).toContain(
      'echo alive'
    )
  })

  it('records the exit status of a failed line', () => {
    expect(session({ typed: ['(exit 3)'] }).statuses).toContain('3')
  })

  const LONG_LINE = `echo ${'x'.repeat(20_000)}`
  const LONG_HEREDOC = `cat <<EOF\n${`${'y'.repeat(100)}\n`.repeat(200)}EOF`

  it.each([
    ['a long line', LONG_LINE, LONG_LINE.slice(0, 16_000)],
    ['a long heredoc, of which only the first line', LONG_HEREDOC, 'cat <<EOF'],
  ])('cuts %s', (_name, typed, kept) => {
    expect(captured({ typed: typed.split('\n') })).toEqual([kept])
  })

  // As `bash-preexec` works: its `__bp_interactive_mode` must run last at a prompt, so the next command the trap sees
  // is the typed one
  const LIKE_BASH_PREEXEC = [
    '__bp_interactive_mode() { [[ "${1-}" == force || ${#FUNCNAME[*]} -le 1 ]] || return 0; tool_mode=on; }',
    'tool_preexec() { [[ "$tool_mode" == on && "$BASH_COMMAND" != __bp_interactive_mode ]] || return 0; tool_mode=; echo "$BASH_COMMAND" >> "$HOME/../tool"; }',
    'trap tool_preexec DEBUG',
    'PROMPT_COMMAND="${PROMPT_COMMAND:+$PROMPT_COMMAND;}__bp_interactive_mode"',
  ]

  it.each(['before', 'after'])('leaves bash-preexec seeing each command when it is set up %s the hook', (order) => {
    fs.rmSync(path.join(root, 'tool'), { force: true })

    const { commands } = session({ [order]: LIKE_BASH_PREEXEC, typed: ['true first', 'true second'] })

    expect(commands).toEqual(['true first', 'true second'])
    expect(fs.readFileSync(path.join(root, 'tool'), 'utf-8')).toMatch(/^true first$[\s\S]*^true second$/m)
  })

  it('skips no command under `extdebug` after a failed one', () => {
    const before = ['shopt -s extdebug', `trap ':' DEBUG`]

    const commands = captured({ before, typed: ['false', 'true after; echo "$_"', 'false; true next'] })

    expect(commands).toEqual(sorted('false', 'true after; echo "$_"', 'false; true next'))
  })

  // bash 3.2 doesn't set `READLINE_LINE` in a `bind -x` widget, which is what tells one apart from a typed command
  it.skipIf(!HAS_READLINE_LINE).each([
    // It fills the buffer, so the Enter after it runs that line
    ['READLINE_LINE="echo edited"', ['echo a', 'echo b', 'echo edited']],
    ['true inside-widget', ['echo a', 'echo b']],
  ])('records only the lines run around a key binding that runs `%s`', (body, lines) => {
    const before = [`widget() { ${body}; }`, `bind -x '"\\C-t": widget'`]

    expect(captured({ before, typed: ['echo a', '\u0014', '', 'echo b'] })).toEqual(lines)
  })

  it('gives no duration to a line that took the DEBUG trap, whose start can’t be trusted', () => {
    expect(session({ typed: ["sleep 1; trap ':' DEBUG"] }).durations).toEqual(['none'])
  })

  it('adds no job to the shell, which a prompt such as starship would count', () => {
    const after = [
      // As starship counts them: `jobs` once to clear the finished ones, then `jobs -p`
      'count_jobs() { jobs >/dev/null; jobs -p | wc -l >> "$HOME/../jobs"; }',
      `PROMPT_COMMAND="$PROMPT_COMMAND"$'\\n''count_jobs'`,
    ]
    fs.rmSync(path.join(root, 'jobs'), { force: true })

    const { commands } = session({ after, typed: ['true one', 'true two'], linger: 1 })

    expect(commands).toEqual(['true one', 'true two'])
    const counts = fs.readFileSync(path.join(root, 'jobs'), 'utf-8').trim().split('\n').map(Number)
    expect(counts.filter((count) => count > 0)).toEqual([])
  })

  it('leaves `$!` naming the last job you started', () => {
    // In a function, as history expansion reads a typed `$!"`
    const before = ['note_job() { echo "$!" >> "$HOME/../job-id"; }']
    fs.rmSync(path.join(root, 'job-id'), { force: true })

    captured({ before, typed: ['sleep 1 & note_job', 'note_job'] })

    const [started, later] = fs.readFileSync(path.join(root, 'job-id'), 'utf-8').trim().split('\n')
    expect(later).toBe(started)
  })

  // A tool that adds to `PROMPT_COMMAND` after the hook runs behind it at the first prompt, before anything is typed
  const COMPOUND = '[[ -n x ]] && true appended'
  const APPENDED = [`PROMPT_COMMAND="$PROMPT_COMMAND"$'\n''${COMPOUND}'`]
  const APPENDED_AS_ARRAY = [`PROMPT_COMMAND=("\${PROMPT_COMMAND[@]}" '${COMPOUND}')`]

  it('records the typed lines, not a command appended to `PROMPT_COMMAND` after it', () => {
    expect(captured({ after: APPENDED, typed: ['echo a', 'echo b'] })).toEqual(['echo a', 'echo b'])
  })

  it.skipIf(!HAS_PROMPT_ARRAY)('does so when that tool makes `PROMPT_COMMAND` an array', () => {
    expect(captured({ after: APPENDED_AS_ARRAY, typed: ['echo a', 'echo b', 'echo c'] })).toEqual(
      sorted('echo a', 'echo b', 'echo c')
    )
  })

  it('records no indented comment typed on that first line', () => {
    expect(captured({ after: APPENDED, typed: ['  # a note', 'echo b'] })).toEqual(['echo b'])
  })

  it.skipIf(!HAS_PS0)('records a first line that repeats the last one in history', () => {
    const before = ['HISTCONTROL=ignoredups']

    const commands = captured({ before, after: APPENDED, history: ['echo a'], typed: ['echo a', 'echo b'] })

    expect(commands).toEqual(['echo a', 'echo b'])
  })

  it.skipIf(!HAS_PS0)('records no syntax error typed on that first line', () => {
    expect(captured({ after: APPENDED, typed: ['echo )', 'echo b'] })).toEqual(['echo b'])
  })

  it.skipIf(!HAS_PS0)('keeps your `PS0`, and marks it once however often it runs', () => {
    const typed = ['true', 'true', 'echo "$PS0" > "$HOME/../ps0"']
    fs.rmSync(path.join(root, 'ps0'), { force: true })

    captured({ before: ["PS0='mine'"], typed })

    const prompt = fs.readFileSync(path.join(root, 'ps0'), 'utf-8')
    expect(prompt.match(/_workscribe_typed=1/g)).toHaveLength(1)
    expect(prompt.trim().endsWith('mine')).toBe(true)
  })

  it('still records every line when something replaces `PS0` at each prompt', () => {
    const after = [`PROMPT_COMMAND="$PROMPT_COMMAND"$'\n''PS0=other'`]

    expect(captured({ after, typed: ['echo a', 'echo b', 'echo c'] })).toEqual(sorted('echo a', 'echo b', 'echo c'))
  })

  it.skipIf(!HAS_PROMPT_ARRAY)('records every line when a late array element replaces `PS0` at each prompt', () => {
    const after = ['PROMPT_COMMAND=("${PROMPT_COMMAND[@]}" "PS0=other")']

    const commands = captured({ before: ['set +o history'], after, typed: ['echo a', 'echo b', 'echo c'] })

    expect(commands).toEqual(expect.arrayContaining(['echo b', 'echo c']))
  })

  it.skipIf(!HAS_PS0)('keeps the line and its duration when the line itself replaces `PS0`', () => {
    const { commands, durations } = session({ typed: ['PS0=other; history -s npm test'] })

    expect(commands).toEqual(['PS0=other; history -s npm test'])
    expect(durations).not.toContain('none')
  })

  it.skipIf(!HAS_PS0)('takes its marker out of `PS0` when `promptvars` is turned off', () => {
    const before = ["PS0='mine'"]
    const typed = ['shopt -u promptvars', 'echo "$PS0" > "$HOME/../ps0-off"']
    fs.rmSync(path.join(root, 'ps0-off'), { force: true })

    captured({ before, typed })

    expect(fs.readFileSync(path.join(root, 'ps0-off'), 'utf-8')).toBe('mine\n')
  })
})
