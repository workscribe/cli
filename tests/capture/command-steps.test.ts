import { describe, it, expect } from 'vitest'
import { gitMovesOf } from '../../src/normalize/git-move'
import {
  MAX_STORED_COMMAND_LENGTH,
  boundedCommand,
  commandSteps,
  heredocBodies,
  isGlueStep,
  simpleCommandOf,
  splitSteps,
  stripHeredocBodies,
  withoutExecutableSuffix,
} from '../../src/capture/command-steps'

const SKILL_SAVE = [
  "workscribe sessions summary set --key 'api|2026-10-25T09:00:00.000Z' <<'EOF'",
  '## api (main) — 1h',
  "- Fixed the token refresh race; didn't touch the && fallback",
  'EOF',
].join('\n')

describe('stripHeredocBodies', () => {
  it('keeps the opening line and drops the body up to the terminator', () => {
    expect(stripHeredocBodies(SKILL_SAVE)).toBe(
      "workscribe sessions summary set --key 'api|2026-10-25T09:00:00.000Z' <<'EOF'"
    )
  })

  it('keeps lines after the terminator', () => {
    expect(stripHeredocBodies(`${SKILL_SAVE}\nnpm test`).split('\n')).toHaveLength(2)
  })

  it('does not treat a <<< here-string as a heredoc', () => {
    expect(stripHeredocBodies('cat <<<EOF\nnpm test')).toBe('cat <<<EOF\nnpm test')
  })

  it('keeps the commands an unquoted heredoc runs, without the text around them', () => {
    expect(stripHeredocBodies('cat <<EOF\nplain text\nran $(npm test) and `date`\nEOF\nls')).toBe(
      'cat <<EOF\nnpm test\ndate\nls'
    )
  })

  it('does not let an apostrophe next to a substitution in a heredoc swallow later steps', () => {
    expect(commandSteps("git commit -F - <<EOF\nBuilt at $(date), don't merge\nEOF\nnpm test")).toEqual([
      'git commit -F - <<EOF',
      'date',
      'npm test',
    ])
  })

  it('drops the same lines from a quoted heredoc, which the shell leaves alone', () => {
    expect(stripHeredocBodies("cat <<'EOF'\n$(npm test)\nEOF")).toBe("cat <<'EOF'")
  })

  it('ignores a heredoc opener inside a comment', () => {
    expect(stripHeredocBodies('# see <<EOF for details\nnpm test')).toBe('# see <<EOF for details\nnpm test')
  })
})

describe('splitSteps', () => {
  it('splits on &&, ||, ; and newlines but not inside quotes', () => {
    expect(splitSteps('cd api && npm test || echo "a && b"; ls\npwd')).toEqual([
      'cd api',
      'npm test',
      'echo "a && b"',
      'ls',
      'pwd',
    ])
  })

  it('splits on a background & but not on redirections', () => {
    expect(splitSteps('npm run dev & npm test 2>&1 &> log.txt >&2')).toEqual([
      'npm run dev',
      'npm test 2>&1 &> log.txt >&2',
    ])
  })
})

// Shapes from real Claude Code sessions (paths shortened)
describe('commandSteps', () => {
  it.each([
    [
      'a cd prefix and a pipe',
      'cd app && pnpm nx test shell 2>&1 | tail -40; npx tsc --noEmit',
      ['cd app', 'pnpm nx test shell 2>&1 | tail -40', 'npx tsc --noEmit'],
    ],
    [
      'a plain assignment before the work',
      'd=node_modules/x; cat $d/package.json | grep v',
      ['cat $d/package.json | grep v'],
    ],
    [
      'a subshell group',
      '(cd streambox && pnpm exec tsc -p a.json --noEmit; echo "tsc=$?")',
      ['cd streambox', 'pnpm exec tsc -p a.json --noEmit', 'echo "tsc=$?"'],
    ],
    ['a for loop', 'for f in a b; do sed -n 1p $f; done', ['sed -n 1p $f']],
    ['an if', 'if npm test; then echo ok; else echo bad; fi', ['npm test', 'echo ok', 'echo bad']],
    ['a brace group', '{ npm test; npm run build; }', ['npm test', 'npm run build']],
    ['a comment', 'npm test # fast\n# a whole-line comment\nnpm run build', ['npm test', 'npm run build']],
  ])('splits %s into the commands it runs', (_name, command, expected) => {
    expect(commandSteps(command)).toEqual(expected)
  })

  it('keeps an assignment that runs a command', () => {
    expect(commandSteps('f=$(find . -name x.ts); sed -n 1p $f')).toEqual(['f=$(find . -name x.ts)', 'sed -n 1p $f'])
  })

  it.each([
    ['$# (argument count)', 'echo $#'],
    ['${#x} (string length)', 'echo ${#x}'],
    ['a # inside a word', 'curl http://host/a#b'],
    ['a quoted #', 'echo "# not a comment"'],
  ])('does not treat %s as a comment', (_name, command) => {
    expect(commandSteps(command)).toEqual([command])
  })
})

