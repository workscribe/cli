import { describe, it, expect } from 'vitest'
import { shouldFilter, isDuplicate } from '../../src/capture/filter'

const DEFAULT_IGNORE = ['cd', 'ls', 'll', 'la', 'ls -la', 'ls -l', 'ls -a', 'pwd', 'clear', 'exit', 'history', 'man']

describe('shouldFilter', () => {
  describe('noise commands', () => {
    it('filters cd', () => {
      expect(shouldFilter('cd', DEFAULT_IGNORE)).toBe(true)
    })

    it('filters ls', () => {
      expect(shouldFilter('ls', DEFAULT_IGNORE)).toBe(true)
    })

    it('filters ls -la (exact ignore entry)', () => {
      expect(shouldFilter('ls -la', DEFAULT_IGNORE)).toBe(true)
    })

    it('filters pwd', () => {
      expect(shouldFilter('pwd', DEFAULT_IGNORE)).toBe(true)
    })

    it('filters clear', () => {
      expect(shouldFilter('clear', DEFAULT_IGNORE)).toBe(true)
    })

    it('filters exit', () => {
      expect(shouldFilter('exit', DEFAULT_IGNORE)).toBe(true)
    })

    it('filters history', () => {
      expect(shouldFilter('history', DEFAULT_IGNORE)).toBe(true)
    })
  })

  describe('whitespace normalisation', () => {
    it('filters ls with leading whitespace', () => {
      expect(shouldFilter('  ls  ', DEFAULT_IGNORE)).toBe(true)
    })

    it('filters ls -la with extra spaces', () => {
      expect(shouldFilter('ls  -la', DEFAULT_IGNORE)).toBe(true)
    })
  })

  describe('empty input', () => {
    it('filters empty string', () => {
      expect(shouldFilter('', DEFAULT_IGNORE)).toBe(true)
    })

    it('filters whitespace-only string', () => {
      expect(shouldFilter('   ', DEFAULT_IGNORE)).toBe(true)
    })
  })

  describe('commands that should pass through', () => {
    it('passes npm install', () => {
      expect(shouldFilter('npm install axios', DEFAULT_IGNORE)).toBe(false)
    })

    it('passes git commit', () => {
      expect(shouldFilter('git commit -m "fix"', DEFAULT_IGNORE)).toBe(false)
    })

    it('passes docker build', () => {
      expect(shouldFilter('docker build .', DEFAULT_IGNORE)).toBe(false)
    })

    it('passes ls with a path argument (not in ignore list)', () => {
      // 'ls /some/path' — base cmd 'ls' IS in the ignore list, so this IS filtered
      expect(shouldFilter('ls /some/path', DEFAULT_IGNORE)).toBe(true)
    })

    it('passes cd with a path argument', () => {
      // 'cd /home' — base cmd 'cd' IS in the ignore list, so filtered
      expect(shouldFilter('cd /home', DEFAULT_IGNORE)).toBe(true)
    })
  })

  describe('built-in ignore (workscribe)', () => {
    it('filters workscribe regardless of ignore list', () => {
      expect(shouldFilter('workscribe', [])).toBe(true)
    })

    it('filters workscribe with subcommands', () => {
      expect(shouldFilter('workscribe events', [])).toBe(true)
      expect(shouldFilter('workscribe summary --week', [])).toBe(true)
      expect(shouldFilter('workscribe _capture --cmd "git status"', [])).toBe(true)
    })

    it('filters workscribe even when not in user ignore list', () => {
      expect(shouldFilter('workscribe init', DEFAULT_IGNORE)).toBe(true)
    })

    it('keeps a workscribe command that also runs real work through substitution', () => {
      expect(shouldFilter('workscribe note "$(npm test)"', [])).toBe(false)
      expect(shouldFilter('workscribe sessions summary set --key k < <(npm test)', [])).toBe(false)
    })
  })

  describe('custom ignore list', () => {
    it('filters commands in a custom list', () => {
      expect(shouldFilter('htop', ['htop', 'top'])).toBe(true)
    })

    it('passes commands not in the custom list', () => {
      expect(shouldFilter('npm test', ['htop'])).toBe(false)
    })
  })
})

describe('shouldFilter — compound commands', () => {
  it('keeps a compound command that does real work after an ignored step', () => {
    expect(shouldFilter('cd app && npm test', DEFAULT_IGNORE)).toBe(false)
    expect(shouldFilter('cd app && pnpm nx build shell 2>&1 | tail -20', DEFAULT_IGNORE)).toBe(false)
  })

  it('drops a compound command made only of ignored steps', () => {
    expect(shouldFilter('cd app && ls', DEFAULT_IGNORE)).toBe(true)
    expect(shouldFilter('cd app && ls | grep y', DEFAULT_IGNORE)).toBe(true)
  })

  it('drops ignored steps wrapped in glue', () => {
    expect(shouldFilter('cd app; echo "here"', DEFAULT_IGNORE)).toBe(true)
  })

  it('still matches an exact multi-word entry on a single step', () => {
    expect(shouldFilter('ls -la', ['ls -la'])).toBe(true)
    expect(shouldFilter('ls -la && npm test', ['ls -la'])).toBe(false)
  })

  it('keeps glue that nothing on the ignore list covers, as before', () => {
    expect(shouldFilter('echo hi', DEFAULT_IGNORE)).toBe(false)
  })

  it('treats a comment as nothing', () => {
    expect(shouldFilter('cd app # go home', DEFAULT_IGNORE)).toBe(true)
    expect(shouldFilter('npm test # quick check', DEFAULT_IGNORE)).toBe(false)
  })
})

