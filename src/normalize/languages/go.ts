// Go command rules (WOR-170); see `index.ts` for the order the languages are tried in. Pure.
import type { Rule } from '../rule'
import { fixedRule, subcommandRule } from './helpers'

export const GO_RULES: Rule[] = [
  subcommandRule(/^go\s+mod\s+(tidy|download|vendor)\b/, 'dependencies', 'go', 'mod '),
  fixedRule(/^go\s+install\b/, 'dependencies', { tool: 'go', subcommand: 'install' }),
  fixedRule(/^go\s+generate\b/, 'building', { tool: 'go', subcommand: 'generate' }),
  fixedRule(/^go\s+run\b/, 'running', { tool: 'go', subcommand: 'run' }),
  fixedRule(/^air\b/, 'running', { tool: 'air' }),
  fixedRule(/^go\s+vet\b/, 'linting', { tool: 'go', subcommand: 'vet' }),
  fixedRule(/^gofmt\b/, 'linting', { tool: 'gofmt' }),
  fixedRule(/^goimports\b/, 'linting', { tool: 'goimports' }),
  fixedRule(/^golangci-lint\b/, 'linting', { tool: 'golangci-lint' }),
  fixedRule(/^staticcheck\b/, 'linting', { tool: 'staticcheck' }),
  fixedRule(/^revive\b/, 'linting', { tool: 'revive' }),
]
