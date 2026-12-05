import { describe, it, expect } from 'vitest'
import { scriptInvocationOf } from '../../../src/normalize/project-scripts/invocation'
import { simpleCommandOf } from '../../../src/capture/command-steps'

describe('scriptInvocationOf', () => {
  describe('the script a command runs', () => {
    it.each([
      ['npm run lint', 'npm', 'lint'],
      ['npm run-script typecheck', 'npm', 'typecheck'],
      ['npm run test:e2e', 'npm', 'test:e2e'],
      ['npm run lint -- --fix', 'npm', 'lint'],
      ['npm run lint --fix', 'npm', 'lint'],
      ['npm run -s lint', 'npm', 'lint'],
      ['npm run --silent lint', 'npm', 'lint'],
      ['npm run lint --if-present', 'npm', 'lint'],
      ['pnpm run lint', 'pnpm', 'lint'],
      ['pnpm lint', 'pnpm', 'lint'],
      ['pnpm run -s typecheck', 'pnpm', 'typecheck'],
      ['yarn run lint', 'yarn', 'lint'],
      ['yarn lint', 'yarn', 'lint'],
      ['yarn lint src', 'yarn', 'lint'],
      ['yarn test:unit --watch', 'yarn', 'test:unit'],
      ['bun run lint', 'bun', 'lint'],
      ['bun run typecheck', 'bun', 'typecheck'],
      ['npm run "lint"', 'npm', 'lint'],
      ["yarn 'lint'", 'yarn', 'lint'],
    ])('reads %s as %s running %s', (command, manager, script) => {
      expect(scriptInvocationOf(command)).toEqual({ manager, script })
    })

    it('reads past an environment variable in front of the command', () => {
      expect(scriptInvocationOf('CI=1 NODE_ENV=test npm run lint')).toEqual({ manager: 'npm', script: 'lint' })
    })

    it('reads the simple command of a step with an environment prefix and a redirection', () => {
      const command = simpleCommandOf('CI=1 npm run lint 2>&1 | tail -5')

      expect(scriptInvocationOf(command)).toEqual({ manager: 'npm', script: 'lint' })
    })
  })

  it('reads yarn deploy as a script, since only pnpm has a deploy command', () => {
    expect(scriptInvocationOf('yarn deploy')).toEqual({ manager: 'yarn', script: 'deploy' })
  })

  describe('a command of the manager that is not a script', () => {
    it.each([
      ['npm install'],
      ['npm test'],
      ['npm publish'],
      ['npm ci'],
      ['npm exec eslint'],
      ['npm run'],
      ['npm'],
      ['yarn'],
      ['yarn install'],
      ['yarn add zod'],
      ['yarn dlx create-app'],
      ['yarn workspace web lint'],
      ['yarn --version'],
      ['pnpm install'],
      ['pnpm add zod'],
      ['pnpm exec tsc'],
      ['pnpm dlx x'],
      ['pnpm store prune'],
      ['bun lint'],
      ['bun install'],
      ['bun run'],
      ['bun test'],
      ['pnpm deploy'],
      ['yarn npm audit'],
      ['pnpm approve-builds'],
    ])('reads %s as no script', (command) => {
      expect(scriptInvocationOf(command)).toBeNull()
    })
  })

  describe('a command that may be about another project', () => {
    it.each([
      ['npm run lint --prefix api'],
      ['pnpm lint -Fweb'],
      ['pnpm lint -Cweb'],
      ['pnpm lint -wweb'],
      ['npm run lint --prefix=api'],
      ['npm --prefix api run lint'],
      ['npm run lint -w web'],
      ['npm run lint --workspace=web'],
      ['npm run lint --workspaces'],
      ['npm run lint -ws'],
      ['pnpm -F web lint'],
      ['pnpm --filter web run lint'],
      ['pnpm --filter=web lint'],
      ['pnpm -r run lint'],
      ['pnpm -r lint'],
      ['pnpm --recursive lint'],
      ['pnpm -C packages/web lint'],
      ['pnpm --dir web lint'],
      ['pnpm -w lint'],
      ['yarn --cwd web lint'],
      ['yarn lint --cwd web'],
    ])('reads %s as no script, as it would run in another folder', (command) => {
      expect(scriptInvocationOf(command)).toBeNull()
    })

    it('reads an option after `--` as an argument of the script, not of the manager', () => {
      expect(scriptInvocationOf('npm run lint -- -w')).toEqual({ manager: 'npm', script: 'lint' })
    })
  })

  describe('what is not read at all', () => {
    it.each([
      ['npx eslint .'],
      ['npm.cmd run lint'],
      ['node scripts/lint.js'],
      ['cargo run lint'],
      ['make lint'],
      ['just lint'],
      ['eslint .'],
      ['git status'],
      [''],
      ['   '],
    ])('reads %s as no script', (command) => {
      expect(scriptInvocationOf(command)).toBeNull()
    })

    it.each([
      ['npm run $SCRIPT'],
      ['npm run "$(echo lint)"'],
      ['npm run `echo lint`'],
      ['npm run ./scripts/lint'],
      ['npm run -x lint'],
    ])(
      'reads %s as no script, since the name is an expansion, a path, or follows an option we do not know',
      (command) => {
        expect(scriptInvocationOf(command)).toBeNull()
      }
    )
  })
})
