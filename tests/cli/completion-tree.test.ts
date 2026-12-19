import { describe, it, expect, vi } from 'vitest'
import { Command } from 'commander'

// Most commands reach the database module: nothing here runs one
vi.mock('../../src/db', () => ({}))

import { registerAllCommands } from '../../src/cli/commands'
import { getCompletionTree, HIDDEN_COMMANDS } from '../../src/cli/completions'
import { powerShellCompletion, type CompletionNode } from '../../src/utils/completion-scripts'

const program = new Command()
registerAllCommands(program)

/** The child of a node by its name, or a failure that names it. */
function childNamed(node: CompletionNode, name: string): CompletionNode {
  const child = node.children.find((candidate) => candidate.name === name)
  if (!child) throw new Error(`No command named ${name} under ${node.name}`)
  return child
}

function everyNode(node: CompletionNode, path: string[] = []): { path: string[]; node: CompletionNode }[] {
  return [{ path, node }, ...node.children.flatMap((child) => everyNode(child, [...path, child.name]))]
}

describe('getCompletionTree', () => {
  const tree = getCompletionTree(program)

  it('holds the public commands and none of the hidden ones', () => {
    const names = tree.children.map((child) => child.name)

    expect(names).toContain('status')
    expect(names).toContain('sessions')
    for (const hidden of HIDDEN_COMMANDS) expect(names).not.toContain(hidden)
    expect(names).not.toContain('help')
  })

  it('holds nested commands and the options of each command', () => {
    const summary = childNamed(childNamed(tree, 'sessions'), 'summary')

    expect(summary.children.map((child) => child.name)).toContain('set')
    const status = childNamed(tree, 'status')
    expect(status.options.flatMap((option) => option.flags)).toContain('--shell')
  })

  it('names the values of the options the commands check themselves, so Tab offers them', () => {
    const summary = childNamed(tree, 'summary')
    const optionOf = (flag: string) => summary.options.find((option) => option.flags.includes(flag))

    expect(optionOf('--format')?.choices).toEqual(['markdown', 'json', 'text'])
    expect(optionOf('--by')?.choices).toEqual(['project', 'day'])
  })

  it('names the shells the completions command takes', () => {
    const completions = childNamed(tree, 'completions')

    expect(completions.values).toEqual(expect.arrayContaining(['bash', 'zsh', 'fish', 'powershell', 'pwsh']))
  })
})

describe('the PowerShell script covers the whole program', () => {
  const script = powerShellCompletion(getCompletionTree(program))

  it('has an entry for every public command and subcommand, however deep, and lists every public option (WOR-239)', () => {
    for (const { path, node } of everyNode(getCompletionTree(program))) {
      expect(script, `command ${path.join(' ') || '(root)'}`).toContain(`  '${path.join(' ')}' = @{`)
      for (const option of node.options) {
        for (const flag of option.flags) expect(script, `${path.join(' ')} ${flag}`).toContain(`'${flag}' = `)
      }
    }
  })

  it('names no hidden command anywhere', () => {
    for (const hidden of HIDDEN_COMMANDS) expect(script).not.toContain(hidden)
  })
})
