// Go command rules (WOR-170); see `index.ts` for the order the languages are tried in. Pure.
import type { Rule } from '../rule'
import { fixedRule, subcommandRule } from './helpers'

export const GO_RULES: Rule[] = [
  subcommandRule(/^go\s+mod\s+(tidy|download|vendor)(?![\w-])/, 'dependencies', 'go', 'mod '),
  fixedRule(/^go\s+install(?![\w-])/, 'dependencies', { tool: 'go', subcommand: 'install' }),
  fixedRule(/^go\s+generate(?![\w-])/, 'building', { tool: 'go', subcommand: 'generate' }),
  fixedRule(/^go\s+run(?![\w-])/, 'running', { tool: 'go', subcommand: 'run' }),
  fixedRule(/^air(?![\w-])/, 'running', { tool: 'air' }),
  fixedRule(/^go\s+vet(?![\w-])/, 'linting', { tool: 'go', subcommand: 'vet' }),
  fixedRule(/^gofmt(?![\w-])/, 'linting', { tool: 'gofmt' }),
  fixedRule(/^goimports(?![\w-])/, 'linting', { tool: 'goimports' }),
  fixedRule(/^golangci-lint(?![\w-])/, 'linting', { tool: 'golangci-lint' }),
  fixedRule(/^staticcheck(?![\w-])/, 'linting', { tool: 'staticcheck' }),
  fixedRule(/^revive(?![\w-])/, 'linting', { tool: 'revive' }),
]
