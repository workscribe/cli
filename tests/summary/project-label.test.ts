import { describe, it, expect } from 'vitest'
import { describeProject, payloadLabelFields, projectLabelFields } from '../../src/summary/project-label'
import type { ProjectStack } from '../../src/stack/types'

const CLI_STACK: ProjectStack = { languages: ['TypeScript'], frameworks: ['Commander'], tools: ['Vitest'] }
const NEXT_STACK: ProjectStack = {
  languages: ['TypeScript', 'JavaScript', 'Python'],
  frameworks: ['Next.js', 'React'],
  tools: [],
}
const ROOT = '/Users/me/cli'

function edit(changedPath: string) {
  return { changedPath }
}

describe('projectLabelFields', () => {
  it('tells the kind and the languages of the stack', () => {
    expect(projectLabelFields({ stack: CLI_STACK, projectPaths: [ROOT] })).toEqual({
      kindOfWork: 'CLI',
      languages: ['TypeScript'],
      languagesCorrected: false,
    })
  })

  it('keeps at most two of the stack languages', () => {
    expect(projectLabelFields({ stack: NEXT_STACK, projectPaths: [ROOT] }).languages).toEqual([
      'TypeScript',
      'JavaScript',
    ])
  })

  it('tells nothing for a project with no stack and no correction', () => {
    const expected = { kindOfWork: null, languages: [], languagesCorrected: false }

    expect(projectLabelFields({ stack: null, projectPaths: [ROOT] })).toEqual(expected)
    expect(projectLabelFields({ stack: undefined, projectPaths: [] })).toEqual(expected)
  })

  it('lets the correction replace the kind, and the languages', () => {
    const projectStack = { [ROOT]: { kind: 'Backend', languages: 'Go, SQL' } }

    expect(projectLabelFields({ stack: CLI_STACK, projectPaths: [ROOT], projectStack })).toEqual({
      kindOfWork: 'Backend',
      languages: ['Go', 'SQL'],
      languagesCorrected: true,
    })
  })

  it('lets a correction of the kind alone leave the stack languages', () => {
    const projectStack = { [ROOT]: { kind: 'Infrastructure' } }

    expect(projectLabelFields({ stack: CLI_STACK, projectPaths: [ROOT], projectStack })).toEqual({
      kindOfWork: 'Infrastructure',
      languages: ['TypeScript'],
      languagesCorrected: false,
    })
  })

  it('gives a project with a correction and no stack the correction alone', () => {
    const projectStack = { [ROOT]: { kind: 'Games' } }

    expect(projectLabelFields({ stack: null, projectPaths: [ROOT], projectStack })).toEqual({
      kindOfWork: 'Games',
      languages: [],
      languagesCorrected: false,
    })
  })

  it('ignores the correction of another project', () => {
    const projectStack = { '/Users/me/other': { kind: 'Backend' } }

    expect(projectLabelFields({ stack: CLI_STACK, projectPaths: [ROOT], projectStack }).kindOfWork).toBe('CLI')
  })
})

describe('payloadLabelFields', () => {
  it('sets only what there is to say', () => {
    expect(payloadLabelFields({ kindOfWork: 'CLI', languages: ['TypeScript'], languagesCorrected: false })).toEqual({
      kindOfWork: 'CLI',
      languages: ['TypeScript'],
    })
  })

  it('marks languages that are a correction', () => {
    expect(payloadLabelFields({ kindOfWork: null, languages: ['Go'], languagesCorrected: true })).toEqual({
      languages: ['Go'],
      languagesCorrected: true,
    })
  })

  it('adds no key at all when there is nothing to say, so a payload is as it was', () => {
    expect(payloadLabelFields({ kindOfWork: null, languages: [], languagesCorrected: false })).toEqual({})
  })
})

describe('describeProject', () => {
  it('is null when nothing is known', () => {
    expect(describeProject({})).toBeNull()
  })

  it('tells the languages of the stack and the kind', () => {
    expect(describeProject({ languages: ['TypeScript'], kindOfWork: 'CLI' })).toBe('TypeScript, CLI')
  })

  it('tells a kind alone, and languages alone', () => {
    expect(describeProject({ kindOfWork: 'Infrastructure' })).toBe('Infrastructure')
    expect(describeProject({ languages: ['Go'] })).toBe('Go')
  })

  it('prefers the languages of the files changed to the stack, most files first, at most two', () => {
    const events = [edit('a.py'), edit('b.py'), edit('c.ts'), edit('d.go')]

    expect(describeProject({ languages: ['TypeScript'], kindOfWork: 'CLI', events })).toBe('Python, TypeScript, CLI')
  })

  it('names Python first for a session that changed only Python files in a TypeScript project', () => {
    expect(describeProject({ languages: ['TypeScript'], kindOfWork: 'CLI', events: [edit('tools/a.py')] })).toBe(
      'Python, CLI'
    )
  })

  it('takes the language of the source files when Markdown and JSON were changed too', () => {
    const events = [edit('a.ts'), edit('README.md'), edit('package.json')]

    expect(describeProject({ languages: ['Python'], events })).toBe('TypeScript')
  })

  it('falls back to the stack when only Markdown, JSON and YAML were changed', () => {
    const events = [edit('README.md'), edit('package.json'), edit('ci.yml')]

    expect(describeProject({ languages: ['TypeScript'], kindOfWork: 'CLI', events })).toBe('TypeScript, CLI')
  })

  it('falls back to the stack when no edit is named, as in context, or none was made', () => {
    expect(describeProject({ languages: ['TypeScript'], events: [{}, {}] })).toBe('TypeScript')
    expect(describeProject({ languages: ['TypeScript'], events: [] })).toBe('TypeScript')
  })

  it("tells a correction's languages whatever files were changed", () => {
    const events = [edit('a.py'), edit('b.py')]

    expect(describeProject({ languages: ['Go'], languagesCorrected: true, kindOfWork: 'Backend', events })).toBe(
      'Go, Backend'
    )
  })

  it('counts each changed file once however often it was edited', () => {
    const events = [edit('a.py'), edit('a.py'), edit('a.py'), edit('b.ts'), edit('c.ts')]

    expect(describeProject({ events })).toBe('TypeScript, Python')
  })
})
