import { describe, it, expect } from 'vitest'
import { normalizeCommand } from '../../src/normalize/patterns'
import { isReadOnlyCommand, readOnlyMetadata } from '../../src/normalize/read-only'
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
  it('finds no file deleted or renamed', () => {
    const input = { command: 'rm a.ts', cwd: '/w', home: '/h', isDirectory: () => false, platform: 'linux' as const }

    expect(fileOperationsOf(input)).toEqual([{ action: 'delete', path: '/w/a.ts' }])
    expect(fileOperationsOf({ ...input, dialect: 'pwsh' })).toEqual([])
  })

  it('names no path read', () => {
    const context = { cwd: '/w', repoRoot: '/w' }

    expect(readPathsOf('cat src/a.ts', context)).toEqual(['src/a.ts'])
    expect(readPathsOf('cat src/a.ts', { ...context, dialect: 'pwsh' })).toEqual([])
  })

  it('cannot place the folders a command ran in', () => {
    expect(directoriesOfCommand({ command: 'cd /a/b', home: '/h', platform: 'linux' })).toEqual(['/a/b'])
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

describe('read-only commands in PowerShell', () => {
  const reads = (command: string, platform: NodeJS.Platform = 'win32') => isReadOnlyCommand(command, 'pwsh', platform)

  it.each([
    'get-content',
    'get-childitem',
    'get-item',
    'select-string',
    'test-path',
    'resolve-path',
    'get-location',
    'get-date',
    'gc',
    'type',
    'gci',
    'dir',
    'gi',
    'sls',
    'gl',
    'pwd',
    'ls',
    'cat',
    'findstr',
  ])('reads by every name and in any case: %s', (name) => {
    expect(reads(`${name} x`)).toBe(true)
    expect(reads(`${name.toUpperCase()} x`)).toBe(true)
  })

  it.each([
    'Get-Content x.txt',
    'get-content x.txt',
    'Get-ChildItem -Recurse src',
    'GCI -Recurse',
    'gc x | Select-String error',
    'dir C:\\src',
    'type notes.txt',
    'Test-Path C:\\src\\a.ts',
    'Get-Location',
    'findstr /s todo *.ts',
    'git status',
    'git.exe log --oneline',
    'Get-Content x | Select-String y | Sort-Object | Select-Object -First 3',
    'Get-ChildItem | Measure-Object',
    'grep x f | head',
    'Set-Location src; Get-Content y',
    'Get-Content $(Get-Date)',
  ])('reads: %s', (command) => {
    expect(reads(command)).toBe(true)
  })

  it.each([
    'Get-ChildItem | Where-Object { $_.Length -gt 1 }',
    'Get-ChildItem | ForEach-Object { Remove-Item $_ }',
    'Get-ChildItem | where Length',
    'Get-ChildItem | ? Length',
    'Get-ChildItem | % Name',
    'Get-Content x | Set-Content y',
    'Get-Content x | Out-File y',
    'Get-Content (Remove-Item x -PassThru)',
    'Get-Content @(1)',
    'Get-Content ${env:X}',
    'Get-Content $(Remove-Item x)',
    'Remove-Item x',
    'Get-Content x; Remove-Item y',
    'find . -delete',
    'sort x -o y',
    'sed -i s/a/b/ f',
    'python -c "print(1)" > out.txt',
  ])('does not read: %s', (command) => {
    expect(reads(command)).toBe(false)
  })

  it('reads a command whose output goes to $null, on any platform', () => {
    expect(reads('Get-Content x > $null', 'linux')).toBe(true)
    expect(reads('Get-Content x 2>$null', 'linux')).toBe(true)
    expect(reads('Get-Content x *> $null', 'linux')).toBe(true)
    expect(reads('Get-Content x > $NULL', 'linux')).toBe(true)
  })

  it('reads one that goes to NUL only on Windows, where NUL is a device', () => {
    expect(reads('Get-Content x > NUL', 'win32')).toBe(true)
    expect(reads('Get-Content x > nul', 'win32')).toBe(true)
    expect(reads('Get-Content x > NUL', 'linux')).toBe(false)
    expect(reads('Get-Content x > nul', 'darwin')).toBe(false)
  })

  it.each([
    'Get-Content x; Write-Host (Remove-Item y)',
    'gc x; echo (rm y)',
    'gc x; sl (rm y)',
    'gc x; cd (rm y)',
    'gc x; Write-Output @(rm y)',
    'gc x; Write-Host { rm y }',
  ])('does not read a command that hides work in a glue word: %s', (command) => {
    expect(reads(command)).toBe(false)
    expect(normalizeCommand(command, pwsh).category).not.toBe('exploring')
  })

  it('does not read one that goes to a file', () => {
    expect(reads('Get-Content x > out.txt')).toBe(false)
    expect(reads('Get-Content x *> $null; Get-Content y > out.txt')).toBe(false)
  })

  it('keeps `nul` a file in a POSIX shell, on any platform', () => {
    expect(isReadOnlyCommand('ls > nul')).toBe(false)
    expect(isReadOnlyCommand('ls > nul', 'posix', 'win32')).toBe(false)
  })

  it('keeps /dev/null harmless in a POSIX shell', () => {
    expect(isReadOnlyCommand('ls > /dev/null')).toBe(true)
  })

  it('does not know a cmdlet in a POSIX shell', () => {
    expect(isReadOnlyCommand('Get-Content x', 'posix')).toBe(false)
  })

  it('stores the tool in lower case', () => {
    expect(readOnlyMetadata('Get-Content x', 'pwsh')).toEqual({ tool: 'get-content' })
  })

  it('stores the subcommand of git.exe', () => {
    expect(readOnlyMetadata('git.exe log', 'pwsh')).toEqual({ subcommand: 'log' })
  })

  it('keeps the case of a tool in a POSIX shell', () => {
    expect(readOnlyMetadata('Cat f')).toEqual({ tool: 'Cat' })
  })

  it('files a read as exploring', () => {
    expect(normalizeCommand('Get-Content src\\a.ts', pwsh).category).toBe('exploring')
  })

  it('reads no paths in PowerShell yet', () => {
    const context = { cwd: 'C:\\w', repoRoot: 'C:\\w', dialect: 'pwsh' } as const

    expect(readPathsOf('Get-Content src\\a.ts', context)).toEqual([])
  })
})

describe('what is filed under files in PowerShell', () => {
  it.each([
    ['Remove-Item x', 'remove-item'],
    ['remove-item -Recurse x', 'remove-item'],
    ['Move-Item a b', 'move-item'],
    ['Copy-Item a b', 'copy-item'],
    ['New-Item -ItemType Directory d', 'new-item'],
    ['Rename-Item a b', 'rename-item'],
    ['del x', 'del'],
    ['ERASE x', 'erase'],
    ['copy a b', 'copy'],
    ['move a b', 'move'],
    ['md d', 'md'],
    ['ren a b', 'ren'],
    ['xcopy a b /s', 'xcopy'],
    ['robocopy a b', 'robocopy'],
    ['icacls x /grant u:F', 'icacls'],
  ])('files %s under the tool %s', (command, tool) => {
    expect(normalizeCommand(command, pwsh)).toMatchObject({ category: 'files', metadata: { tool } })
  })

  it('names a cmdlet in a POSIX shell too, since its name is unambiguous', () => {
    expect(normalizeCommand('Remove-Item x').category).toBe('files')
  })

  it.each(['del x', 'copy a b', 'move a b', 'md d', 'ren a b'])(
    'leaves %s unclassified in a POSIX shell',
    (command) => {
      expect(normalizeCommand(command).category).toBe('other')
      expect(normalizeCommand(command, { dialect: 'posix' }).category).toBe('other')
    }
  )

  it('does not take a word that only starts like one', () => {
    expect(normalizeCommand('copy-tool a', pwsh).category).toBe('other')
    expect(normalizeCommand('delete-me', pwsh).category).toBe('other')
  })

  it('reads an assignment to an environment variable, with spaces around the =', () => {
    expect(normalizeCommand('$env:PATH = "C:\\x;" + $env:PATH', pwsh)).toMatchObject({
      category: 'files',
      metadata: { variable: 'PATH' },
    })
  })

  it('reads an assignment to an environment variable, with none', () => {
    expect(normalizeCommand("$env:A='b'", pwsh)).toMatchObject({ category: 'files', metadata: { variable: 'A' } })
  })

  it('does not read one in a POSIX shell', () => {
    expect(normalizeCommand('$env:PATH = "x"').category).toBe('other')
  })

  it.each([
    ['pwsh build.ps1', 'pwsh'],
    ['powershell -File x.ps1', 'powershell'],
  ])('files %s as a script run by %s', (command, shell) => {
    expect(normalizeCommand(command, pwsh)).toMatchObject({ category: 'running', metadata: { shell } })
  })

  it('leaves a pwsh script run from a POSIX shell as it was', () => {
    expect(normalizeCommand('pwsh build.ps1').category).toBe('other')
  })

  it('lets the work that matters name a compound command', () => {
    expect(normalizeCommand('Remove-Item x; npm test', pwsh).category).toBe('testing')
    expect(normalizeCommand('Get-Content x; Remove-Item y', pwsh).category).toBe('files')
  })
})

describe('an executable typed with its extension in PowerShell', () => {
  it.each([
    ['git.exe status', 'git status'],
    ['node.exe x.js', 'node x.js'],
    ['npm.exe test', 'npm test'],
  ])('classifies %s as it does %s', (typed, bare) => {
    expect(normalizeCommand(typed, pwsh).category).toBe(normalizeCommand(bare, pwsh).category)
  })

  it('names the runtime of node.exe', () => {
    expect(normalizeCommand('node.exe x.js', pwsh)).toMatchObject({
      category: 'running',
      metadata: { runtime: 'node' },
    })
  })

  it('parses the subcommand of git.exe past its global options', () => {
    expect(parseGitInvocation('git.exe -C d push', 'pwsh')?.subcommand).toBe('push')
  })

  it('drops the global options of git.exe for the rules', () => {
    expect(withoutGitGlobalOptions('git.exe -C d push', 'pwsh')).toBe('git push')
  })

  it('files git.exe -C d push as a push', () => {
    expect(normalizeCommand('git.exe -C d push', pwsh).category).toBe('shipping')
  })

  it('reads no commit message, which PowerShell has no reader for yet', () => {
    expect(normalizeCommand('git.exe commit -m "x"', pwsh)).toMatchObject({
      category: 'shipping',
      metadata: { message: null },
    })
  })

  it.each(['GIT.EXE status', 'Git.exe log'])('does not read %s as git: only the extension ignores case', (command) => {
    expect(normalizeCommand(command, pwsh).category).toBe('other')
  })

  it('leaves a path to one alone', () => {
    expect(normalizeCommand('C:\\tools\\git.exe status', pwsh).category).toBe('other')
  })
})

describe('an executable typed with its extension in a POSIX shell', () => {
  it('is not reclassified: no POSIX command changes category', () => {
    expect(normalizeCommand('cat.exe a').category).toBe('other')
    expect(normalizeCommand('git.exe commit -m "x"').category).toBe('other')
  })

  it('parses git.exe as no git command in a POSIX shell', () => {
    expect(parseGitInvocation('git.exe -C d push')).toBeNull()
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