describe('simpleCommandOf', () => {
  it.each([
    ['leading assignments', 'NODE_ENV=test DEBUG=1 npm test', 'npm test'],
    ['everything after the first pipe', 'pnpm nx build shell 2>&1 | grep -E "built in"', 'pnpm nx build shell'],
    ['redirections', 'npx tsc --noEmit 2>/dev/null > out.txt', 'npx tsc --noEmit'],
    [
      'a pnpm exec runner',
      'pnpm exec tsc -p movies/tsconfig.app.json --noEmit',
      'npx tsc -p movies/tsconfig.app.json --noEmit',
    ],
    ['a pnpm dlx runner', 'pnpm dlx vitest run', 'npx vitest run'],
    ['the command an assignment captures', 'f=$(find . -name "*.conf")', 'find . -name "*.conf"'],
  ])('removes %s', (_name, step, expected) => {
    expect(simpleCommandOf(step)).toBe(expected)
  })
})

describe('isGlueStep', () => {
  it.each(['cd app', 'true', ':', 'echo "exit=$?"', 'printf done'])('treats %s as glue', (step) => {
    expect(isGlueStep(step)).toBe(true)
  })

  it.each(['npm test', 'echo $(npm test)', 'echo x | npm test'])('treats %s as work', (step) => {
    expect(isGlueStep(step)).toBe(false)
  })
})

describe('commandSteps — review fixes', () => {
  it('keeps tracking quotes correctly after a comment with an apostrophe', () => {
    expect(commandSteps("# Let's check\nls\n# then run tests; npm test")).toEqual(['ls'])
  })

  it('keeps a loop header that runs a command', () => {
    expect(commandSteps('for f in $(npm test); do echo $f; done')).toEqual(['for f in $(npm test)', 'echo $f'])
  })

  it('does not let a comment mentioning a heredoc swallow the rest', () => {
    expect(commandSteps('# see <<EOF\nnpm test')).toEqual(['npm test'])
  })
})

describe('simpleCommandOf — quoted redirection characters', () => {
  it('keeps > and < inside quotes and removes real redirections', () => {
    expect(simpleCommandOf('git commit -m "feat: a > b and <Foo>" 2>&1')).toBe('git commit -m "feat: a > b and <Foo>"')
  })
})

describe('withoutExecutableSuffix', () => {
  it('drops .exe from a bare command name in PowerShell, in any case', () => {
    expect(withoutExecutableSuffix('git.exe status', 'pwsh')).toBe('git status')
    expect(withoutExecutableSuffix('node.exe x.js', 'pwsh')).toBe('node x.js')
    expect(withoutExecutableSuffix('Python.EXE -c "print(1)"', 'pwsh')).toBe('Python -c "print(1)"')
    expect(withoutExecutableSuffix('tool.exe', 'pwsh')).toBe('tool')
  })

  it('leaves a path to one, a later word and other extensions alone', () => {
    expect(withoutExecutableSuffix('./tool.exe run', 'pwsh')).toBe('./tool.exe run')
    expect(withoutExecutableSuffix('C:\\x\\git.exe status', 'pwsh')).toBe('C:\\x\\git.exe status')
    expect(withoutExecutableSuffix('echo git.exe', 'pwsh')).toBe('echo git.exe')
    expect(withoutExecutableSuffix('run.exe2 x', 'pwsh')).toBe('run.exe2 x')
    expect(withoutExecutableSuffix('git.cmd status', 'pwsh')).toBe('git.cmd status')
  })

  it('changes nothing in a POSIX shell, where no command is reclassified by it', () => {
    expect(withoutExecutableSuffix('git.exe status')).toBe('git.exe status')
    expect(withoutExecutableSuffix('rm.exe x', 'posix')).toBe('rm.exe x')
  })

  it('is part of the simple command a PowerShell rule is matched on', () => {
    expect(simpleCommandOf('git.exe status 2>&1 | tail', 'pwsh')).toBe('git status')
    expect(simpleCommandOf('git.exe status 2>&1 | tail')).toBe('git.exe status')
  })
})

describe('isGlueStep in PowerShell', () => {
  it('counts Set-Location and printing as glue, whatever their case', () => {
    expect(isGlueStep('Set-Location C:\\src', 'pwsh')).toBe(true)
    expect(isGlueStep('SL ..', 'pwsh')).toBe(true)
    expect(isGlueStep('Write-Host "done"', 'pwsh')).toBe(true)
    expect(isGlueStep('CD x', 'pwsh')).toBe(true)
  })

  it('does not change what is glue in a POSIX shell', () => {
    expect(isGlueStep('Set-Location x')).toBe(false)
    expect(isGlueStep('Write-Host x')).toBe(false)
    expect(isGlueStep('CD x')).toBe(false)
    expect(isGlueStep('cd x')).toBe(true)
  })

  it('is not glue when it runs something inside it', () => {
    expect(isGlueStep('Write-Host $(Remove-Item x)', 'pwsh')).toBe(false)
  })

  it.each([
    'Write-Host (Remove-Item y)',
    'echo (rm y)',
    'Set-Location (rm y)',
    'sl (rm y)',
    'cd (rm y)',
    'Write-Output @(rm y)',
    'Write-Host { rm y }',
  ])('is not glue when a group or block after the word runs something: %s', (step) => {
    expect(isGlueStep(step, 'pwsh')).toBe(false)
  })

  it('is still glue when the parentheses are quoted text', () => {
    expect(isGlueStep('Write-Host "done (ok)"', 'pwsh')).toBe(true)
    expect(isGlueStep("Write-Output 'a { b'", 'pwsh')).toBe(true)
  })
})

