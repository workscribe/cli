import { describe, it, expect } from 'vitest'
import { dialectMetadata, dialectOfMetadata, withoutDialect } from '../../src/capture/shell-dialect'
import {
  closingQuotePositions,
  commentStart,
  containsCommandSubstitution,
  isOutsideQuotes,
  maskQuotedText,
  shellWords,
  stripComments,
} from '../../src/capture/shell-syntax'
import {
  boundedCommand,
  commandSteps,
  isGlueStep,
  MAX_STORED_COMMAND_LENGTH,
  simpleCommandOf,
  stripHeredocBodies,
} from '../../src/capture/command-steps'
import type { ShellDialect } from '../../src/capture/shell-dialect'

const wordsOf = (text: string, dialect: ShellDialect) => shellWords(text, dialect).map(({ word }) => word)

describe('shellWords in PowerShell', () => {
  it('keeps a Windows path as it is, where POSIX rules would eat the backslashes', () => {
    expect(wordsOf('cd C:\\Users\\dev\\repo', 'pwsh')).toEqual(['cd', 'C:\\Users\\dev\\repo'])
    expect(wordsOf('cd C:\\Users\\dev\\repo', 'posix')).toEqual(['cd', 'C:Usersdevrepo'])
  })

  it('closes a quoted path that ends in a backslash', () => {
    expect(wordsOf('ls "C:\\dir\\" x', 'pwsh')).toEqual(['ls', 'C:\\dir\\', 'x'])
    expect(wordsOf('ls "C:\\dir\\" x', 'posix')).toEqual(['ls', 'C:dir" x'])
  })

  it('escapes with a backtick, and reads a doubled quote as one', () => {
    expect(wordsOf('echo a` b `"c`"', 'pwsh')).toEqual(['echo', 'a b', '"c"'])
    expect(wordsOf('echo \'it\'\'s\' "say ""hi"""', 'pwsh')).toEqual(['echo', "it's", 'say "hi"'])
  })

  it('does not escape inside single quotes, where a backtick is text', () => {
    expect(wordsOf("echo 'a`b' c", 'pwsh')).toEqual(['echo', 'a`b', 'c'])
  })

  it('reads typographic quotes as quotes', () => {
    expect(wordsOf('echo “a b” ‘c d’', 'pwsh')).toEqual(['echo', 'a b', 'c d'])
  })

  it('reads the same text as before when no dialect is given', () => {
    expect(shellWords('git commit -m "a \\" b"')).toEqual(shellWords('git commit -m "a \\" b"', 'posix'))
    expect(wordsOf('git commit -m "a \\" b"', 'posix')).toEqual(['git', 'commit', '-m', 'a " b'])
  })
})

describe('the quote scanners in PowerShell', () => {
  it('finds where a quoted Windows path closes', () => {
    expect([...closingQuotePositions('"C:\\dir\\" -p "b"', 'pwsh')]).toEqual([8, 15])
    expect([...closingQuotePositions('"C:\\dir\\" -p "b"', 'posix')]).toEqual([])
  })

  it('knows what is outside quotes, and masks what is inside', () => {
    expect(isOutsideQuotes('a "b; c" d', 4, 'pwsh')).toBe(false)
    expect(maskQuotedText('ls "C:\\x\\"; rm y', 'pwsh')).toBe('ls _______; rm y')
  })

  it('starts a comment at a word that begins with #', () => {
    expect(commentStart('ls C:\\x # note', 'pwsh')).toBe(8)
    expect(stripComments("ls 'a # b' # c", 'pwsh')).toBe("ls 'a # b' ")
  })
})

