import { describe, it, expect, vi } from 'vitest'
import { reportedExitCode } from '../../src/normalize/exit-evidence'
import { normalizeCommand } from '../../src/normalize/patterns'
import { getActiveProfileRules } from '../../src/profiles/loader'

// No profile, config or AI-tool registry of the machine running the tests
vi.mock('../../src/profiles/loader', () => ({ getActiveProfileRules: vi.fn(() => []) }))
vi.mock('../../src/config/registry', () => ({ loadAIToolRegistry: vi.fn(() => []) }))
vi.mock('../../src/config', () => ({ readConfig: vi.fn(() => ({ capture: { aiTools: true, profiles: [] } })) }))

type Row = [command: string, category: string, metadata: Record<string, unknown>]

// Every rule of the language profiles in `workscribe-profiles` (python-pip is part of python), as it classifies now
// with no profile installed
const PROFILE_RULES: Record<string, Row[]> = {
  python: [
    ['pip3 install requests', 'dependencies', { tool: 'pip3' }],
    ['python3 -m pip install requests', 'dependencies', { tool: 'pip' }],
    ['python -m pip install requests', 'dependencies', { tool: 'pip' }],
    ['conda install numpy', 'dependencies', { tool: 'conda' }],
    ['conda create -n env', 'dependencies', { tool: 'conda' }],
    ['conda update --all', 'dependencies', { tool: 'conda' }],
    ['poetry install', 'dependencies', { tool: 'poetry' }],
    ['poetry add requests', 'dependencies', { tool: 'poetry' }],
    ['poetry remove requests', 'dependencies', { tool: 'poetry' }],
    ['poetry update', 'dependencies', { tool: 'poetry' }],
    ['pipenv install requests', 'dependencies', { tool: 'pipenv' }],
    ['pipenv sync', 'dependencies', { tool: 'pipenv' }],
    ['python3 -m pytest -q', 'testing', { tool: 'pytest' }],
    ['tox -e py311', 'testing', { tool: 'tox' }],
    ['coverage run -m pytest', 'testing', { tool: 'coverage' }],
    ['python3 manage.py migrate', 'building', { subcommand: 'migrate' }],
    ['python manage.py makemigrations', 'building', { subcommand: 'makemigrations' }],
    ['python3 manage.py collectstatic --noinput', 'building', { subcommand: 'collectstatic' }],
    ['alembic upgrade head', 'building', { tool: 'alembic', subcommand: 'upgrade' }],
    ['alembic revision --autogenerate', 'building', { tool: 'alembic', subcommand: 'revision' }],
    ['poetry run python app.py', 'running', { tool: 'poetry' }],
    ['poetry shell', 'running', { tool: 'poetry' }],
    ['pipenv run python app.py', 'running', { tool: 'pipenv' }],
    ['uvicorn app:app --reload', 'running', { tool: 'uvicorn' }],
    ['gunicorn app:app', 'running', { tool: 'gunicorn' }],
    ['celery worker -A app', 'running', { tool: 'celery', subcommand: 'worker' }],
    ['celery beat -A app', 'running', { tool: 'celery', subcommand: 'beat' }],
    ['flask run', 'running', { tool: 'flask' }],
    ['python3 manage.py shell', 'running', { subcommand: 'shell' }],
    ['python manage.py runserver', 'running', { subcommand: 'runserver' }],
    ['mypy src', 'linting', { tool: 'mypy' }],
    ['black .', 'linting', { tool: 'black' }],
    ['ruff check .', 'linting', { tool: 'ruff' }],
    ['flake8 src', 'linting', { tool: 'flake8' }],
    ['pylint src', 'linting', { tool: 'pylint' }],
    ['isort .', 'linting', { tool: 'isort' }],
    ['autopep8 -i app.py', 'linting', { tool: 'autopep8' }],
    ['bandit -r src', 'linting', { tool: 'bandit' }],
    ['coverage report', 'exploring', { tool: 'coverage' }],
  ],
  go: [
    ['go mod tidy', 'dependencies', { tool: 'go', subcommand: 'mod tidy' }],
    ['go mod download', 'dependencies', { tool: 'go', subcommand: 'mod download' }],
    ['go mod vendor', 'dependencies', { tool: 'go', subcommand: 'mod vendor' }],
    ['go install ./cmd/app', 'dependencies', { tool: 'go', subcommand: 'install' }],
    ['go generate ./...', 'building', { tool: 'go', subcommand: 'generate' }],
    ['go run main.go', 'running', { tool: 'go', subcommand: 'run' }],
    ['air', 'running', { tool: 'air' }],
    ['go vet ./...', 'linting', { tool: 'go', subcommand: 'vet' }],
    ['gofmt -w .', 'linting', { tool: 'gofmt' }],
    ['goimports -w .', 'linting', { tool: 'goimports' }],
    ['golangci-lint run', 'linting', { tool: 'golangci-lint' }],
    ['staticcheck ./...', 'linting', { tool: 'staticcheck' }],
    ['revive ./...', 'linting', { tool: 'revive' }],
  ],
  rust: [
    ['cargo update', 'dependencies', { tool: 'cargo' }],
    ['rustup update', 'dependencies', { tool: 'rustup' }],
    ['rustup target add wasm32-unknown-unknown', 'dependencies', { tool: 'rustup' }],
    ['rustup component add clippy', 'dependencies', { tool: 'rustup' }],
    ['rustup toolchain install nightly', 'dependencies', { tool: 'rustup' }],
    ['cargo check', 'building', { tool: 'cargo', subcommand: 'check' }],
    ['cargo doc --open', 'building', { tool: 'cargo', subcommand: 'doc' }],
    ['cross build --target arm-unknown-linux-gnueabihf', 'building', { tool: 'cross' }],
    ['cross test', 'testing', { tool: 'cross' }],
    ['cargo run', 'running', { tool: 'cargo', subcommand: 'run' }],
    ['cargo clippy', 'linting', { tool: 'clippy' }],
    ['cargo fmt', 'linting', { tool: 'rustfmt' }],
    ['rustfmt src/main.rs', 'linting', { tool: 'rustfmt' }],
    ['cargo clean', 'files', { tool: 'cargo', subcommand: 'clean' }],
  ],
  ruby: [
    ['bundle install', 'dependencies', { tool: 'bundler' }],
    ['bundle add rails', 'dependencies', { tool: 'bundler' }],
    ['bundle remove rails', 'dependencies', { tool: 'bundler' }],
    ['bundle update', 'dependencies', { tool: 'bundler' }],
    ['gem install rails', 'dependencies', { tool: 'gem' }],
    ['gem update', 'dependencies', { tool: 'gem' }],
    ['rails db:migrate', 'building', { tool: 'rails', subcommand: 'migrate' }],
    ['rails db:schema:load', 'building', { tool: 'rails', subcommand: 'schema:load' }],
    ['rails generate model User', 'building', { tool: 'rails', subcommand: 'generate' }],
    ['rails g model User', 'building', { tool: 'rails', subcommand: 'generate' }],
    ['rake db:migrate', 'building', { tool: 'rake', subcommand: 'migrate' }],
    ['rake assets:precompile', 'building', { tool: 'rake' }],
    ['rails server', 'running', { tool: 'rails', subcommand: 'server' }],
    ['rails s', 'running', { tool: 'rails', subcommand: 'server' }],
    ['rails console', 'running', { tool: 'rails', subcommand: 'console' }],
    ['rails c', 'running', { tool: 'rails', subcommand: 'console' }],
    ['bundle exec puma', 'running', { tool: 'bundler' }],
    ['rails routes', 'exploring', { tool: 'rails', subcommand: 'routes' }],
    ['rubocop', 'linting', { tool: 'rubocop' }],
    ['standardrb', 'linting', { tool: 'standardrb' }],
    ['sorbet tc', 'linting', { tool: 'sorbet' }],
    ['srb tc', 'linting', { tool: 'sorbet' }],
    ['steep check', 'linting', { tool: 'steep' }],
  ],
  php: [
    ['composer install', 'dependencies', { tool: 'composer' }],
    ['composer require laravel/framework', 'dependencies', { tool: 'composer' }],
    ['composer remove laravel/framework', 'dependencies', { tool: 'composer' }],
    ['composer update', 'dependencies', { tool: 'composer' }],
    ['composer dump-autoload', 'building', { tool: 'composer' }],
    ['php artisan migrate', 'building', { tool: 'artisan', subcommand: 'migrate' }],
    ['php artisan migrate:rollback', 'building', { tool: 'artisan', subcommand: 'migrate:rollback' }],
    ['php artisan migrate:fresh --seed', 'building', { tool: 'artisan', subcommand: 'migrate:fresh' }],
    ['php artisan db:seed', 'building', { tool: 'artisan', subcommand: 'db:seed' }],
    ['php artisan make:model Post', 'building', { tool: 'artisan', subcommand: 'make' }],
    ['php artisan test', 'testing', { tool: 'artisan' }],
    ['pest', 'testing', { tool: 'pest' }],
    ['php artisan serve', 'running', { tool: 'artisan', subcommand: 'serve' }],
    ['php artisan tinker', 'running', { tool: 'artisan', subcommand: 'tinker' }],
    ['php artisan queue:work', 'running', { tool: 'artisan', subcommand: 'queue:work' }],
    ['php -S localhost:8000', 'running', { tool: 'php' }],
    ['phpcs src', 'linting', { tool: 'phpcs' }],
    ['phpcbf src', 'linting', { tool: 'phpcbf' }],
    ['phpstan analyse', 'linting', { tool: 'phpstan' }],
    ['psalm', 'linting', { tool: 'psalm' }],
    ['pint', 'linting', { tool: 'pint' }],
  ],
  dotnet: [
    ['dotnet restore', 'dependencies', { tool: 'dotnet', subcommand: 'restore' }],
    ['dotnet add package Newtonsoft.Json', 'dependencies', { tool: 'dotnet', subcommand: 'add package' }],
    ['dotnet remove package Newtonsoft.Json', 'dependencies', { tool: 'dotnet', subcommand: 'remove package' }],
    ['dotnet tool install -g dotnet-ef', 'dependencies', { tool: 'dotnet', subcommand: 'tool install' }],
    ['dotnet tool update -g dotnet-ef', 'dependencies', { tool: 'dotnet', subcommand: 'tool update' }],
    ['nuget install Newtonsoft.Json', 'dependencies', { tool: 'nuget' }],
    ['dotnet build', 'building', { tool: 'dotnet', subcommand: 'build' }],
    ['dotnet new console', 'building', { tool: 'dotnet', subcommand: 'new' }],
    ['dotnet ef migrations add Init', 'building', { tool: 'ef', subcommand: 'migrations add' }],
    ['dotnet ef migrations remove', 'building', { tool: 'ef', subcommand: 'migrations remove' }],
    ['dotnet ef database update', 'building', { tool: 'ef', subcommand: 'database update' }],
    ['dotnet publish -c Release', 'releasing', { tool: 'dotnet', subcommand: 'publish' }],
    ['dotnet test', 'testing', { tool: 'dotnet', subcommand: 'test' }],
    ['dotnet run', 'running', { tool: 'dotnet', subcommand: 'run' }],
    ['dotnet watch run', 'running', { tool: 'dotnet', subcommand: 'watch' }],
    ['dotnet format', 'linting', { tool: 'dotnet', subcommand: 'format' }],
  ],
  java: [
    ['./gradlew dependencies', 'dependencies', { tool: 'gradle' }],
    ['./gradlew build', 'building', { tool: 'gradle', subcommand: 'build' }],
    ['./gradlew assemble', 'building', { tool: 'gradle', subcommand: 'assemble' }],
    ['./gradlew jar', 'building', { tool: 'gradle', subcommand: 'jar' }],
    ['./gradlew war', 'building', { tool: 'gradle', subcommand: 'war' }],
    ['./gradlew test', 'testing', { tool: 'gradle', subcommand: 'test' }],
    ['./gradlew check', 'testing', { tool: 'gradle', subcommand: 'check' }],
    ['./gradlew bootRun', 'running', { tool: 'gradle', subcommand: 'bootRun' }],
    ['./gradlew run', 'running', { tool: 'gradle', subcommand: 'run' }],
    ['./gradlew clean', 'files', { tool: 'gradle', subcommand: 'clean' }],
    ['java -jar app.jar', 'running', { tool: 'java' }],
    ['java -cp lib/* Main', 'running', { tool: 'java' }],
    ['mvn spring-boot:run', 'running', { tool: 'maven', subcommand: 'spring-boot:run' }],
    ['mvn quarkus:dev', 'running', { tool: 'maven', subcommand: 'quarkus:dev' }],
    ['mvn flyway:migrate', 'building', { tool: 'flyway', subcommand: 'flyway:migrate' }],
    ['mvn liquibase:update', 'building', { tool: 'liquibase', subcommand: 'liquibase:update' }],
    ['checkstyle -c checks.xml src', 'linting', { tool: 'checkstyle' }],
    ['spotbugs -textui app.jar', 'linting', { tool: 'spotbugs' }],
  ],
}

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
