import { describe, it, expect, vi } from 'vitest'
import fs from 'fs'
import path from 'path'
import { Command } from 'commander'

// Most commands reach the database module: nothing here runs one, so it can stay empty and never touch the real data
vi.mock('../../src/db', () => ({}))

import { registerAllCommands } from '../../src/cli/commands'

const SKILL = fs.readFileSync(path.join(__dirname, '../../skills/workscribe/SKILL.md'), 'utf-8')

/** The `workscribe …` commands a skill's text runs or names: in its code blocks and in its inline code. */
function commandsIn(markdown: string): string[] {
  const joined = markdown.replace(/\s*\\\n\s*/g, ' ')
  const fenced = joined
    .split('\n')
    .map((line) => line.trim().replace(/^\$ /, ''))
    .filter((line) => line.startsWith('workscribe '))
  const inline = [...joined.matchAll(/`(workscribe [^`]+)`/g)].map((match) => match[1])
  return [...fenced, ...inline]
}

/** Descends the program by the words of a command, to the deepest command they name. */
function resolveCommand(program: Command, words: string[]): Command | null {
  let command = program
  let used = 0
  for (const word of words) {
    const next = command.commands.find((candidate) => candidate.name() === word || candidate.aliases().includes(word))
    if (!next) break
    command = next
    used++
  }
  return used === 0 ? null : command
}

function longOptionsOf(command: Command): string[] {
  const own = command.options.map((option) => option.long ?? '')
  const inherited = command.parent ? longOptionsOf(command.parent) : ['--help', '--version']
  return [...own, ...inherited]
}

/** What in the text isn't in the program: a command that doesn't exist, or an option the command doesn't take. */
function problemsIn(markdown: string, program: Command): string[] {
  return commandsIn(markdown).flatMap((text) => {
    const tokens = text
      .split(/\s+/)
      .slice(1)
      .map((token) => token.replace(/^['"]|['"]$/g, ''))
    const words = tokens.filter(
      (token, index) =>
        /^[a-z][a-z-]*$/.test(token) && tokens.slice(0, index).every((before) => !before.startsWith('-'))
    )
    const options = tokens.filter((token) => token.startsWith('--')).map((token) => token.split('=')[0])
    const resolved = resolveCommand(program, words)
    if (resolved === null) return [`\`${text}\`: there is no such command`]
    const known = longOptionsOf(resolved)
    return options
      .filter((option) => !known.includes(option))
      .map((option) => `\`${text}\`: ${resolved.name()} has no ${option}`)
  })
}

function realProgram(): Command {
  const program = new Command()
  registerAllCommands(program)
  return program
}

describe('commandsIn', () => {
  it('finds the commands in code blocks and in inline code, and joins a line continued with a backslash', () => {
    const text = [
      'Run `workscribe context` first.',
      '```bash',
      'workscribe sessions summary set \\',
      "  --key abc <<'EOF'",
      '```',
    ].join('\n')

    expect(commandsIn(text)).toEqual(["workscribe sessions summary set --key abc <<'EOF'", 'workscribe context'])
  })

  it('finds an indented command and one written with a `$ ` prompt', () => {
    expect(commandsIn('```\n  workscribe summary --all\n$ workscribe week\n```')).toEqual([
      'workscribe summary --all',
      'workscribe week',
    ])
  })

  it('ignores prose that merely says the word', () => {
    expect(commandsIn("Workscribe records the developer's commands. Start every command with workscribe.")).toEqual([])
  })
})

describe('problemsIn', () => {
  const program = realProgram()

  it('has nothing to say about commands and options the program has', () => {
    const text =
      'Run `workscribe summary --all` or `workscribe sessions summary set --key k`, then `workscribe week --by day`.'

    expect(problemsIn(text, program)).toEqual([])
  })

  it('says when a command does not exist', () => {
    expect(problemsIn('Run `workscribe summarise`.', program)).toEqual([
      '`workscribe summarise`: there is no such command',
    ])
  })

  it('says when a command does not take an option', () => {
    expect(problemsIn('Run `workscribe sessions --everything`.', program)).toEqual([
      '`workscribe sessions --everything`: sessions has no --everything',
    ])
  })
})

describe('the Workscribe agent skill', () => {
  it('names only commands and options the CLI has', () => {
    expect(problemsIn(SKILL, realProgram())).toEqual([])
  })

  it('tells how to see the whole day, since `summary` shows the current directory', () => {
    expect(SKILL).toContain('workscribe summary --all')
  })

  it('says it covers every project, and what to do when asked about one', () => {
    expect(SKILL).toMatch(/every project/i)
    expect(SKILL).toMatch(/one project/i)
  })
})