describe('isDuplicate', () => {
  const base = {
    command: 'npm test',
    cwd: '/projects/myapp',
    captured_at: new Date().toISOString(),
  }

  it('returns false when there is no last event', () => {
    expect(isDuplicate('npm test', '/projects/myapp', undefined)).toBe(false)
  })

  it('returns true for same command + same cwd within window', () => {
    const now = Date.now()
    const recentTime = new Date(now - 1000).toISOString() // 1 second ago
    expect(isDuplicate('npm test', '/projects/myapp', { ...base, captured_at: recentTime }, 5000, now)).toBe(true)
  })

  it('returns false when command differs', () => {
    const now = Date.now()
    const recentTime = new Date(now - 1000).toISOString()
    expect(isDuplicate('npm run build', '/projects/myapp', { ...base, captured_at: recentTime }, 5000, now)).toBe(false)
  })

  it('returns false when cwd differs', () => {
    const now = Date.now()
    const recentTime = new Date(now - 1000).toISOString()
    expect(isDuplicate('npm test', '/projects/other', { ...base, captured_at: recentTime }, 5000, now)).toBe(false)
  })

  it('returns false when outside the dedup window', () => {
    const now = Date.now()
    const oldTime = new Date(now - 10000).toISOString() // 10 seconds ago
    expect(isDuplicate('npm test', '/projects/myapp', { ...base, captured_at: oldTime }, 5000, now)).toBe(false)
  })

  it('returns true at exactly 1ms before window closes', () => {
    const now = Date.now()
    const edgeTime = new Date(now - 4999).toISOString()
    expect(isDuplicate('npm test', '/projects/myapp', { ...base, captured_at: edgeTime }, 5000, now)).toBe(true)
  })

  it('returns false at exactly the window boundary', () => {
    const now = Date.now()
    const edgeTime = new Date(now - 5000).toISOString()
    expect(isDuplicate('npm test', '/projects/myapp', { ...base, captured_at: edgeTime }, 5000, now)).toBe(false)
  })

  it('normalizes whitespace before comparing', () => {
    const now = Date.now()
    const recentTime = new Date(now - 1000).toISOString()
    // last event has 'npm test', new command has extra spaces
    expect(isDuplicate('npm  test', '/projects/myapp', { ...base, captured_at: recentTime }, 5000, now)).toBe(true)
  })

  it('matches a multi-line command with its stored row, whatever its whitespace', () => {
    const now = Date.now()
    const stored = { ...base, command: 'git commit -F - <<EOF\nEOF', captured_at: new Date(now - 1000).toISOString() }

    expect(isDuplicate('git commit -F - <<EOF\nEOF', '/projects/myapp', stored, 5000, now)).toBe(true)
  })

  it('matches a redacted command with its stored, redacted row', () => {
    const now = Date.now()
    const stored = { ...base, command: 'deploy --token=[REDACTED]', captured_at: new Date(now - 1000).toISOString() }

    expect(isDuplicate('deploy --token=[REDACTED]', '/projects/myapp', stored, 5000, now)).toBe(true)
  })
})

describe('shouldFilter and the dialect', () => {
  it('reads a PowerShell command in its own syntax: `Set-Location` is glue there, `ls` still ignored', () => {
    expect(shouldFilter('Set-Location x; ls', ['ls'], 'pwsh')).toBe(true)
    expect(shouldFilter('Set-Location x; npm test', ['ls'], 'pwsh')).toBe(false)
  })

  it('drops a PowerShell call of workscribe, written with the call operator', () => {
    expect(shouldFilter('& workscribe status', [], 'pwsh')).toBe(true)
  })

  it('keeps a PowerShell call of other work after the operator', () => {
    expect(shouldFilter('& npm test', [], 'pwsh')).toBe(false)
    expect(shouldFilter('& workscribe status; & npm test', [], 'pwsh')).toBe(false)
  })

  it('drops workscribe after a PowerShell glue word, which POSIX rules do not take for glue', () => {
    expect(shouldFilter('Set-Location x; workscribe status', [], 'pwsh')).toBe(true)
    expect(shouldFilter('Set-Location x; workscribe status', [])).toBe(false)
  })
})

describe('isDuplicate for a command imported later', () => {
  const base = { command: 'git status', cwd: '/repo', captured_at: '2026-12-05T09:00:10.000Z' }
  const at = (isoTime: string) => Date.parse(isoTime)

  it('imports a record older than the last stored row, instead of dropping it', () => {
    expect(isDuplicate('git status', '/repo', base, 5000, at('2026-12-05T09:00:00.000Z'))).toBe(false)
  })

  it('keeps the same command from two sessions that are more than 5 seconds apart, either way round', () => {
    expect(isDuplicate('git status', '/repo', base, 5000, at('2026-12-05T09:00:20.000Z'))).toBe(false)
    expect(isDuplicate('git status', '/repo', base, 5000, at('2026-12-05T08:59:50.000Z'))).toBe(false)
  })

  it('still drops a real duplicate within 5 seconds, whichever is older', () => {
    expect(isDuplicate('git status', '/repo', base, 5000, at('2026-12-05T09:00:13.000Z'))).toBe(true)
    expect(isDuplicate('git status', '/repo', base, 5000, at('2026-12-05T09:00:07.000Z'))).toBe(true)
  })
})
