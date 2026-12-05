import { describe, it, expect } from 'vitest'
import { packageScript } from '../../../src/normalize/project-scripts/package-scripts'

const PACKAGE = JSON.stringify({
  name: 'app',
  scripts: {
    lint: 'eslint .',
    typecheck: 'tsc --noEmit',
    check: 'npm run lint && npm run typecheck',
    'test:e2e': 'playwright test',
    quoted: 'echo "a && b" | cat',
    empty: '',
    blank: '   ',
    number: 3,
    nested: { pre: 'x' },
  },
})

describe('packageScript', () => {
  it.each([
    ['lint', 'eslint .'],
    ['typecheck', 'tsc --noEmit'],
    ['check', 'npm run lint && npm run typecheck'],
    ['test:e2e', 'playwright test'],
    ['quoted', 'echo "a && b" | cat'],
  ])('gives the body of the script %s', (name, body) => {
    expect(packageScript(PACKAGE, name)).toBe(body)
  })

  it('trims the body', () => {
    expect(packageScript('{"scripts":{"lint":"  eslint .  "}}', 'lint')).toBe('eslint .')
  })

  it.each([['missing'], ['empty'], ['blank'], ['number'], ['nested']])(
    'gives nothing for %s: not there, or not text with something in it',
    (name) => {
      expect(packageScript(PACKAGE, name)).toBeNull()
    }
  )

  it.each([
    ['a package.json with no scripts', '{"name":"app"}'],
    ['scripts that are not an object', '{"scripts":"lint"}'],
    ['scripts that are a list', '{"scripts":["lint"]}'],
    ['scripts that are null', '{"scripts":null}'],
    ['a file that is not an object', '[]'],
    ['a file that is null', 'null'],
    ['a file that is text', '"scripts"'],
    ['malformed JSON', '{"scripts":{"lint":'],
    ['an empty file', ''],
    ['something that is not JSON at all', '\u0000\u0001binary'],
  ])('gives nothing for %s', (_name, text) => {
    expect(packageScript(text, 'lint')).toBeNull()
  })

  it.each(['__proto__', 'constructor', 'toString', 'hasOwnProperty'])(
    'does not read %s from the prototype of the scripts',
    (name) => {
      expect(packageScript('{"scripts":{"lint":"eslint ."}}', name)).toBeNull()
    }
  )

  it('reads a script that is named like a prototype key when the file really has one', () => {
    expect(packageScript('{"scripts":{"constructor":"node build.js"}}', 'constructor')).toBe('node build.js')
  })

  it('reads a very long file without trouble', () => {
    const scripts = Object.fromEntries(Array.from({ length: 5000 }, (_, index) => [`s${index}`, `echo ${index}`]))

    expect(packageScript(JSON.stringify({ scripts }), 's4999')).toBe('echo 4999')
  })
})
