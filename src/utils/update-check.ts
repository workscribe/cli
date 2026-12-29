import fs from 'fs'
import { UPDATE_CHECK_PATH } from './paths'
import { isNewer } from './version'
import { isUninstalled } from './uninstalled'

declare const __WORKSCRIBE_VERSION__: string

const CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000

interface UpdateCache {
  lastChecked: number
  latestVersion: string
}

function readCache(): UpdateCache | null {
  try {
    return JSON.parse(fs.readFileSync(UPDATE_CHECK_PATH, 'utf-8')) as UpdateCache
  } catch {
    return null
  }
}

// Merges with whatever's already on disk rather than overwriting, so a field an older CLI wrote to the same cache
// file isn't wiped out by a write that doesn't mention it.
function writeCache(updates: Partial<UpdateCache>): void {
  try {
    const current = readCache() ?? {}
    fs.writeFileSync(UPDATE_CHECK_PATH, JSON.stringify({ ...current, ...updates }), { mode: 0o600 })
  } catch {
    // Not critical — silently skip if the data dir doesn't exist yet
  }
}

export function checkForUpdate(): void {
  // Its cache lives in a data folder, and the hooks' `alerts --check` gets here too
  if (isUninstalled()) return

  const current = __WORKSCRIBE_VERSION__
  const cache = readCache()

  if (cache && isNewer(cache.latestVersion, current)) {
    process.stderr.write(
      `\n  Update available ${current} → ${cache.latestVersion}\n  Run: npm install -g @workscribe/cli\n\n`
    )
  }

  const now = Date.now()
  if (!cache || now - cache.lastChecked > CHECK_INTERVAL_MS) {
    fetch('https://registry.npmjs.org/@workscribe/cli/latest')
      .then((response) => response.json())
      .then((data: unknown) => {
        const latest = (data as { version?: string }).version
        // Asked again: an uninstall may have run while the registry was answering, and the cache is in a data folder
        if (latest && !isUninstalled()) writeCache({ lastChecked: now, latestVersion: latest })
      })
      .catch(() => {
        // Network unavailable — will retry next run
      })
  }
}
