// Python command rules (WOR-170); see `index.ts` for the order the languages are tried in. Pure.
import { makeRule } from '../rule'
import type { Rule } from '../rule'
import { explicitDependencyRule, fixedRule, subcommandRule, wrapped } from './helpers'

export const PYTHON_RULES: Rule[] = [
  explicitDependencyRule(/^pip3\s+install(?![\w-])/, 'pip3', ['install']),
  explicitDependencyRule(/^python3?\s+-m\s+pip\s+install(?![\w-])/, 'pip', ['install']),
  explicitDependencyRule(wrapped('poetry\\s+add(?![\\w-])'), 'poetry', ['add']),
  explicitDependencyRule(wrapped('poetry\\s+remove(?![\\w-])'), 'poetry', ['remove'], { action: 'remove' }),
  explicitDependencyRule(/^pipenv\s+install(?![\w-])/, 'pipenv', ['install']),
  fixedRule(/^conda\s+(?:install|create|update)(?![\w-])/, 'dependencies', { tool: 'conda' }),
  fixedRule(/^poetry\s+(?:install|update)(?![\w-])/, 'dependencies', { tool: 'poetry' }),
  fixedRule(/^pipenv\s+sync(?![\w-])/, 'dependencies', { tool: 'pipenv' }),

  fixedRule(wrapped('python3?\\s+-m\\s+pytest(?![\\w-])'), 'testing', { tool: 'pytest' }),
  fixedRule(wrapped('pytest(?![\\w-])'), 'testing', { tool: 'pytest' }),
  fixedRule(wrapped('tox(?![\\w-])'), 'testing', { tool: 'tox' }),
  fixedRule(wrapped('coverage\\s+run(?![\\w-])'), 'testing', { tool: 'coverage' }),

  makeRule(
    wrapped('python3?\\s+(?:\\S+\\s+)*?(?:\\S+\\/)?manage\\.py\\s+(migrate|makemigrations|collectstatic)(?![\\w-])'),
    'building',
    (match) => ({
      subcommand: match[1],
    })
  ),
  makeRule(wrapped('alembic\\s+(upgrade|downgrade|revision|autogenerate)(?![\\w-])'), 'building', (match) => ({
    tool: 'alembic',
    subcommand: match[1],
  })),

  makeRule(
    wrapped('python3?\\s+(?:\\S+\\s+)*?(?:\\S+\\/)?manage\\.py\\s+(shell|runserver)(?![\\w-])'),
    'running',
    (match) => ({
      tool: 'django',
      subcommand: match[1],
    })
  ),
  fixedRule(wrapped('uvicorn(?![\\w-])'), 'running', { tool: 'uvicorn' }),
  fixedRule(wrapped('gunicorn(?![\\w-])'), 'running', { tool: 'gunicorn' }),
  subcommandRule(wrapped('celery\\s+(worker|beat)(?![\\w-])'), 'running', 'celery'),
  fixedRule(wrapped('flask\\s+run(?![\\w-])'), 'running', { tool: 'flask' }),

  fixedRule(wrapped('mypy(?![\\w-])'), 'linting', { tool: 'mypy' }),
  fixedRule(wrapped('black(?![\\w-])'), 'linting', { tool: 'black' }),
  fixedRule(wrapped('ruff(?![\\w-])'), 'linting', { tool: 'ruff' }),
  fixedRule(wrapped('flake8(?![\\w-])'), 'linting', { tool: 'flake8' }),
  fixedRule(wrapped('pylint(?![\\w-])'), 'linting', { tool: 'pylint' }),
  fixedRule(wrapped('isort(?![\\w-])'), 'linting', { tool: 'isort' }),
  fixedRule(wrapped('autopep8(?![\\w-])'), 'linting', { tool: 'autopep8' }),
  fixedRule(wrapped('bandit(?![\\w-])'), 'linting', { tool: 'bandit' }),

  fixedRule(wrapped('coverage\\s+report(?![\\w-])'), 'exploring', { tool: 'coverage' }),

  // Anything else run through a wrapper is a run
  fixedRule(/^poetry\s+(?:run|shell)(?![\w-])/, 'running', { tool: 'poetry' }),
  fixedRule(/^pipenv\s+run(?![\w-])/, 'running', { tool: 'pipenv' }),
]
