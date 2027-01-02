export type VersionManager = 'nvm' | 'volta' | 'fnm' | 'mise' | 'asdf' | 'nodenv'

export function detectVersionManager(): VersionManager | null {
  if (process.env.NVM_DIR || process.env.NVM_HOME || process.env.NVM_SYMLINK) return 'nvm'
  if (process.env.VOLTA_HOME) return 'volta'
  if (process.env.FNM_DIR) return 'fnm'
  if (process.env.MISE_DATA_DIR || process.env.MISE_SHELL) return 'mise'
  if (process.env.ASDF_DIR || process.env.ASDF_DATA_DIR) return 'asdf'
  if (process.env.NODENV_ROOT) return 'nodenv'
  return null
}

// Each manager's upgrade, as steps to run in order
const UPGRADE_STEPS: Record<VersionManager, string[]> = {
  nvm: ['nvm install 22', 'nvm use 22'],
  volta: ['volta install node@22'],
  fnm: ['fnm install 22', 'fnm use 22'],
  mise: ['mise use --global node@22'],
  asdf: ['asdf install nodejs 22', 'asdf global nodejs 22'],
  nodenv: ['nodenv install 22', 'nodenv global 22'],
}

/** The steps on one line: Windows PowerShell 5.1 has no `&&`, and `;` works in every shell there. */
export function upgradeCommand(manager: VersionManager, platform: NodeJS.Platform = process.platform): string {
  return UPGRADE_STEPS[manager].join(platform === 'win32' ? '; ' : ' && ')
}

// The first minor of each line where `node:sqlite` needs no `--experimental-sqlite`; every line from 24 has it
const SQLITE_UNFLAGGED_MINOR: Readonly<Record<number, number>> = { 22: 13, 23: 4 }
const FIRST_MAJOR_ALWAYS_SUPPORTED = 24

function hasSqlite(major: number, minor: number): boolean {
  if (major >= FIRST_MAJOR_ALWAYS_SUPPORTED) return true
  const firstMinor = SQLITE_UNFLAGGED_MINOR[major]
  return firstMinor !== undefined && minor >= firstMinor
}

export function assertNodeVersion(nodeVersion: string, platform: NodeJS.Platform = process.platform): void {
  const [major, minor] = nodeVersion.split('.').map(Number)
  if (!hasSqlite(major, minor)) {
    const manager = detectVersionManager()
    const upgradeHint = manager
      ? `Upgrade with ${manager}:\n  ${upgradeCommand(manager, platform)}`
      : 'Download the latest version from https://nodejs.org'
    const onTwentyThree = major === 23 ? ' (23.4 or later on Node 23)' : ''
    process.stderr.write(
      `workscribe requires Node.js 22.13 or later${onTwentyThree} (you have v${nodeVersion}).\n\n${upgradeHint}\n`
    )
    process.exit(1)
  }
}