describe('heredocBodies', () => {
  it('returns each heredoc in order, with its terminator, body and the line that opened it', () => {
    expect(heredocBodies("cat <<'A' > x\none\nA\ngit commit -F - <<B\ntwo\nthree\nB")).toEqual([
      { terminator: 'A', body: 'one', openerLine: "cat <<'A' > x" },
      { terminator: 'B', body: 'two\nthree', openerLine: 'git commit -F - <<B' },
    ])
  })

  it('ignores openers inside quotes, escaped, in a comment, or a <<< here-string', () => {
    expect(heredocBodies('echo "a<<b"\necho \\<<C\n# see <<D\ncat <<<"text"')).toEqual([])
  })

  it('leaves out a heredoc that never ends', () => {
    expect(heredocBodies('cat <<EOF\nno terminator')).toEqual([])
  })
})

describe('boundedCommand', () => {
  const COMMIT_THEN_SWITCH = [
    'git commit -F - <<EOF',
    'feat: add the thing',
    '',
    'A long body of text.',
    'EOF',
    'git switch -c feat/y',
  ].join('\n')

  it('drops a heredoc body and keeps the opener and the terminator', () => {
    expect(boundedCommand(SKILL_SAVE)).toBe(
      ["workscribe sessions summary set --key 'api|2026-10-25T09:00:00.000Z' <<'EOF'", 'EOF'].join('\n')
    )
  })

  it('keeps the branch move that follows a heredoc', () => {
    const stored = boundedCommand(COMMIT_THEN_SWITCH)

    expect(stored).toBe('git commit -F - <<EOF\nEOF\ngit switch -c feat/y')
    expect(gitMovesOf(stored)).toEqual(gitMovesOf(COMMIT_THEN_SWITCH))
  })

  it('keeps the commands an unquoted heredoc runs', () => {
    expect(boundedCommand('cat <<EOF\nplain text\nran $(npm test)\nEOF')).toBe('cat <<EOF\nnpm test\nEOF')
  })

  it('strips each of two heredocs, even when they share a terminator', () => {
    expect(boundedCommand('cat <<EOF > a\none\nEOF\ncat <<EOF > b\ntwo\nEOF')).toBe(
      'cat <<EOF > a\nEOF\ncat <<EOF > b\nEOF'
    )
  })

  it('strips a <<- heredoc whose terminator is indented', () => {
    expect(boundedCommand('cat <<-EOF\n\tbody\n\tEOF\nnpm test')).toBe('cat <<-EOF\n\tEOF\nnpm test')
  })

  it.each([
    ['a here-string', 'cat <<<EOF\nnpm test'],
    ['a <<  inside quotes', 'echo "a<<EOF"\nnpm test'],
    ['a heredoc opener in a comment', '# see <<EOF\nnpm test'],
  ])('leaves %s alone', (_description, command) => {
    expect(boundedCommand(command)).toBe(command)
  })

  it('leaves a short command without a heredoc as it was', () => {
    expect(boundedCommand('cd api && npm test')).toBe('cd api && npm test')
  })

  it('cuts a long command before the step that crosses the limit', () => {
    const step = `echo ${'x'.repeat(MAX_STORED_COMMAND_LENGTH / 4)}`
    const command = [step, step, step, step, step].join(' && ')

    const stored = boundedCommand(command)

    expect(stored.length).toBeLessThanOrEqual(MAX_STORED_COMMAND_LENGTH)
    expect(stored).toBe([step, step, step].join(' && '))
  })

  it('never cuts inside quotes', () => {
    const quoted = `echo "${'a && b '.repeat(MAX_STORED_COMMAND_LENGTH / 6)}"`

    expect(boundedCommand(`npm test && ${quoted}`)).toBe('npm test')
  })

  it('cuts a first step that is itself over the limit at the limit', () => {
    expect(boundedCommand(`echo ${'x'.repeat(MAX_STORED_COMMAND_LENGTH * 2)}`)).toHaveLength(MAX_STORED_COMMAND_LENGTH)
  })
})

describe('simpleCommandOf and the PowerShell call operator', () => {
  it('reads `& git status` as `git status` in PowerShell, and leaves a POSIX step as it is', () => {
    expect(simpleCommandOf('& git status', 'pwsh')).toBe('git status')
    expect(simpleCommandOf('&  npm test', 'pwsh')).toBe('npm test')
    expect(simpleCommandOf('& git status')).toBe('& git status')
  })
})
