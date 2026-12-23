import { describe, it, expect } from 'vitest'
import { attributeCommand } from '../../src/capture/attribution'
import type { ProjectRecord } from '../../src/db/dimensions'

const HOME = '/Users/dev'
const record = (name: string): ProjectRecord => ({
  identity: `remote:github.com/acme/${name}`,
  kind: 'remote',
  name,
  root: `/Users/dev/${name}`,
})
const API = record('api')
const WEB = record('web')
const REPOS: Record<string, ProjectRecord> = { '/Users/dev/api': API, '/Users/dev/web': WEB }

function attribute(command: string, excluded: string[] = []) {
  return attributeCommand({
    command,
    home: HOME,
    projectAt: (directory) => REPOS[directory] ?? null,
    isExcludedFolder: (directory) => excluded.includes(directory),
    platform: 'linux',
  })
}

describe('attributeCommand', () => {
  it('names the project of the one repo the command ran in', () => {
    expect(attribute('cd /Users/dev/api && npm test')).toEqual({ kind: 'project', project: API })
    expect(attribute('git -C /Users/dev/web status')).toEqual({ kind: 'project', project: WEB })
    expect(attribute('cd ~/api && npm test')).toEqual({ kind: 'project', project: API })
  })

  it('counts a repo once however many times the command goes into it', () => {
    expect(attribute('cd /Users/dev/api && make && cd /Users/dev/api && make')).toEqual({
      kind: 'project',
      project: API,
    })
  })

  it('ignores a folder in no repo beside a repo', () => {
    expect(attribute('cd /Users/dev/api && make && cd /tmp && ls')).toEqual({ kind: 'project', project: API })
  })

  it('names none for a command that stays where it is, or ends in no repo', () => {
    expect(attribute('npm test')).toEqual({ kind: 'none' })
    expect(attribute('cd /tmp && ls')).toEqual({ kind: 'none' })
  })

  it('names none when two repos are named, or a change of folder cannot be followed', () => {
    expect(attribute('cd /Users/dev/api && make && cd /Users/dev/web && make')).toEqual({ kind: 'none' })
    expect(attribute('cd $REPO && npm test')).toEqual({ kind: 'none' })
    expect(attribute('cd api && npm test')).toEqual({ kind: 'none' })
  })

  it('drops the event when a folder it ran in is excluded from capture', () => {
    expect(attribute('cd /Users/dev/api && npm test', ['/Users/dev/api'])).toEqual({ kind: 'excluded' })
    expect(attribute('cd /Users/dev/secret && cd /Users/dev/api && make', ['/Users/dev/secret'])).toEqual({
      kind: 'excluded',
    })
  })
})

describe('attributeCommand and the dialect', () => {
  const project = { identity: 'remote:github.com/acme/api' } as ProjectRecord
  const input = {
    command: 'cd /work/api && npm test',
    home: '/home/dev',
    projectAt: () => project,
    isExcludedFolder: () => false,
  }

  it('follows the folders of a POSIX command', () => {
    expect(attributeCommand(input)).toEqual({ kind: 'project', project })
  })

  it('leads none from a PowerShell command, whose folders are not read yet', () => {
    expect(attributeCommand({ ...input, dialect: 'pwsh' })).toEqual({ kind: 'none' })
  })
})