describe('command substitution in PowerShell', () => {
  it('is $(…), also inside double quotes but not single quotes', () => {
    expect(containsCommandSubstitution('echo $(Get-Date)', 'pwsh')).toBe(true)
    expect(containsCommandSubstitution('echo "now: $(Get-Date)"', 'pwsh')).toBe(true)
    expect(containsCommandSubstitution("echo 'now: $(Get-Date)'", 'pwsh')).toBe(false)
  })

  it('is not a backtick, which escapes, or <( and >(, which do not exist', () => {
    expect(containsCommandSubstitution('echo `date`', 'pwsh')).toBe(false)
    expect(containsCommandSubstitution('echo `date`', 'posix')).toBe(true)
    expect(containsCommandSubstitution('diff <(a) b', 'pwsh')).toBe(false)
    expect(containsCommandSubstitution('diff <(a) b', 'posix')).toBe(true)
  })
})

describe('commandSteps in PowerShell', () => {
  it('splits on ;, &&, || and a new line', () => {
    expect(commandSteps('a; b && c || d\ne', 'pwsh')).toEqual(['a', 'b', 'c', 'd', 'e'])
  })

  it('keeps a call operator at the start of a statement, and splits on a & elsewhere', () => {
    expect(commandSteps('& "C:\\Tools\\x.exe" arg', 'pwsh')).toEqual(['& "C:\\Tools\\x.exe" arg'])
    expect(commandSteps('a;& b', 'pwsh')).toEqual(['a', '& b'])
    expect(commandSteps('Start-Job { x } & rm -r y', 'pwsh')).toEqual(['Start-Job { x }', 'rm -r y'])
  })

  it('keeps a call operator after a block or group opening, an assignment or a pipe', () => {
    // The leading `if` is a POSIX keyword prefix, which both dialects drop; the call stays in one step
    expect(commandSteps('if ($x) { & "C:\\a b\\x.exe" arg }', 'pwsh')).toEqual(['($x) { & "C:\\a b\\x.exe" arg }'])
    expect(commandSteps('$out = & git status', 'pwsh')).toEqual(['$out = & git status'])
    expect(commandSteps('Get-Item x | & "C:\\y.exe"', 'pwsh')).toEqual(['Get-Item x | & "C:\\y.exe"'])
  })

  it('does not split on a redirection that has an &', () => {
    expect(commandSteps('tool 2>&1; next', 'pwsh')).toEqual(['tool 2>&1', 'next'])
  })

  it('does not split inside a quoted path or on a backtick-escaped line break', () => {
    expect(commandSteps('ls "C:\\dir\\"; rm -r x', 'pwsh')).toEqual(['ls "C:\\dir\\"', 'rm -r x'])
    expect(commandSteps('Get-ChildItem `\n  -Recurse', 'pwsh')).toEqual(['Get-ChildItem `\n  -Recurse'])
    expect(commandSteps('echo “a; b”; ls', 'pwsh')).toEqual(['echo “a; b”', 'ls'])
  })

  it('reads the same command as one step in a POSIX shell, where the quote stays open', () => {
    expect(commandSteps('ls "C:\\dir\\"; rm -r x')).toEqual(['ls "C:\\dir\\"; rm -r x'])
  })

  it('keeps pipe stages in one step, and takes the first for the simple command', () => {
    expect(commandSteps('Get-Content x | Select-String y', 'pwsh')).toEqual(['Get-Content x | Select-String y'])
    expect(simpleCommandOf('Get-Content x | Select-String y', 'pwsh')).toBe('Get-Content x')
    expect(isGlueStep('echo a | Get-Content', 'pwsh')).toBe(false)
  })
})

