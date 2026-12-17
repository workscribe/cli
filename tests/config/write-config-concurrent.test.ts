import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { spawn } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { fileURLToPath } from 'url'

// Real processes, started to write together: the file a spooling shell reads must say what the config on disk says, not
// what the last process to finish its own write happened to publish (WOR-235 review). The race is probabilistic, so
// each round starts the processes at the same instant and the test runs several rounds.
const FIXTURE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'save-excluded-folder.ts')
const PROCESSES = 6
const ROUNDS = 5
const START_DELAY_MS = 1500

let home: string

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'write-config-concurrent-'))
})

afterEach(() => {
  fs.rmSync(home, { recursive: true, force: true })
})

function environmentOf(): NodeJS.ProcessEnv {
  return {
    ...process.env,
    HOME: home,
    USERPROFILE: home,
    XDG_CONFIG_HOME: path.join(home, 'config'),
    XDG_DATA_HOME: path.join(home, 'data'),
    XDG_STATE_HOME: path.join(home, 'state'),
    LOCALAPPDATA: path.join(home, 'local'),
    APPDATA: path.join(home, 'roaming'),
  }
}

function runTogether(folders: string[]): Promise<void> {
  const startAt = String(Date.now() + START_DELAY_MS)
  return Promise.all(
    folders.map(
      (folder) =>
        new Promise<void>((resolve, reject) => {
          const child = spawn(process.execPath, ['--import', 'tsx', FIXTURE, folder, startAt], {
            env: environmentOf(),
            stdio: ['ignore', 'ignore', 'pipe'],
          })
          let errors = ''
          child.stderr.on('data', (chunk) => (errors += chunk))
          child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`exit ${code}: ${errors}`))))
        })
    )
  ).then(() => undefined)
}

function findFile(root: string, name: string): string | null {
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    const full = path.join(root, entry.name)
    if (entry.isDirectory()) {
      const found = findFile(full, name)
      if (found) return found
    } else if (entry.name === name) return full
  }
  return null
}

describe('writeConfig with several writers at once', () => {
  it('always leaves capture-filters.json equal to capture.excludePaths', async () => {
    for (let round = 0; round < ROUNDS; round++) {
      const folders = Array.from({ length: PROCESSES }, (_, index) => `/work/round-${round}/client-${index}`)
      await runTogether(folders)

      const configFile = findFile(home, 'config.json')
      const filtersFile = findFile(home, 'capture-filters.json')
      expect(configFile).not.toBeNull()
      expect(filtersFile).not.toBeNull()
      const excluded = JSON.parse(fs.readFileSync(configFile as string, 'utf-8')).capture.excludePaths as string[]
      const filters = JSON.parse(fs.readFileSync(filtersFile as string, 'utf-8')) as { excludePaths: string[] }
      expect(folders).toContain(excluded[0])
      expect(filters.excludePaths).toEqual(excluded)
    }
  }, 60_000)

  it('leaves no lock file behind', async () => {
    await runTogether(['/work/a', '/work/b', '/work/c'])

    expect(findFile(home, 'config.lock')).toBeNull()
  }, 30_000)
})
