import fs from 'fs'
import os from 'os'
import path from 'path'

// Git reads `os.devNull` as a config file, and on Windows that is `\\.\nul`, which git cannot open ("unable to access").
// An empty file is the same "no user config" on every system.
let emptyConfigPath: string | null = null

function emptyGitConfig(): string {
  if (emptyConfigPath) return emptyConfigPath
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'workscribe-git-config-'))
  emptyConfigPath = path.join(folder, 'config')
  fs.writeFileSync(emptyConfigPath, '')
  process.on('exit', () => fs.rmSync(folder, { recursive: true, force: true }))
  return emptyConfigPath
}

/** The environment variables that make a test's git ignore the user's and the system's configuration. */
export function isolatedGitEnv(): { GIT_CONFIG_GLOBAL: string; GIT_CONFIG_NOSYSTEM: string } {
  return { GIT_CONFIG_GLOBAL: emptyGitConfig(), GIT_CONFIG_NOSYSTEM: '1' }
}
