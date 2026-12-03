// Rust command rules (WOR-170); see `index.ts` for the order the languages are tried in. Pure.
import type { Rule } from '../rule'
import { fixedRule, subcommandRule } from './helpers'

export const RUST_RULES: Rule[] = [
  fixedRule(/^cargo\s+update\b/, 'dependencies', { tool: 'cargo' }),
  fixedRule(/^rustup\s+(?:update|target\s+add|component\s+add|toolchain\s+install)\b/, 'dependencies', {
    tool: 'rustup',
  }),
  subcommandRule(/^cargo\s+(check|doc)\b/, 'building', 'cargo'),
  fixedRule(/^cross\s+build\b/, 'building', { tool: 'cross' }),
  fixedRule(/^cross\s+test\b/, 'testing', { tool: 'cross' }),
  fixedRule(/^cargo\s+run\b/, 'running', { tool: 'cargo', subcommand: 'run' }),
  fixedRule(/^cargo\s+clippy\b/, 'linting', { tool: 'clippy' }),
  fixedRule(/^(?:cargo\s+fmt|rustfmt)\b/, 'linting', { tool: 'rustfmt' }),
  fixedRule(/^cargo\s+clean\b/, 'files', { tool: 'cargo', subcommand: 'clean' }),
]
