import { describe, it, expect } from 'vitest'
import { exportFileName, exportTitle } from '../../src/summary/export-file'

describe('exportFileName', () => {
  it('is the day for the whole day, as it always was', () => {
    expect(exportFileName('2026-11-30')).toBe('workscribe-2026-11-30.md')
  })

  it("names the scope after the day, safe for a file name: a project's slash and a folder's spaces become dashes", () => {
    expect(exportFileName('2026-11-30', 'workscribe/cli')).toBe('workscribe-2026-11-30-workscribe-cli.md')
    expect(exportFileName('2026-11-30', 'My App')).toBe('workscribe-2026-11-30-my-app.md')
  })

  it('keeps letters and digits of any alphabet and drops what a file name could not hold', () => {
    expect(exportFileName('2026-11-30', 'café 2')).toBe('workscribe-2026-11-30-café-2.md')
    expect(exportFileName('2026-11-30', '../etc: "x"')).toBe('workscribe-2026-11-30-etc-x.md')
  })

  it('still names a scope whose label has nothing a file name can keep', () => {
    expect(exportFileName('2026-11-30', '///')).toBe('workscribe-2026-11-30-scope.md')
  })

  it('keeps a very long label to a name a file system accepts', () => {
    const name = exportFileName('2026-11-30', 'a'.repeat(300))

    expect(name).toBe(`workscribe-2026-11-30-${'a'.repeat(60)}.md`)
  })

  it('does not end the slug on the dash a cut would leave', () => {
    expect(exportFileName('2026-11-30', `${'a'.repeat(59)}/b`)).toBe(`workscribe-2026-11-30-${'a'.repeat(59)}.md`)
  })

  it('gives the next name to try when two scopes share a slug', () => {
    expect(exportFileName('2026-11-30', 'acme/api', 2)).toBe('workscribe-2026-11-30-acme-api-2.md')
    expect(exportFileName('2026-11-30', undefined, 3)).toBe('workscribe-2026-11-30-3.md')
  })
})

describe('exportTitle', () => {
  it('is the day for the whole day', () => {
    expect(exportTitle('2026-11-30')).toBe('# Work Summary — 2026-11-30')
  })

  it('names the scope as it is called, not as a file name', () => {
    expect(exportTitle('2026-11-30', 'workscribe/cli')).toBe('# Work Summary — 2026-11-30 (workscribe/cli)')
  })
})
