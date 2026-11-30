import { describe, it, expect, vi, onTestFinished } from 'vitest'

vi.mock('../../src/skills/notice-told', () => ({
  readToldVersion: vi.fn(),
  rememberToldVersion: vi.fn(),
}))

import fs from 'fs'
import os from 'os'
import path from 'path'
import { installSkill } from '../../src/skills/installer'
import { MARKER_FILE } from '../../src/skills/agents'
import { readToldVersion, rememberToldVersion } from '../../src/skills/notice-told'
import { outdatedSkills, skillNoticeFor, showOutdatedSkillNotice } from '../../src/skills/outdated-notice'

function makeFolder(): string {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'workscribe-skill-notice-'))
  onTestFinished(() => fs.rmSync(folder, { recursive: true, force: true }))
  return folder
}

/** A home folder with the skill installed, at the given version, in each of the skills folders named. */
function homeWithSkill(version: string, skillsFolders: string[]): string {
  const homeDir = makeFolder()
  const sourceDir = path.join(makeFolder(), 'workscribe')
  fs.mkdirSync(sourceDir)
  fs.writeFileSync(path.join(sourceDir, 'SKILL.md'), '# skill')
  for (const skillsFolder of skillsFolders) {
    installSkill({ sourceDir, skillsFolder: path.join(homeDir, skillsFolder), version })
  }
  return homeDir
}

describe('outdatedSkills', () => {
  it('finds a skill installed by an older version, and the version it is at', () => {
    const homeDir = homeWithSkill('3.7.0', ['.claude/skills'])

    expect(outdatedSkills(homeDir, '3.8.0')).toEqual([{ agentNames: 'Claude Code', installedVersion: '3.7.0' }])
  })

  it('finds nothing when the skill is current, or not installed', () => {
    expect(outdatedSkills(homeWithSkill('3.8.0', ['.claude/skills']), '3.8.0')).toEqual([])
    expect(outdatedSkills(makeFolder(), '3.8.0')).toEqual([])
  })

  it('leaves alone a `workscribe` skill folder that Workscribe did not install', () => {
    const homeDir = homeWithSkill('3.7.0', ['.claude/skills'])
    fs.rmSync(path.join(homeDir, '.claude/skills/workscribe', MARKER_FILE))

    expect(outdatedSkills(homeDir, '3.8.0')).toEqual([])
  })

  it('leaves alone a skill that a newer CLI installed, since installing would swap in an older one', () => {
    const homeDir = homeWithSkill('3.9.0', ['.claude/skills'])

    expect(outdatedSkills(homeDir, '3.8.0')).toEqual([])
  })

  it('names the agents that share a skills folder together', () => {
    const homeDir = homeWithSkill('3.7.0', ['.agents/skills'])

    expect(outdatedSkills(homeDir, '3.8.0')).toEqual([
      { agentNames: 'Codex and GitHub Copilot', installedVersion: '3.7.0' },
    ])
  })
})

describe('skillNoticeFor', () => {
  it('says which skill is out of date, by how far, and what to run', () => {
    const homeDir = homeWithSkill('3.7.0', ['.claude/skills'])

    expect(skillNoticeFor({ homeDir, version: '3.8.0', toldVersion: null })).toBe(
      '\n  Your Workscribe skill for Claude Code is out of date (3.7.0; this CLI is 3.8.0).\n  Run: workscribe skill install\n\n'
    )
  })

  it('has nothing to say when no skill is out of date', () => {
    expect(skillNoticeFor({ homeDir: makeFolder(), version: '3.8.0', toldVersion: null })).toBeNull()
  })

  it('has nothing more to say after telling the user for this version', () => {
    const homeDir = homeWithSkill('3.7.0', ['.claude/skills'])

    expect(skillNoticeFor({ homeDir, version: '3.8.0', toldVersion: '3.8.0' })).toBeNull()
  })

  it('says it again once a newer version is out', () => {
    const homeDir = homeWithSkill('3.7.0', ['.claude/skills'])

    expect(skillNoticeFor({ homeDir, version: '3.9.0', toldVersion: '3.8.0' })).toContain('this CLI is 3.9.0')
  })
})

describe('showOutdatedSkillNotice', () => {
  it('prints the notice to stderr and remembers the version it told', () => {
    const homeDir = homeWithSkill('3.7.0', ['.claude/skills'])
    const homeSpy = vi.spyOn(os, 'homedir').mockReturnValue(homeDir)
    onTestFinished(() => homeSpy.mockRestore())
    const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true)
    onTestFinished(() => stderr.mockRestore())

    showOutdatedSkillNotice('3.8.0')

    expect(stderr).toHaveBeenCalledWith(expect.stringContaining('out of date (3.7.0; this CLI is 3.8.0)'))
    expect(rememberToldVersion).toHaveBeenCalledWith('3.8.0')
  })

  it('prints nothing and remembers nothing when it has already told the user', () => {
    const homeDir = homeWithSkill('3.7.0', ['.claude/skills'])
    const homeSpy = vi.spyOn(os, 'homedir').mockReturnValue(homeDir)
    onTestFinished(() => homeSpy.mockRestore())
    vi.mocked(readToldVersion).mockReturnValue('3.8.0')
    const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true)
    onTestFinished(() => stderr.mockRestore())

    showOutdatedSkillNotice('3.8.0')

    expect(stderr).not.toHaveBeenCalled()
    expect(rememberToldVersion).not.toHaveBeenCalled()
  })
})
