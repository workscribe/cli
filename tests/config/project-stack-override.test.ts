import { describe, it, expect } from 'vitest'
import { isProjectStackKey, parseProjectStackKey, projectStackOverride } from '../../src/config/project-stack-override'

describe('parseProjectStackKey', () => {
  it.each([
    ['projectStack./Users/me/api.kind', '/Users/me/api', 'kind'],
    ['projectStack./Users/me/api.languages', '/Users/me/api', 'languages'],
    ['projectStack./Users/jo.smith/my.app.kind', '/Users/jo.smith/my.app', 'kind'],
    ['projectStack./work/v1.2.languages', '/work/v1.2', 'languages'],
    ['projectStack./a.kind', '/a', 'kind'],
  ])('reads %s as the path %s and the field %s', (key, path, field) => {
    expect(parseProjectStackKey(key)).toEqual({ path, field })
  })

  it.each([
    ['a key that is not a correction', 'projects./Users/me/api'],
    ['no field', 'projectStack./Users/me/api'],
    ['an unknown field', 'projectStack./Users/me/api.colour'],
    ['a path that is not absolute', 'projectStack.api.kind'],
    ['no path', 'projectStack..kind'],
    ['only the prefix', 'projectStack.'],
    ['the section name alone', 'projectStack'],
  ])('refuses %s', (_name, key) => {
    expect(parseProjectStackKey(key)).toBeNull()
  })
})

describe('isProjectStackKey', () => {
  it('is true for any key under projectStack, even one that is not a valid correction', () => {
    expect(isProjectStackKey('projectStack./x.kind')).toBe(true)
    expect(isProjectStackKey('projectStack.nonsense')).toBe(true)
  })

  it('is false for other keys', () => {
    expect(isProjectStackKey('projects./x')).toBe(false)
    expect(isProjectStackKey('projectStackX')).toBe(false)
  })
})

describe('projectStackOverride', () => {
  const API = '/Users/me/api'

  it('is null when the config holds no corrections', () => {
    expect(projectStackOverride(undefined, [API])).toBeNull()
  })

  it('is null for a project with none, whatever other projects have', () => {
    expect(projectStackOverride({ '/Users/me/web': { kind: 'Frontend' } }, [API])).toBeNull()
  })

  it('gives the kind and the languages of the project', () => {
    const config = { [API]: { kind: 'Backend', languages: ['TypeScript', 'SQL'] } }

    expect(projectStackOverride(config, [API])).toEqual({ kind: 'Backend', languages: ['TypeScript', 'SQL'] })
  })

  it('finds a correction under the first folder of the project that has one', () => {
    const config = { '/Users/me/api-worktree': { kind: 'Backend' }, [API]: { kind: 'Frontend' } }

    expect(projectStackOverride(config, [API, '/Users/me/api-worktree'])?.kind).toBe('Frontend')
  })

  it('finds a correction under another folder of the project when the first has none', () => {
    const config = { '/Users/me/api-worktree': { kind: 'Backend' } }

    expect(projectStackOverride(config, [API, '/Users/me/api-worktree'])?.kind).toBe('Backend')
  })

  it('gives a kind alone, and languages alone', () => {
    expect(projectStackOverride({ [API]: { kind: 'Games' } }, [API])).toEqual({ kind: 'Games', languages: [] })
    expect(projectStackOverride({ [API]: { languages: 'Go' } }, [API])).toEqual({ kind: null, languages: ['Go'] })
  })

  it('reads languages typed as text with commas, and as a list from a hand edit', () => {
    expect(projectStackOverride({ [API]: { languages: 'TypeScript, Go ,SQL' } }, [API])?.languages).toEqual([
      'TypeScript',
      'Go',
      'SQL',
    ])
    expect(projectStackOverride({ [API]: { languages: ['Rust', 'C++'] } }, [API])?.languages).toEqual(['Rust', 'C++'])
  })

  it('keeps a name that is not in the vocabulary, so nobody is stuck with it', () => {
    expect(projectStackOverride({ [API]: { kind: 'Quantum computing' } }, [API])?.kind).toBe('Quantum computing')
  })

  it('keeps the characters of real names: C#, C++, Node.js, Full-stack, Embedded/IoT', () => {
    const config = { [API]: { kind: 'Embedded/IoT', languages: ['C#', 'C++', 'Node.js'] } }

    expect(projectStackOverride(config, [API])).toEqual({ kind: 'Embedded/IoT', languages: ['C#', 'C++', 'Node.js'] })
  })

  describe('a value edited by hand is cleaned before use', () => {
    it.each([
      ['markdown and a link', 'Back](http://evil.example)end', 'Backhttp//evil.exampleend'],
      ['backticks and emphasis', '**`Backend`** _x_', 'Backend x'],
      ['angle brackets and pipes', '<b>Back|end</b>', 'bBackend/b'],
      ['a newline and a tab', 'Back\nend\tx', 'Back end x'],
      ['control characters', 'Back\u0000\u001bend', 'Backend'],
      ['runs of spaces', '  Back    end  ', 'Back end'],
    ])('a kind with %s', (_name, kind, expected) => {
      expect(projectStackOverride({ [API]: { kind } }, [API])?.kind).toBe(expected)
    })

    it('cuts a kind to 40 characters', () => {
      expect(projectStackOverride({ [API]: { kind: 'x'.repeat(100) } }, [API])?.kind).toHaveLength(40)
    })

    it('cuts a language to 30 characters', () => {
      expect(projectStackOverride({ [API]: { languages: ['a'.repeat(50)] } }, [API])?.languages).toEqual([
        'a'.repeat(30),
      ])
    })

    it('keeps at most four languages', () => {
      const languages = ['Go', 'Rust', 'Ruby', 'PHP', 'Java']

      expect(projectStackOverride({ [API]: { languages } }, [API])?.languages).toEqual(['Go', 'Rust', 'Ruby', 'PHP'])
    })

    it('keeps a language once', () => {
      expect(projectStackOverride({ [API]: { languages: ['Go', 'Go', 'Rust'] } }, [API])?.languages).toEqual([
        'Go',
        'Rust',
      ])
    })

    it.each([
      ['a number', 2],
      ['a boolean', true],
      ['an object', { a: 1 }],
      ['a list', ['x']],
      ['null', null],
      ['text with nothing a name may hold', '[](){}'],
      ['empty text', ''],
    ])('ignores a kind that is %s', (_name, kind) => {
      expect(projectStackOverride({ [API]: { kind } }, [API])).toBeNull()
    })

    it.each([[2], [true], [{ a: 1 }], [null], [['', 3, null, '()']]])('ignores languages that are %j', (languages) => {
      expect(projectStackOverride({ [API]: { languages } }, [API])).toBeNull()
    })

    it.each([['text'], [2], [['list']], [null]])('ignores a correction that is %j', (correction) => {
      expect(projectStackOverride({ [API]: correction }, [API])).toBeNull()
    })

    it.each([['text'], [[API]], [42]])('ignores a projectStack that is %j', (projectStack) => {
      expect(projectStackOverride(projectStack, [API])).toBeNull()
    })

    it('does not read a name from the prototype', () => {
      expect(projectStackOverride({}, ['constructor', '__proto__', 'toString'])).toBeNull()
    })
  })
})
