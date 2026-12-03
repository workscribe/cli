// Java command rules (WOR-170); see `index.ts` for the order the languages are tried in. Pure.
import type { Rule } from '../rule'
import { fixedRule, subcommandRule } from './helpers'

const GRADLE = '(?:(?:\\.?\\/)?gradlew|gradle)'

export const JAVA_RULES: Rule[] = [
  fixedRule(new RegExp(`^${GRADLE}\\s+dependencies(?![\\w-])`), 'dependencies', { tool: 'gradle' }),
  subcommandRule(new RegExp(`^${GRADLE}\\s+(?:clean\\s+)?(build|assemble|jar|war)(?![\\w-])`), 'building', 'gradle'),
  subcommandRule(new RegExp(`^${GRADLE}\\s+(?:clean\\s+)?(test|check)(?![\\w-])`), 'testing', 'gradle'),
  subcommandRule(new RegExp(`^${GRADLE}\\s+(bootRun|run)(?![\\w-])`), 'running', 'gradle'),
  fixedRule(new RegExp(`^${GRADLE}\\s+clean(?![\\w-])`), 'files', { tool: 'gradle', subcommand: 'clean' }),

  subcommandRule(/^mvn\s+(?:clean\s+)?(test|verify)(?![\w-])/, 'testing', 'mvn'),
  subcommandRule(/^mvn\s+(spring-boot:run|quarkus:dev)(?![\w-])/, 'running', 'maven'),
  subcommandRule(/^mvn\s+flyway:(migrate|repair|info)(?![\w-])/, 'building', 'flyway'),
  subcommandRule(/^mvn\s+liquibase:(update|rollback)(?![\w-])/, 'building', 'liquibase'),
  fixedRule(/^java\s+-(?:jar|cp)(?![\w-])/, 'running', { tool: 'java' }),

  fixedRule(/^checkstyle(?![\w-])/, 'linting', { tool: 'checkstyle' }),
  fixedRule(/^spotbugs(?![\w-])/, 'linting', { tool: 'spotbugs' }),
]
