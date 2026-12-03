// Java command rules (WOR-170); see `index.ts` for the order the languages are tried in. Pure.
import type { Rule } from '../rule'
import { fixedRule, subcommandRule } from './helpers'

const GRADLE = '(?:(?:\\.?\\/)?gradlew|gradle)'

export const JAVA_RULES: Rule[] = [
  fixedRule(new RegExp(`^${GRADLE}\\s+dependencies\\b`), 'dependencies', { tool: 'gradle' }),
  subcommandRule(new RegExp(`^${GRADLE}\\s+(?:clean\\s+)?(build|assemble|jar|war)\\b`), 'building', 'gradle'),
  subcommandRule(new RegExp(`^${GRADLE}\\s+(?:clean\\s+)?(test|check)\\b`), 'testing', 'gradle'),
  subcommandRule(new RegExp(`^${GRADLE}\\s+(bootRun|run)\\b`), 'running', 'gradle'),
  fixedRule(new RegExp(`^${GRADLE}\\s+clean\\b`), 'files', { tool: 'gradle', subcommand: 'clean' }),

  subcommandRule(/^mvn\s+(?:clean\s+)?(test|verify)\b/, 'testing', 'mvn'),
  subcommandRule(/^mvn\s+(spring-boot:run|quarkus:dev)\b/, 'running', 'maven'),
  subcommandRule(/^mvn\s+(flyway:(?:migrate|repair|info))\b/, 'building', 'flyway'),
  subcommandRule(/^mvn\s+(liquibase:(?:update|rollback))\b/, 'building', 'liquibase'),
  fixedRule(/^java\s+-(?:jar|cp)\b/, 'running', { tool: 'java' }),

  fixedRule(/^checkstyle\b/, 'linting', { tool: 'checkstyle' }),
  fixedRule(/^spotbugs\b/, 'linting', { tool: 'spotbugs' }),
]
