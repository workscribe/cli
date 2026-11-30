import os from 'os'
import path from 'path'
import { SKILL_AGENTS } from './agents'
import { readInstallState } from './installer'
import { groupBySkillsFolder, joinAgentNames } from './state'
import { readToldVersion, rememberToldVersion } from './notice-told'
import { isNewer } from '../utils/version'

// A CLI update never refreshes an installed skill (only `workscribe skill install` does), so after one the first
// command people type says so — once per CLI version.

export interface OutdatedSkill {
  /** The agents that read this skills folder: "Claude Code", or "Codex and GitHub Copilot" when they share one. */
  agentNames: string
  installedVersion: string
}

/**
 * The skills Workscribe installed that an older version installed. One that a newer CLI installed (after a downgrade, or
 * `npx` of an older CLI) is left alone: `skill install` would swap in an older skill. Reads one marker per skills folder.
 */
export function outdatedSkills(homeDir: string, version: string): OutdatedSkill[] {
  return groupBySkillsFolder(SKILL_AGENTS).flatMap((group) => {
    const state = readInstallState(path.join(homeDir, group.skillsFolder), version)
    return state.kind === 'outdated' && isNewer(version, state.version)
      ? [{ agentNames: joinAgentNames(group.agents), installedVersion: state.version }]
      : []
  })
}

/** The notice for this version, or null when no skill is out of date or the user was already told for this version. */
export function skillNoticeFor(input: { homeDir: string; version: string; toldVersion: string | null }): string | null {
  if (input.toldVersion === input.version) return null
  const outdated = outdatedSkills(input.homeDir, input.version)
  if (outdated.length === 0) return null
  const lines = outdated.map(
    (skill) =>
      `  Your Workscribe skill for ${skill.agentNames} is out of date (${skill.installedVersion}; this CLI is ${input.version}).`
  )
  return `\n${lines.join('\n')}\n  Run: workscribe skill install\n\n`
}

/** Prints the notice to stderr if there is one, and remembers that this version has told the user. */
export function showOutdatedSkillNotice(version: string): void {
  const notice = skillNoticeFor({ homeDir: os.homedir(), version, toldVersion: readToldVersion() })
  if (notice === null) return
  process.stderr.write(notice)
  rememberToldVersion(version)
}
