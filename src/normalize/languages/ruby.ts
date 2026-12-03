// Ruby command rules (WOR-170); see `index.ts` for the order the languages are tried in. Pure.
import type { Rule } from '../rule'
import { explicitDependencyRule, fixedRule, subcommandRule, wrapped } from './helpers'

export const RUBY_RULES: Rule[] = [
  fixedRule(/^bundle\s+(?:install|update)(?![\w-])/, 'dependencies', { tool: 'bundler' }),
  explicitDependencyRule(/^bundle\s+add(?![\w-])/, 'bundler', ['add']),
  explicitDependencyRule(/^bundle\s+remove(?![\w-])/, 'bundler', ['remove'], { action: 'remove' }),
  explicitDependencyRule(/^gem\s+install(?![\w-])/, 'gem', ['install'], { ignoredOptions: /\s-v\s+\S+/g }),
  fixedRule(/^gem\s+update(?![\w-])/, 'dependencies', { tool: 'gem' }),

  fixedRule(wrapped('rspec(?![\\w-])'), 'testing', { tool: 'rspec' }),

  subcommandRule(
    wrapped('rails\\s+db:(migrate|rollback|seed|create|drop|reset|schema:load)(?![\\w-])'),
    'building',
    'rails'
  ),
  fixedRule(wrapped('rails\\s+(?:generate|g)(?![\\w-])'), 'building', { tool: 'rails', subcommand: 'generate' }),
  subcommandRule(wrapped('rake\\s+db:(migrate|rollback|seed|create|drop|reset)(?![\\w-])'), 'building', 'rake'),
  fixedRule(wrapped('rake(?![\\w-])'), 'building', { tool: 'rake' }),

  fixedRule(wrapped('rails\\s+(?:server|s)(?![\\w-])'), 'running', { tool: 'rails', subcommand: 'server' }),
  fixedRule(wrapped('rails\\s+(?:console|c)(?![\\w-])'), 'running', { tool: 'rails', subcommand: 'console' }),
  fixedRule(wrapped('rails\\s+routes(?![\\w-])'), 'exploring', { tool: 'rails', subcommand: 'routes' }),

  fixedRule(wrapped('rubocop(?![\\w-])'), 'linting', { tool: 'rubocop' }),
  fixedRule(wrapped('standardrb(?![\\w-])'), 'linting', { tool: 'standardrb' }),
  fixedRule(wrapped('(?:sorbet|srb\\s+tc)(?![\\w-])'), 'linting', { tool: 'sorbet' }),
  fixedRule(wrapped('steep\\s+check(?![\\w-])'), 'linting', { tool: 'steep' }),

  // Anything else run through bundler is a run
  fixedRule(/^bundle\s+exec(?![\w-])/, 'running', { tool: 'bundler' }),
]
