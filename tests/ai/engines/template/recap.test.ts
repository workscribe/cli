import { describe, it, expect } from 'vitest'
import { describeRecap, latestRecapOf, shortRecap } from '../../../../src/ai/engines/template/recap'

const agentSession = (id: number, lastSeenAt: string, recap: string | null) => ({
  id,
  source: 'claude-code',
  lastSeenAt,
  recap,
})

describe('shortRecap', () => {
  it('keeps the first sentence, without its full stop', () => {
    expect(shortRecap('Added branch-move reading. Tests pass.')).toBe('Added branch-move reading')
  })

  it('does not end the sentence at an abbreviation', () => {
    expect(shortRecap('Fixed the parser, e.g. the quote handling. Tests pass.')).toBe(
      'Fixed the parser, e.g. the quote handling'
    )
  })

  it.each([
    ['## Summary\nAdded reading', 'Summary'],
    ['- Added reading', 'Added reading'],
    ['\n\n1. Added reading', 'Added reading'],
  ])('drops the markdown marker of %j', (recap, expected) => {
    expect(shortRecap(recap)).toBe(expected)
  })

  it('keeps only the first line', () => {
    expect(shortRecap('Fixed the bug\n- changed a.ts')).toBe('Fixed the bug')
  })

  it('cuts a long recap with an ellipsis', () => {
    const short = shortRecap('x'.repeat(300))

    expect(short).toHaveLength(100)
    expect(short.endsWith('…')).toBe(true)
  })
})

describe('latestRecapOf', () => {
  it('takes the recap of the session seen last', () => {
    const sessions = [agentSession(1, '2026-10-20T09:00:00Z', 'old'), agentSession(2, '2026-10-20T10:00:00Z', 'new')]

    expect(latestRecapOf(sessions)).toBe('new')
  })

  it('skips sessions with no recap', () => {
    const sessions = [agentSession(1, '2026-10-20T09:00:00Z', 'kept'), agentSession(2, '2026-10-20T10:00:00Z', null)]

    expect(latestRecapOf(sessions)).toBe('kept')
  })

  it('is null with no recap at all', () => {
    expect(latestRecapOf([agentSession(1, '2026-10-20T09:00:00Z', null)])).toBeNull()
  })
})

describe('describeRecap', () => {
  it('tells nothing for a first sentence too long to cut at a word, rather than a lone ellipsis', () => {
    expect(describeRecap(`https://example.com/${'a'.repeat(300)}`)).toBe('')
  })

  it('tells up to two sentences, without the last full stop', () => {
    expect(describeRecap('Reworked the retention announcement. Summaries now stay. Tests pass.')).toBe(
      'Reworked the retention announcement. Summaries now stay'
    )
  })

  it('tells a single sentence as it is', () => {
    expect(describeRecap('Added branch-move reading.')).toBe('Added branch-move reading')
  })

  it('reads a heading as a sentence, skips a table, and drops a colon that introduced it', () => {
    const recap = [
      '## Expected verdict: REJECT',
      '',
      "You don't need a token to see this. Both repos fail the two rules a buyer would care about most:",
      '',
      '| Rule | workscribe-vscode | workscribe-cli |',
      '|---|---|---|',
      '| **Private repo** | ❌ public | ❌ public |',
    ].join('\n')

    expect(describeRecap(recap)).toBe("Expected verdict: REJECT. You don't need a token to see this")
  })

  it('drops the colon a last sentence ends with', () => {
    expect(describeRecap('Both repos fail the two rules:\n\n| a | b |')).toBe('Both repos fail the two rules')
  })

  it('reads each line of a list as a sentence, bullets and numbers alike', () => {
    expect(describeRecap('- Added the table\n- Fixed the test\n- Updated the docs')).toBe(
      'Added the table. Fixed the test'
    )
    expect(describeRecap('1. Added the table\n2) Fixed the test')).toBe('Added the table. Fixed the test')
  })

  it('removes bold, italics, links and backticks, and keeps their words', () => {
    expect(describeRecap('**Fixed** the `parser` in [the plan](http://example.com/p). _Tests_ pass.')).toBe(
      'Fixed the parser in the plan. Tests pass'
    )
    expect(describeRecap('See ![diagram](x.png) and *this*.')).toBe('See diagram and this')
  })

  it('skips fenced code, rules and quotes markers', () => {
    expect(describeRecap('Done.\n```ts\nconst x = 1\n```\n---\n> Next step')).toBe('Done. Next step')
  })

  it('does not end a sentence at an abbreviation, nor inside a code span', () => {
    expect(describeRecap('Fixed the quote handling, e.g. the parser. Tests pass.')).toBe(
      'Fixed the quote handling, e.g. the parser. Tests pass'
    )
    expect(describeRecap('Ran `git log. Then show` and it passed. Done.')).toBe(
      'Ran git log. Then show and it passed. Done'
    )
  })

  it('tells only the first sentence when the second would pass 240 characters', () => {
    const first = `Reworked ${'the retention announcement '.repeat(5)}so people are told once.`
    const recap = `${first} Then ${'a second sentence that does not fit '.repeat(3)}here.`

    const told = describeRecap(recap)

    expect(told).toBe(first.replace(/\.$/, ''))
    expect(told.length).toBeLessThanOrEqual(240)
  })

  it('cuts one long sentence at a word, with an ellipsis, within 240 characters', () => {
    const told = describeRecap(`Reworked ${'the retention announcement '.repeat(30)}now.`)

    expect(told.length).toBeLessThanOrEqual(240)
    expect(told.endsWith('…')).toBe(true)
    expect(told).not.toMatch(/\s…$/)
    expect(told.startsWith('Reworked the retention announcement')).toBe(true)
  })

  it('says nothing for a recap that is only a table, only markup, or empty', () => {
    expect(describeRecap('| a | b |\n|---|---|\n| 1 | 2 |')).toBe('')
    expect(describeRecap('---\n```\ncode\n```')).toBe('')
    expect(describeRecap('**')).toBe('')
    expect(describeRecap('   \n  ')).toBe('')
    expect(describeRecap('')).toBe('')
  })
})
