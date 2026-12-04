import { describe, it, expect } from 'vitest'
import { detectStack } from '../../src/stack/detect'
import { pythonDependencyText } from '../../src/stack/python-dependencies'
import { project } from '../helpers/stack-project'

describe('pythonDependencyText', () => {
  it('keeps the lines that can name a dependency', () => {
    const text = 'requests==2.31\ndependencies = ["click>=8"]\n[tool.poetry.dependencies]\npandas = "^2"'

    expect(pythonDependencyText(text)).toBe(text)
  })

  it('drops a comment line, and a comment after a dependency', () => {
    expect(pythonDependencyText('# click to continue\nflask==3.0  # pandas later\n')).toBe('flask==3.0\n')
  })

  it.each([
    ['a description', 'description = "fetch data with pandas"'],
    ['a name', 'name = "click-app"'],
    ['keywords on one line', 'keywords = ["click", "pandas"]'],
    ['classifiers', 'classifiers = ["framework :: django"]'],
    ['authors', 'authors = [{ name = "typer fan" }]'],
    ['a readme', 'readme = "pandas.md"'],
    ['a homepage', 'homepage = "https://example.com/torch"'],
  ])('drops %s', (_name, line) => {
    expect(pythonDependencyText(`${line}\nrequests`).trim()).toBe('requests')
  })

  it('drops a list of keywords that goes over several lines, up to its end', () => {
    const text = 'keywords = [\n  "click",\n  "pandas",\n]\ndependencies = [\n  "flask>=3",\n]'

    expect(pythonDependencyText(text)).toBe('dependencies = [\n  "flask>=3",\n]')
  })

  it('drops a long description in triple quotes, up to its end', () => {
    const text = 'description = """\nA tool using pandas\nand click\n"""\ndependencies = ["flask"]'

    expect(pythonDependencyText(text)).toBe('dependencies = ["flask"]')
  })

  it('keeps a description in triple quotes that ends on its own line', () => {
    expect(pythonDependencyText('description = """uses click"""\nrequests')).toBe('requests')
  })

  it('reads Windows line endings', () => {
    expect(pythonDependencyText('description = "pandas"\r\nrequests\r\n')).toBe('requests\n')
  })
})

describe('a package named only in what a project says about itself', () => {
  it.each([
    ['pyproject.toml', '[project]\nname = "api"\ndescription = "Fetch data with pandas"\ndependencies = ["fastapi"]'],
    ['pyproject.toml', '[project]\nkeywords = ["click", "typer"]\ndependencies = ["fastapi"]'],
    ['pyproject.toml', '[project]\ndependencies = ["fastapi"]  # not click\n'],
    ['requirements.txt', '# the CLI uses click, but not yet\nfastapi==0.110\n'],
  ])('is not a framework of the project (%s)', (fileName, text) => {
    const stack = detectStack(project({ files: { [fileName]: text } }))

    expect(stack.frameworks).toEqual(['FastAPI'])
  })

  it('still reads a dependency of the same name in the dependency list', () => {
    const text = '[project]\ndescription = "A CLI"\ndependencies = ["click>=8", "pandas"]'

    expect(detectStack(project({ files: { 'pyproject.toml': text } })).frameworks).toEqual(['Click', 'pandas'])
  })
})
