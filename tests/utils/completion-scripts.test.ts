import { execFileSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'
import { fishCompletion, zshCompletion } from '../../src/utils/completion-scripts.js'
import { findExecutable } from '../../src/utils/find-executable.js'

const commands = [
  { name: 'sessions', description: "List the day's work" },
  { name: 'history', description: 'Show "quoted" $vars and a \\ slash' },
]

describe('completion scripts', () => {
  it('zsh output escapes apostrophes in descriptions', () => {
    expect(zshCompletion(commands)).toContain(`'sessions:List the day'\\''s work'`)
  })

  // Windows has no zsh of its own
  it.skipIf(process.platform === 'win32' && findExecutable('zsh') === null)('zsh output parses', () => {
    execFileSync('zsh', ['-n', '-c', zshCompletion(commands)], { stdio: 'pipe' })
  })

  it('fish output escapes quotes, dollars and backslashes', () => {
    const script = fishCompletion(commands)
    expect(script).toContain('-d "Show \\"quoted\\" \\$vars and a \\\\ slash"')
  })
})
