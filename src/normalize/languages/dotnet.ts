// .NET command rules (WOR-170); see `index.ts` for the order the languages are tried in. Pure.
import type { Rule } from '../rule'
import { explicitDependencyRule, fixedRule, subcommandRule } from './helpers'

export const DOTNET_RULES: Rule[] = [
  fixedRule(/^dotnet\s+restore(?![\w-])/, 'dependencies', { tool: 'dotnet', subcommand: 'restore' }),
  explicitDependencyRule(/^dotnet\s+add\s+(?:\S+\s+)?package(?![\w-])/, 'dotnet', ['package'], {
    subcommand: 'add package',
  }),
  explicitDependencyRule(/^dotnet\s+remove\s+(?:\S+\s+)?package(?![\w-])/, 'dotnet', ['package'], {
    action: 'remove',
    subcommand: 'remove package',
  }),
  subcommandRule(/^dotnet\s+(tool\s+(?:install|update))(?![\w-])/, 'dependencies', 'dotnet'),
  fixedRule(/^nuget\s+install(?![\w-])/, 'dependencies', { tool: 'nuget' }),

  subcommandRule(/^dotnet\s+(build|new)(?![\w-])/, 'building', 'dotnet'),
  subcommandRule(/^dotnet\s+ef\s+(migrations\s+(?:add|remove)|database\s+update)(?![\w-])/, 'building', 'ef'),
  fixedRule(/^dotnet\s+publish(?![\w-])/, 'releasing', { tool: 'dotnet', subcommand: 'publish' }),
  fixedRule(/^dotnet\s+test(?![\w-])/, 'testing', { tool: 'dotnet', subcommand: 'test' }),
  subcommandRule(/^dotnet\s+(run|watch)(?![\w-])/, 'running', 'dotnet'),
  fixedRule(/^dotnet\s+format(?![\w-])/, 'linting', { tool: 'dotnet', subcommand: 'format' }),
]