describe('here-strings in PowerShell', () => {
  it('removes the body, so its lines are not read as commands', () => {
    const command = "$text = @'\nrm -r y; ls\n'@\nGet-Date"

    expect(commandSteps(command, 'pwsh')).toEqual(["$text = @''", 'Get-Date'])
    expect(stripHeredocBodies(command, 'pwsh')).toBe("$text = @''\nGet-Date")
  })

  it('keeps the commands inside $(…) of an expandable one, as an unquoted heredoc does', () => {
    const command = '$text = @"\nbuilt $(git rev-parse HEAD)\n"@'

    expect(stripHeredocBodies(command, 'pwsh')).toBe("$text = @''\ngit rev-parse HEAD")
  })

  it('opens one only at the end of a line, outside quotes and comments', () => {
    expect(commandSteps('echo "a @\' b"\nls', 'pwsh')).toEqual(['echo "a @\' b"', 'ls'])
    expect(commandSteps("ls # see @'\nGet-Date", 'pwsh')).toEqual(['ls', 'Get-Date'])
  })

  it('keeps what follows the closer, as the rest of the statement the opener began', () => {
    expect(commandSteps("$m = @'\nhello\n'@; git push --force", 'pwsh')).toEqual(["$m = @''", 'git push --force'])
    expect(commandSteps("@'\nprint(1)\n'@ | python -", 'pwsh')).toEqual(["@'' | python -"])
  })

  it('reads one with Windows line endings', () => {
    expect(commandSteps("$a = @'\r\nrm -r x\r\n'@\r\nGet-Date", 'pwsh')).toEqual(["$a = @''", 'Get-Date'])
  })

  it('keeps the closer when asked, so the stored command shows where it ended', () => {
    const command = "$a = @'\nbody\n'@"

    expect(boundedCommand(command, 'pwsh')).toBe("$a = @'\n'@")
  })
})

describe('block comments in PowerShell', () => {
  it('are not commands, whatever they hold', () => {
    expect(commandSteps('<# rm -rf x; ls #> npm test', 'pwsh')).toEqual(['npm test'])
    expect(commandSteps('npm test <# note #>; git status', 'pwsh')).toEqual(['npm test', 'git status'])
  })

  it('hide a quote or a here-string opener inside them, across lines', () => {
    expect(commandSteps("<#\n  it's @'\n#>\nnpm test", 'pwsh')).toEqual(['npm test'])
  })

  it('run to the end of the text when they are never closed', () => {
    expect(commandSteps('npm test; <# the rest', 'pwsh')).toEqual(['npm test'])
  })

  it('are two characters of text in a POSIX shell', () => {
    expect(commandSteps('echo <# a; ls')).toEqual(['echo <# a', 'ls'])
  })
})

describe('boundedCommand in PowerShell', () => {
  it('cuts a long command before the statement that crosses the limit', () => {
    const statement = 'Write-Host '.padEnd(500, 'x')
    const command = Array.from({ length: 6 }, () => statement).join('; ')

    const bounded = boundedCommand(command, 'pwsh')

    expect(bounded.length).toBeLessThanOrEqual(MAX_STORED_COMMAND_LENGTH)
    expect(bounded.endsWith(statement)).toBe(true)
    expect(bounded.split('; ')).toHaveLength(3)
  })
})

describe('dialectOfMetadata', () => {
  it('is pwsh for a row that says so', () => {
    expect(dialectOfMetadata('{"dialect":"pwsh","tool":"x"}')).toBe('pwsh')
  })

  it.each([
    null,
    undefined,
    '',
    '{}',
    'not json',
    '[]',
    'null',
    '5',
    '["pwsh"]',
    '"pwsh"',
    '{"dialect":"posix"}',
    '{"dialect":"cmd"}',
    '{"shell":"pwsh"}',
  ])('is posix for %s: a row stored before dialects, or one that names another key', (metadata) => {
    expect(dialectOfMetadata(metadata)).toBe('posix')
  })
})

describe('dialectMetadata', () => {
  it('names a PowerShell dialect and nothing for posix, so no existing row changes', () => {
    expect(dialectMetadata('pwsh')).toEqual({ dialect: 'pwsh' })
    expect(dialectMetadata('posix')).toEqual({})
  })
})

describe('withoutDialect', () => {
  it('drops the dialect and keeps the rest', () => {
    expect(withoutDialect({ dialect: 'pwsh', tool: 'git' })).toEqual({ tool: 'git' })
    expect(withoutDialect({ tool: 'git' })).toEqual({ tool: 'git' })
  })
})
