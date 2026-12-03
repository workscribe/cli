// Rust command rules (WOR-170); see `index.ts` for the order the languages are tried in. Pure.
import type { Rule } from '../rule'
import { fixedRule, subcommandRule } from './helpers'

export const RUST_RULES: Rule[] = [
  fixedRule(/^cargo\s+update(?![\w-])/, 'dependencies', { tool: 'cargo' }),
  fixedRule(/^rustup\s+(?:update|target\s+add|component\s+add|toolchain\s+install)(?![\w-])/, 'dependencies', {
    tool: 'rustup',
  }),
  subcommandRule(/^cargo\s+(check|doc)(?![\w-])/, 'building', 'cargo'),
  fixedRule(/^cross\s+build(?![\w-])/, 'building', { tool: 'cross' }),
  fixedRule(/^cross\s+test(?![\w-])/, 'testing', { tool: 'cross' }),
  fixedRule(/^cargo\s+run(?![\w-])/, 'running', { tool: 'cargo', subcommand: 'run' }),
  fixedRule(/^cargo\s+clippy(?![\w-])/, 'linting', { tool: 'clippy' }),
  fixedRule(/^(?:cargo\s+fmt|rustfmt)(?![\w-])/, 'linting', { tool: 'rustfmt' }),
  fixedRule(/^cargo\s+clean(?![\w-])/, 'files', { tool: 'cargo', subcommand: 'clean' }),
]
