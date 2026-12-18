import { describe, it, expect } from 'vitest'
import { powerShellCompletion, type CompletionNode } from '../../src/utils/completion-scripts'

const node = (overrides: Partial<CompletionNode> & { name: string }): CompletionNode => ({
  description: '',
  options: [],
  children: [],
  values: [],
  ...overrides,
})

const TREE = node({
  name: 'workscribe',
  options: [{ flags: ['-V', '--version'], description: 'Print the version', choices: [] }],
  children: [
    node({
      name: 'summary',
      description: "Today's work",
      options: [{ flags: ['-f', '--format'], description: 'The format', choices: ['markdown', 'json'] }],
    }),
    node({
      name: 'sessions',
      description: 'List the day’s work',
      children: [node({ name: 'summary', children: [node({ name: 'set', description: 'Save one' })] })],
    }),
    node({ name: 'completions', description: 'Print a script', values: ['bash', 'powershell'] }),
  ],
})

describe('powerShellCompletion', () => {
  const script = powerShellCompletion(TREE)

  it('registers one native completer for the workscribe command', () => {
    expect(script.match(/Register-ArgumentCompleter/g)).toHaveLength(1)
    expect(script).toContain("Register-ArgumentCompleter -Native -CommandName 'workscribe'")
  })

  it('has an entry for the root, each command and each nested command, by its path', () => {
    for (const key of [
      "''",
      "'summary'",
      "'sessions'",
      "'sessions summary'",
      "'sessions summary set'",
      "'completions'",
    ]) {
      expect(script).toContain(`  ${key} = @{`)
    }
  })

  it('lists every spelling of an option, with its choices', () => {
    expect(script).toContain("'-f' = 'The format'; '--format' = 'The format'")
    expect(script).toContain("'-f' = @('markdown', 'json'); '--format' = @('markdown', 'json')")
  })

  it('lists the values a first argument takes', () => {
    expect(script).toContain("Values = @('bash', 'powershell')")
  })

  it('doubles every quote, straight and typographic, so a description cannot end its string', () => {
    expect(script).toContain("'summary' = 'Today''s work'")
    expect(script).toContain('List the day’’s work')
  })

  it('folds a line break or a tab in a description to one space', () => {
    const output = powerShellCompletion(
      node({ name: 'workscribe', children: [node({ name: 'x', description: 'one\r\ntwo\tthree four' })] })
    )

    expect(output).toContain("'x' = 'one two three four'")
  })

  it('names a flag once, so a repeated one is not a duplicate key in the hashtable', () => {
    const output = powerShellCompletion(
      node({
        name: 'workscribe',
        options: [
          { flags: ['-h', '--help'], description: 'one', choices: [] },
          { flags: ['-h', '--help'], description: 'two', choices: [] },
        ],
      })
    )

    expect(output.match(/'--help' = /g)).toHaveLength(1)
  })

  it('tells a flag or a command once whatever its case, since a hashtable literal reads -v and -V as one key', () => {
    const output = powerShellCompletion(
      node({
        name: 'workscribe',
        options: [
          { flags: ['--verbose', '-v'], description: 'Say more', choices: [] },
          { flags: ['-V', '--version'], description: 'Print the version', choices: [] },
        ],
        children: [node({ name: 'Status', description: 'one' }), node({ name: 'status', description: 'two' })],
      })
    )

    expect(output.match(/'-v' = /gi)).toHaveLength(1)
    expect(output.match(/'status' = /gi)).toHaveLength(2) // the key in Children and the path of its own entry
    expect(output).toContain("'--version' = 'Print the version'")
  })

  it('gives a description that is only white space the name as its tip, which a completion result needs', () => {
    const output = powerShellCompletion(
      node({ name: 'workscribe', children: [node({ name: 'blank', description: ' \t ' })] })
    )

    expect(output).toContain("'blank' = 'blank'")
  })

  it('gives an entry with no description its own name, since a completion result needs a tip', () => {
    expect(script).toContain("'sessions' = 'List the day’’s work'")
    expect(script).toContain("Children = @{ 'set' = 'Save one' }")
    expect(powerShellCompletion(node({ name: 'w', children: [node({ name: 'bare' })] }))).toContain("'bare' = 'bare'")
  })

  it('uses nothing PowerShell 5.1 does not read', () => {
    const code = script.split('Register-ArgumentCompleter')[1]

    expect(code).not.toMatch(/\?\?|\?\.|&&|\|\||\s\?\s/)
  })

  it('starts no process and reads no file when Tab is pressed, which is why it costs nothing at tab time', () => {
    const code = script.split('Register-ArgumentCompleter')[1]

    expect(code).not.toMatch(
      /Start-Process|Process\]::Start|Invoke-Expression|Invoke-Command|Get-Content|Test-Path|\[System\.IO|&\s/
    )
    expect(code).not.toContain('workscribe ')
  })

  it('never lets an error out, so a tab press prints nothing in the prompt', () => {
    expect(script).toMatch(/try \{[\s\S]*\} catch \{ \}\s*\}$/)
  })
})
