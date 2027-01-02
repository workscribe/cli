import { describe, it, expect } from 'vitest'
import { boundedCommand } from '../../src/capture/command-steps'
import { shouldFilter } from '../../src/capture/filter'
import { redact } from '../../src/capture/redact'
import { normalizeCommand } from '../../src/normalize/patterns'

// The bash hook sends the whole line, as bash's history holds it, not its last simple command (WOR-260)
describe('whole lines from the bash hook', () => {
  it.each([
    ['npm test | tail -5', 'testing'],
    ['cd web && npm run build', 'building'],
    ['npm test && git push origin main', 'testing'],
    ['for name in a b; do npx eslint $name; done', 'linting'],
  ])('files %s as %s', (line, category) => {
    expect(normalizeCommand(line).category).toBe(category)
  })

  it('keeps a line that only starts with an ignored command', () => {
    expect(shouldFilter('cd web && npm test', ['cd', 'ls'])).toBe(false)
  })

  it('redacts a credential in any step of a line', () => {
    const line = 'cd web && export API_TOKEN=abcdef1234567890 && npm test'

    expect(redact(line, [])).not.toContain('abcdef1234567890')
  })

  it('stores no heredoc body from a multi-line history entry', () => {
    const line = 'cat > .env <<EOF\nPASSWORD=hunter2secret\nEOF'

    expect(boundedCommand(redact(line, []))).not.toContain('hunter2secret')
  })
})
