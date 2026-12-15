import { describe, it, expect } from 'vitest'
import {
  shouldIngestBeforeCommand,
  shouldRunStartupChecks,
  shouldRunDataJobs,
  shouldShowSkillNotice,
  HIDDEN_COMMANDS,
} from '../../src/cli/completions'

describe('shouldRunStartupChecks', () => {
  it('returns false for _capture', () => {
    expect(shouldRunStartupChecks('_capture')).toBe(false)
  })

  it('returns false for _hook', () => {
    expect(shouldRunStartupChecks('_hook')).toBe(false)
  })

  it('returns true for a visible command', () => {
    expect(shouldRunStartupChecks('status')).toBe(true)
  })

  it('returns true when no command was given (bare "workscribe")', () => {
    expect(shouldRunStartupChecks(undefined)).toBe(true)
  })

  it('stays in sync with HIDDEN_COMMANDS — every hidden command returns false', () => {
    for (const command of HIDDEN_COMMANDS) {
      expect(shouldRunStartupChecks(command)).toBe(false)
    }
  })
})

describe('shouldRunDataJobs', () => {
  it.each(['status', 'summary', 'week', 'export', 'events', 'history', 'upgrade'])(
    'runs data jobs before %s',
    (command) => {
      expect(shouldRunDataJobs([command])).toBe(true)
    }
  )

  it.each([
    '_capture',
    '_hook',
    'context',
    'sessions',
    'init',
    'uninstall',
    'clear',
    'config',
    'pause',
    'skill',
    'completions',
    'help',
  ])('never runs data jobs before %s', (command) => {
    expect(shouldRunDataJobs([command])).toBe(false)
  })

  it('never runs data jobs for a bare "workscribe"', () => {
    expect(shouldRunDataJobs([])).toBe(false)
  })

  it.each(['--version', '-V', '--help', '-h'])('never runs data jobs for %s, alone or after a data command', (flag) => {
    expect(shouldRunDataJobs([flag])).toBe(false)
    expect(shouldRunDataJobs(['summary', flag])).toBe(false)
  })

  it('runs data jobs for a data command with its own options', () => {
    expect(shouldRunDataJobs(['summary', '--date', '2026-10-28'])).toBe(true)
  })
})

describe('shouldShowSkillNotice', () => {
  it.each(['summary', 'week', 'export', 'events', 'history', 'upgrade'])('shows it before %s', (command) => {
    expect(shouldShowSkillNotice([command])).toBe(true)
  })

  const neverShown = [
    ['status'],
    ['context'],
    ['sessions', '--json'],
    ['_capture'],
    ['summary', '--help'],
    ['--version'],
    [],
  ]
  it.each(neverShown)('never shows it for %j', (...args) => {
    expect(shouldShowSkillNotice(args)).toBe(false)
  })
})

describe('shouldIngestBeforeCommand', () => {
  it.each(['status', 'summary', 'week', 'export', 'events', 'history', 'upgrade', 'context', 'sessions'])(
    'imports the spool before %s',
    (command) => {
      expect(shouldIngestBeforeCommand([command, '--json'])).toBe(true)
    }
  )

  it.each(['_capture', '_hook', '_ingest', 'init', 'uninstall', 'clear', 'config', 'pause', 'help'])(
    'never imports the spool before %s',
    (command) => {
      expect(shouldIngestBeforeCommand([command])).toBe(false)
    }
  )

  it.each(['--version', '--help', '-h', '-V'])('does not wait for the spool to answer %s', (flag) => {
    expect(shouldIngestBeforeCommand(['context', flag])).toBe(false)
  })

  it('runs no data jobs for context and sessions, which only import', () => {
    expect(shouldRunDataJobs(['context'])).toBe(false)
    expect(shouldRunDataJobs(['sessions'])).toBe(false)
  })

  it('leaves the spool import out of the startup checks', () => {
    expect(shouldRunStartupChecks('_ingest')).toBe(false)
  })
})
