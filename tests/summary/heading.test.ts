import { describe, it, expect } from 'vitest'
import { formatProjectHeading, formatSessionHeading, formatSessionLabel } from '../../src/summary/heading'

const SESSION = { project: 'api', branch: 'main', durationMinutes: 90 }

describe('formatSessionHeading', () => {
  it("tells no duration: the day's time worked is the one time told", () => {
    expect(formatSessionHeading({ ...SESSION, activeMinutes: 25 })).not.toMatch(/\d+(h|m)\b/)
  })

  it('names no branch outside a repo, and an unknown location as such', () => {
    expect(formatSessionHeading({ project: null, branch: null, branches: [], durationMinutes: 5 })).toBe('## unknown')
  })

  it('names the project only: the branches follow as their own lines', () => {
    expect(formatSessionHeading({ ...SESSION, branches: ['feat/auth', 'main'] })).toBe('## api')
    expect(formatSessionHeading({ ...SESSION, branches: ['main'] })).toBe('## api')
  })

  describe('the languages and kind of work of the project (WOR-173)', () => {
    it('follows the project in parentheses', () => {
      const heading = formatSessionHeading({ ...SESSION, languages: ['TypeScript'], kindOfWork: 'CLI' })

      expect(heading).toBe('## api (TypeScript, CLI)')
    })

    it('tells a kind alone and languages alone', () => {
      expect(formatSessionHeading({ ...SESSION, kindOfWork: 'DevOps' })).toBe('## api (DevOps)')
      expect(formatSessionHeading({ ...SESSION, languages: ['Go'] })).toBe('## api (Go)')
    })

    it('is the project alone, as it always was, when nothing is known', () => {
      expect(formatSessionHeading(SESSION)).toBe('## api')
      expect(formatSessionHeading({ ...SESSION, languages: [], events: [] })).toBe('## api')
    })

    it('tells the languages of the files the session changed before the stack', () => {
      const events = [{ changedPath: 'tools/a.py' }, { changedPath: 'tools/b.py' }] as never

      expect(formatSessionHeading({ ...SESSION, languages: ['TypeScript'], kindOfWork: 'CLI', events })).toBe(
        '## api (Python, CLI)'
      )
    })

    it('names the project, not the label, outside a repo', () => {
      const heading = formatSessionHeading({ project: null, branch: null, durationMinutes: 5, kindOfWork: 'CLI' })

      expect(heading).toBe('## unknown (CLI)')
    })
  })

  it('falls back to the branch when the branches are not known', () => {
    expect(formatSessionLabel(SESSION)).toBe('api (main) — 1h 30m')
  })

  it('names no branch outside a repo, and an unknown location as such', () => {
    expect(formatSessionLabel({ project: null, branch: null, branches: [], durationMinutes: 5 })).toBe('unknown — 5m')
  })

  it("shows a thread's own active time rather than its span, which can include other projects' work", () => {
    expect(formatSessionLabel({ ...SESSION, activeMinutes: 25 })).toBe('api (main) — 25m')
  })
})

describe('formatProjectHeading', () => {
  it('puts the label in parentheses after the project', () => {
    expect(formatProjectHeading('api', 'TypeScript, CLI')).toBe('## api (TypeScript, CLI)')
  })

  it.each([[null], [undefined], ['']])('is the project alone with the label %j', (label) => {
    expect(formatProjectHeading('api', label)).toBe('## api')
  })
})
