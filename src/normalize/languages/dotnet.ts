// .NET command rules (WOR-170); see `index.ts` for the order the languages are tried in. Pure.
import type { Rule } from '../rule'
import { explicitDependencyRule, fixedRule, subcommandRule } from './helpers'

export const DOTNET_RULES: Rule[] = [
  fixedRule(/^dotnet\s+restore\b/, 'dependencies', { tool: 'dotnet', subcommand: 'restore' }),
  explicitDependencyRule(/^dotnet\s+add\s+(?:\S+\s+)?package\b/, 'dotnet', ['package'], { subcommand: 'add package' }),
  explicitDependencyRule(/^dotnet\s+remove\s+(?:\S+\s+)?package\b/, 'dotnet', ['package'], {
    action: 'remove',
    subcommand: 'remove package',
  }),
  subcommandRule(/^dotnet\s+(tool\s+(?:install|update))\b/, 'dependencies', 'dotnet'),
  fixedRule(/^nuget\s+install\b/, 'dependencies', { tool: 'nuget' }),

  subcommandRule(/^dotnet\s+(build|new)\b/, 'building', 'dotnet'),
  subcommandRule(/^dotnet\s+ef\s+(migrations\s+(?:add|remove)|database\s+update)\b/, 'building', 'ef'),
  fixedRule(/^dotnet\s+publish\b/, 'releasing', { tool: 'dotnet', subcommand: 'publish' }),
  fixedRule(/^dotnet\s+test\b/, 'testing', { tool: 'dotnet', subcommand: 'test' }),
  subcommandRule(/^dotnet\s+(run|watch)\b/, 'running', 'dotnet'),
  fixedRule(/^dotnet\s+format\b/, 'linting', { tool: 'dotnet', subcommand: 'format' }),
]
