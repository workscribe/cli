// Python command rules (WOR-170); see `index.ts` for the order the languages are tried in. Pure.
import { makeRule } from '../rule'
import type { Rule } from '../rule'
import { explicitDependencyRule, fixedRule, subcommandRule, wrapped } from './helpers'

export const PYTHON_RULES: Rule[] = [
  explicitDependencyRule(/^pip3\s+install\b/, 'pip3', ['install']),
  explicitDependencyRule(/^python3?\s+-m\s+pip\s+install\b/, 'pip', ['install']),
  explicitDependencyRule(wrapped('poetry\\s+add\\b'), 'poetry', ['add']),
  explicitDependencyRule(wrapped('poetry\\s+remove\\b'), 'poetry', ['remove'], { action: 'remove' }),
  explicitDependencyRule(/^pipenv\s+install\b/, 'pipenv', ['install']),
  fixedRule(/^conda\s+(?:install|create|update)\b/, 'dependencies', { tool: 'conda' }),
  fixedRule(/^poetry\s+(?:install|update)\b/, 'dependencies', { tool: 'poetry' }),
  fixedRule(/^pipenv\s+sync\b/, 'dependencies', { tool: 'pipenv' }),

  fixedRule(wrapped('python3?\\s+-m\\s+pytest\\b'), 'testing', { tool: 'pytest' }),
  fixedRule(wrapped('pytest\\b'), 'testing', { tool: 'pytest' }),
  fixedRule(wrapped('tox\\b'), 'testing', { tool: 'tox' }),
  fixedRule(wrapped('coverage\\s+run\\b'), 'testing', { tool: 'coverage' }),

  makeRule(
    wrapped('python3?\\s+(?:\\S+\\/)?manage\\.py\\s+(migrate|makemigrations|collectstatic)\\b'),
    'building',
    (match) => ({
      subcommand: match[1],
    })
  ),
  makeRule(wrapped('alembic\\s+(upgrade|downgrade|revision|autogenerate)\\b'), 'building', (match) => ({
    tool: 'alembic',
    subcommand: match[1],
  })),

  makeRule(wrapped('python3?\\s+(?:\\S+\\/)?manage\\.py\\s+(shell|runserver)\\b'), 'running', (match) => ({
    tool: 'django',
    subcommand: match[1],
  })),
  fixedRule(wrapped('uvicorn\\b'), 'running', { tool: 'uvicorn' }),
  fixedRule(wrapped('gunicorn\\b'), 'running', { tool: 'gunicorn' }),
  subcommandRule(wrapped('celery\\s+(worker|beat)\\b'), 'running', 'celery'),
  fixedRule(wrapped('flask\\s+run\\b'), 'running', { tool: 'flask' }),

  fixedRule(wrapped('mypy\\b'), 'linting', { tool: 'mypy' }),
  fixedRule(wrapped('black\\b'), 'linting', { tool: 'black' }),
  fixedRule(wrapped('ruff\\b'), 'linting', { tool: 'ruff' }),
  fixedRule(wrapped('flake8\\b'), 'linting', { tool: 'flake8' }),
  fixedRule(wrapped('pylint\\b'), 'linting', { tool: 'pylint' }),
  fixedRule(wrapped('isort\\b'), 'linting', { tool: 'isort' }),
  fixedRule(wrapped('autopep8\\b'), 'linting', { tool: 'autopep8' }),
  fixedRule(wrapped('bandit\\b'), 'linting', { tool: 'bandit' }),

  fixedRule(wrapped('coverage\\s+report\\b'), 'exploring', { tool: 'coverage' }),

  // Anything else run through a wrapper is a run
  fixedRule(/^poetry\s+(?:run|shell)\b/, 'running', { tool: 'poetry' }),
  fixedRule(/^pipenv\s+run\b/, 'running', { tool: 'pipenv' }),
]
