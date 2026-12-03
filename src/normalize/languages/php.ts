// PHP command rules (WOR-170); see `index.ts` for the order the languages are tried in. Pure.
import type { Rule } from '../rule'
import { explicitDependencyRule, fixedRule, subcommandRule } from './helpers'

export const PHP_RULES: Rule[] = [
  fixedRule(/^composer\s+(?:install|update)\b/, 'dependencies', { tool: 'composer' }),
  explicitDependencyRule(/^composer\s+require\b/, 'composer', ['require']),
  explicitDependencyRule(/^composer\s+remove\b/, 'composer', ['remove'], { action: 'remove' }),
  fixedRule(/^composer\s+dump-autoload\b/, 'building', { tool: 'composer' }),

  subcommandRule(/^php\s+artisan\s+(migrate(?::\w+)?|db:seed)\b/, 'building', 'artisan'),
  fixedRule(/^php\s+artisan\s+make:\w+\b/, 'building', { tool: 'artisan', subcommand: 'make' }),
  fixedRule(/^php\s+artisan\s+test\b/, 'testing', { tool: 'artisan' }),
  fixedRule(/^pest\b/, 'testing', { tool: 'pest' }),
  subcommandRule(/^php\s+artisan\s+(serve|tinker|queue:work)\b/, 'running', 'artisan'),
  fixedRule(/^php\s+-S\b/, 'running', { tool: 'php' }),

  fixedRule(/^phpcs\b/, 'linting', { tool: 'phpcs' }),
  fixedRule(/^phpcbf\b/, 'linting', { tool: 'phpcbf' }),
  fixedRule(/^phpstan\b/, 'linting', { tool: 'phpstan' }),
  fixedRule(/^psalm\b/, 'linting', { tool: 'psalm' }),
  fixedRule(/^pint\b/, 'linting', { tool: 'pint' }),
]
