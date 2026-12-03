// PHP command rules (WOR-170); see `index.ts` for the order the languages are tried in. Pure.
import type { Rule } from '../rule'
import { explicitDependencyRule, fixedRule, subcommandRule } from './helpers'

export const PHP_RULES: Rule[] = [
  fixedRule(/^composer\s+(?:install|update)(?![\w-])/, 'dependencies', { tool: 'composer' }),
  explicitDependencyRule(/^composer\s+require(?![\w-])/, 'composer', ['require']),
  explicitDependencyRule(/^composer\s+remove(?![\w-])/, 'composer', ['remove'], { action: 'remove' }),
  fixedRule(/^composer\s+dump-autoload(?![\w-])/, 'building', { tool: 'composer' }),

  subcommandRule(/^php\s+artisan\s+(migrate(?::\w+)?|db:seed)(?![\w-])/, 'building', 'artisan'),
  fixedRule(/^php\s+artisan\s+make:\w+(?![\w-])/, 'building', { tool: 'artisan', subcommand: 'make' }),
  fixedRule(/^php\s+artisan\s+test(?![\w-])/, 'testing', { tool: 'artisan' }),
  fixedRule(/^pest(?![\w-])/, 'testing', { tool: 'pest' }),
  subcommandRule(/^php\s+artisan\s+(serve|tinker|queue:work)(?![\w-])/, 'running', 'artisan'),
  fixedRule(/^php\s+-S(?![\w-])/, 'running', { tool: 'php' }),

  fixedRule(/^phpcs(?![\w-])/, 'linting', { tool: 'phpcs' }),
  fixedRule(/^phpcbf(?![\w-])/, 'linting', { tool: 'phpcbf' }),
  fixedRule(/^phpstan(?![\w-])/, 'linting', { tool: 'phpstan' }),
  fixedRule(/^psalm(?![\w-])/, 'linting', { tool: 'psalm' }),
  fixedRule(/^pint(?![\w-])/, 'linting', { tool: 'pint' }),
]
