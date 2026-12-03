import { describe, it, expect, vi } from 'vitest'
import { reportedExitCode } from '../../src/normalize/exit-evidence'
import { normalizeCommand } from '../../src/normalize/patterns'
import { getActiveProfileRules } from '../../src/profiles/loader'
import { PROFILE_RULES } from './language-rule-table'

// No profile, config or AI-tool registry of the machine running the tests
vi.mock('../../src/profiles/loader', () => ({ getActiveProfileRules: vi.fn(() => []) }))
vi.mock('../../src/config/registry', () => ({ loadAIToolRegistry: vi.fn(() => []) }))
vi.mock('../../src/config', () => ({ readConfig: vi.fn(() => ({ capture: { aiTools: true, profiles: [] } })) }))

describe('language rules', () => {
  describe.each(Object.entries(PROFILE_RULES))('%s', (_language, rows) => {
    it.each(rows)('%s is %s', (command, category, metadata) => {
      const event = normalizeCommand(command)
      expect(event.category).toBe(category)
      expect(event.metadata).toMatchObject(metadata)
    })
  })

  describe('over the generic rules', () => {
    it.each([
      ['mvn test', 'testing'],
      ['mvn clean verify', 'testing'],
      ['gradle test', 'testing'],
      ['./gradlew clean build', 'building'],
      ['mvn package', 'building'],
      ['gradle build', 'building'],
      ['python3 manage.py migrate', 'building'],
      ['python3 backend/manage.py runserver', 'running'],
      ['python3 app.py', 'running'],
    ])('%s is %s', (command, category) => {
      expect(normalizeCommand(command).category).toBe(category)
    })

    it('keeps the django tool a runserver had before', () => {
      expect(normalizeCommand('python manage.py runserver').metadata).toMatchObject({ tool: 'django' })
    })
  })

  describe('a tool name that is only the start of another binary', () => {
    it.each([
      'air-quality --city oslo',
      'pint-cli --check',
      'rake-task build',
      'pest-control run',
      'revive-all .',
      'phpcs-fixer fix',
      'ruff-lsp serve',
      'gofmt-all .',
    ])('does not take %s for the tool it starts with', (command) => {
      expect(normalizeCommand(command).category).toBe('other')
    })

    it('still takes the tool when it is followed by a space, a flag or the end of the command', () => {
      expect(normalizeCommand('air').category).toBe('running')
      expect(normalizeCommand('air -c .air.toml').category).toBe('running')
      expect(normalizeCommand('pint --test').category).toBe('linting')
    })
  })

  describe('manage.py with options before the script', () => {
    it.each([
      ['python -W ignore manage.py runserver', 'running'],
      ['python3 -u manage.py shell', 'running'],
      ['python3 -W error backend/manage.py migrate', 'building'],
    ])('%s is %s', (command, category) => {
      const event = normalizeCommand(command)
      expect(event.category).toBe(category)
      expect(event.metadata).toMatchObject(category === 'running' ? { tool: 'django' } : {})
    })
  })

  describe('dependency packages', () => {
    it.each([
      ['poetry add requests httpx', { tool: 'poetry', packages: ['requests', 'httpx'] }],
      ['poetry remove requests', { tool: 'poetry', packages: ['requests'], action: 'remove' }],
      ['pip3 install requests', { tool: 'pip3', packages: ['requests'] }],
      ['python3 -m pip install requests', { tool: 'pip', packages: ['requests'] }],
      ['bundle add rails --version "~> 7"', { tool: 'bundler', packages: ['rails'] }],
      ['bundle add rspec --group test', { tool: 'bundler', packages: ['rspec'] }],
      ['bundle remove rails', { tool: 'bundler', packages: ['rails'], action: 'remove' }],
      ['gem install rails', { tool: 'gem', packages: ['rails'] }],
      ['gem install rails -v 7.1.0', { tool: 'gem', packages: ['rails'] }],
      ['composer require laravel/framework --dev', { tool: 'composer', packages: ['laravel/framework'] }],
      ['composer remove laravel/framework', { tool: 'composer', packages: ['laravel/framework'], action: 'remove' }],
      [
        'dotnet add package Newtonsoft.Json --version 13.0.1',
        { tool: 'dotnet', subcommand: 'add package', packages: ['Newtonsoft.Json'] },
      ],
      [
        'dotnet remove package Newtonsoft.Json',
        { tool: 'dotnet', subcommand: 'remove package', packages: ['Newtonsoft.Json'], action: 'remove' },
      ],
    ])('%s names its packages', (command, metadata) => {
      const event = normalizeCommand(command)
      expect(event.category).toBe('dependencies')
      expect(event.metadata).toMatchObject(metadata)
    })

    it.each([
      'bundle install --path vendor/bundle',
      'bundle update',
      'poetry install',
      'composer install --no-dev',
      'dotnet restore',
      'pipenv install',
      'pip3 install -r requirements.txt',
      'python3 -m pip install --requirement requirements.txt',
      'pip3 install -e .',
    ])('%s names none', (command) => {
      const event = normalizeCommand(command)
      expect(event.category).toBe('dependencies')
      expect(event.metadata).not.toHaveProperty('packages')
    })

    it('does not call an add a removal', () => {
      expect(normalizeCommand('poetry add requests').metadata).not.toHaveProperty('action')
    })
  })

  describe('through a wrapper', () => {
    it.each([
      ['poetry run pytest', 'testing', 'pytest'],
      ['pipenv run pytest -q', 'testing', 'pytest'],
      ['uv run pytest', 'testing', 'pytest'],
      ['poetry run python -m pytest', 'testing', 'pytest'],
      ['bundle exec rspec', 'testing', 'rspec'],
      ['poetry run ruff check .', 'linting', 'ruff'],
      ['uv run mypy src', 'linting', 'mypy'],
      ['bundle exec rubocop', 'linting', 'rubocop'],
      ['poetry run alembic upgrade head', 'building', 'alembic'],
      ['bundle exec rails server', 'running', 'rails'],
      ['bundle exec rake db:migrate', 'building', 'rake'],
    ])('%s is %s', (command, category, tool) => {
      const event = normalizeCommand(command)
      expect(event.category).toBe(category)
      expect(event.metadata).toMatchObject({ tool })
    })

    it('leaves another command through a wrapper a run', () => {
      expect(normalizeCommand('poetry run python app.py').category).toBe('running')
      expect(normalizeCommand('bundle exec puma').category).toBe('running')
    })

    it('tells the most telling step of a compound command', () => {
      expect(normalizeCommand('cd api && poetry run pytest && ruff check .').category).toBe('testing')
      expect(normalizeCommand('cd api && cargo clippy && cargo test').category).toBe('testing')
    })
  })

  describe('exit evidence', () => {
    // `clippy` is the stored tool, but the command says `cargo clippy`: the run is found as the line's only step
    it('credits a clean exit to a lint run on its own line', () => {
      const exitCode = reportedExitCode({
        command: 'cd app && cargo clippy',
        category: 'linting',
        exitCode: 0,
        tool: 'clippy',
      })
      expect(exitCode).toBe(0)
    })

    it('does not credit a clean exit to a lint run piped into another command', () => {
      const exitCode = reportedExitCode({
        command: 'cd app && cargo clippy 2>&1 | tail',
        category: 'linting',
        exitCode: 0,
        tool: 'clippy',
      })
      expect(exitCode).toBeNull()
    })
  })

  describe('with a profile installed', () => {
    it('still applies a profile rule after the built-in ones', () => {
      vi.mocked(getActiveProfileRules).mockReturnValueOnce([
        {
          match: (command) =>
            command.startsWith('frobnicate') ? { category: 'building', metadata: { tool: 'frob' } } : null,
        },
      ])
      // The rules are built on first use and kept, so a fresh module is needed to see the mocked profile
      vi.resetModules()
      return import('../../src/normalize/patterns').then(({ normalizeCommand: freshNormalize }) => {
        expect(freshNormalize('frobnicate all').category).toBe('building')
        expect(freshNormalize('cargo clippy').category).toBe('linting')
      })
    })
  })
})
