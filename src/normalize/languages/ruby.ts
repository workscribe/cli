// Ruby command rules (WOR-170); see `index.ts` for the order the languages are tried in. Pure.
import type { Rule } from '../rule'
import { explicitDependencyRule, fixedRule, subcommandRule, wrapped } from './helpers'

export const RUBY_RULES: Rule[] = [
  fixedRule(/^bundle\s+(?:install|update)\b/, 'dependencies', { tool: 'bundler' }),
  explicitDependencyRule(/^bundle\s+add\b/, 'bundler', ['add']),
  explicitDependencyRule(/^bundle\s+remove\b/, 'bundler', ['remove'], { action: 'remove' }),
  explicitDependencyRule(/^gem\s+install\b/, 'gem', ['install']),
  fixedRule(/^gem\s+update\b/, 'dependencies', { tool: 'gem' }),

  fixedRule(wrapped('rspec\\b'), 'testing', { tool: 'rspec' }),

  subcommandRule(wrapped('rails\\s+db:(migrate|rollback|seed|create|drop|reset|schema:load)\\b'), 'building', 'rails'),
  fixedRule(wrapped('rails\\s+(?:generate|g)\\b'), 'building', { tool: 'rails', subcommand: 'generate' }),
  subcommandRule(wrapped('rake\\s+db:(migrate|rollback|seed|create|drop|reset)\\b'), 'building', 'rake'),
  fixedRule(wrapped('rake\\b'), 'building', { tool: 'rake' }),

  fixedRule(wrapped('rails\\s+(?:server|s)\\b'), 'running', { tool: 'rails', subcommand: 'server' }),
  fixedRule(wrapped('rails\\s+(?:console|c)\\b'), 'running', { tool: 'rails', subcommand: 'console' }),
  fixedRule(wrapped('rails\\s+routes\\b'), 'exploring', { tool: 'rails', subcommand: 'routes' }),

  fixedRule(wrapped('rubocop\\b'), 'linting', { tool: 'rubocop' }),
  fixedRule(wrapped('standardrb\\b'), 'linting', { tool: 'standardrb' }),
  fixedRule(wrapped('(?:sorbet|srb\\s+tc)\\b'), 'linting', { tool: 'sorbet' }),
  fixedRule(wrapped('steep\\s+check\\b'), 'linting', { tool: 'steep' }),

  // Anything else run through bundler is a run
  fixedRule(/^bundle\s+exec\b/, 'running', { tool: 'bundler' }),
]
