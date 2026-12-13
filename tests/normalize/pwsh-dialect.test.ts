import { describe, it, expect } from 'vitest'
import { normalizeCommand } from '../../src/normalize/patterns'
import { isReadOnlyCommand } from '../../src/normalize/read-only'
import { fileOperationsOf } from '../../src/normalize/file-operations'
import { readPathsOf } from '../../src/normalize/read-paths'
import { directoriesOfCommand } from '../../src/normalize/command-directories'
import { gitMovesOf } from '../../src/normalize/git-move'
import { commitMessageOf } from '../../src/normalize/commit-message'
import { runsScriptFromStdin, stdinScriptCount, stdinScriptInterpreters } from '../../src/normalize/stdin-scripts'
import { isExitOfEveryStep, reportedExitCode } from '../../src/normalize/exit-evidence'
import { parseGitInvocation, withoutGitGlobalOptions } from '../../src/normalize/git-invocation'
import { scriptInvocationOf } from '../../src/normalize/project-scripts/invocation'

// What a PowerShell command is read as until it has readers of its own (WOR-231): split by its own rules, and never
// credited with only reading or with touching a file. The same text under POSIX rules is the control.

const pwsh = { dialect: 'pwsh' } as const

describe('normalizeCommand for PowerShell', () => {
  it('classifies each statement by the existing rules, split on ; and &&', () => {
    expect(normalizeCommand('npm test; git status', pwsh).category).toBe('testing')
    expect(normalizeCommand('git status && dotnet build "C:\\src\\app"', pwsh).category).toBe('building')
  })

  it('does not call a command read-only because a Windows path left a quote open', () => {
    const command = 'ls "C:\\dir\\"; rm -r x'

    expect(normalizeCommand(command).category).toBe('exploring')
    expect(normalizeCommand(command, pwsh).category).not.toBe('exploring')
  })

  it('keeps a statement that follows a here-string, so a push after one is still a push', () => {
    expect(normalizeCommand("$m = @'\nnote\n'@; git push origin main", pwsh).category).toBe('shipping')
  })

  it('skips a block comment, so what it hides is not read and what follows it is', () => {
    expect(normalizeCommand('<# rm -rf x #> npm test', pwsh).category).toBe('testing')
  })

  it('names the statement that set the category, as written', () => {
    expect(normalizeCommand('cd C:\\src; npm test', pwsh).matchedStep).toBe('npm test')
  })

  it('classifies a POSIX command the same with or without a dialect', () => {
    expect(normalizeCommand('cd app && npm test', { dialect: 'posix' })).toEqual(normalizeCommand('cd app && npm test'))
  })
})

describe('readers that fail closed for PowerShell', () => {
  it('reads nothing as read-only', () => {
    expect(isReadOnlyCommand('ls src')).toBe(true)
    expect(isReadOnlyCommand('ls src', 'pwsh')).toBe(false)
  })

  it('finds no file deleted or renamed', () => {
    const input = { command: 'rm a.ts', cwd: '/w', home: '/h', isDirectory: () => false }

    expect(fileOperationsOf(input)).toEqual([{ action: 'delete', path: '/w/a.ts' }])
    expect(fileOperationsOf({ ...input, dialect: 'pwsh' })).toEqual([])
  })

  it('names no path read', () => {
    const context = { cwd: '/w', repoRoot: '/w' }

    expect(readPathsOf('cat src/a.ts', context)).toEqual(['src/a.ts'])
    expect(readPathsOf('cat src/a.ts', { ...context, dialect: 'pwsh' })).toEqual([])
  })

  it('cannot place the folders a command ran in', () => {
    expect(directoriesOfCommand({ command: 'cd /a/b', home: '/h' })).toEqual(['/a/b'])
    expect(directoriesOfCommand({ command: 'cd /a/b', home: '/h', dialect: 'pwsh' })).toBeNull()
  })

  it('reads no branch move', () => {
    expect(gitMovesOf('git switch -c feat/x')).toHaveLength(1)
    expect(gitMovesOf('git switch -c feat/x', 'pwsh')).toEqual([])
  })

  it('reads no commit message', () => {
    expect(commitMessageOf('git commit -m "x"', 'git commit -m "x"')?.subject).toBe('x')
    expect(commitMessageOf('git commit -m "x"', 'git commit -m "x"', 'pwsh')).toBeNull()
  })

  it('reads no commit message through the rules either, nor a message file as a POSIX path', () => {
    const message = normalizeCommand("git commit -m 'it''s done'", pwsh)
    const file = normalizeCommand('git commit -F C:\\msg.txt', pwsh)

    expect(message.category).toBe('shipping')
    expect(message.metadata).toEqual({ message: null })
    expect(file.metadata).toEqual({ message: null })
  })

  it('finds no script run from standard input', () => {
    expect(runsScriptFromStdin('python3 -')).toBe(true)
    expect(runsScriptFromStdin('python3 -', 'pwsh')).toBe(false)
    expect(stdinScriptInterpreters('python3 -', 'pwsh')).toEqual([])
    expect(stdinScriptCount('python3 -', 'pwsh')).toBe(0)
  })

  it('gives no credit to a 0 for a line with structure', () => {
    const report = { command: 'npm test && npm run build', category: 'testing', exitCode: 0 }

    expect(reportedExitCode(report)).toBe(0)
    expect(reportedExitCode({ ...report, dialect: 'pwsh' })).toBeNull()
  })

  it('gives none for a PowerShell block, a variable test or a try around the run', () => {
    const exitOf = (command: string) => reportedExitCode({ command, category: 'testing', exitCode: 0, dialect: 'pwsh' })

    expect(exitOf('if ($?) { npm test }')).toBeNull()
    expect(exitOf('try { npm test } catch { }')).toBeNull()
    expect(exitOf('npm test -and $true')).toBeNull()
  })

  it('keeps a 0 for one plain command, and every non-zero code', () => {
    expect(reportedExitCode({ command: 'dotnet test', category: 'testing', exitCode: 0, dialect: 'pwsh' })).toBe(0)
    expect(reportedExitCode({ command: 'a; b', category: 'testing', exitCode: 1, dialect: 'pwsh' })).toBe(1)
  })

  it('claims no more than a command that is every step worked', () => {
    expect(isExitOfEveryStep('rm a && rm b')).toBe(true)
    expect(isExitOfEveryStep('rm a && rm b', 'pwsh')).toBe(false)
  })
})

describe('readers that follow the dialect', () => {
  it('reads git`s words with it, so a Windows path in -C does not hide the subcommand', () => {
    const command = 'git -C "C:\\repo\\" status'

    expect(parseGitInvocation(command, 'pwsh')?.subcommand).toBe('status')
    expect(parseGitInvocation(command, 'pwsh')?.directories).toEqual(['C:\\repo\\'])
    expect(withoutGitGlobalOptions(command, 'pwsh')).toBe('git status')
  })

  it('reads a package script invocation by its words', () => {
    expect(scriptInvocationOf('npm run lint', 'pwsh')).toEqual({ manager: 'npm', script: 'lint' })
  })
})
