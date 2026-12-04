// Settings that no longer exist. `config set` refuses them, so a key someone remembers from an older version can't be
// written back into config.json. Pure.

const TELEMETRY_KEY = 'telemetry'

/** Why `config set` refuses `telemetry` and everything under it. */
export const REMOVED_TELEMETRY_SETTING_MESSAGE =
  'Telemetry was removed: Workscribe no longer sends install stats, so there is nothing to configure.'

/** `telemetry` and `telemetry.<anything>`, in any case — the settings `config set` refuses. */
export function isRemovedTelemetrySetting(key: string): boolean {
  const normalizedKey = key.toLowerCase()
  return normalizedKey === TELEMETRY_KEY || normalizedKey.startsWith(`${TELEMETRY_KEY}.`)
}

const PROFILES_KEY = 'capture.profiles'

/** Why `config set` refuses `capture.profiles` and everything under it. */
export const REMOVED_PROFILES_SETTING_MESSAGE =
  'Profiles were removed: the rules for Go, Rust, Python, Ruby, PHP, .NET and Java are built in, so there is nothing to configure.'

/** `capture.profiles` and `capture.profiles.<anything>`, in any case — the settings `config set` refuses (WOR-171). */
export function isRemovedProfilesSetting(key: string): boolean {
  const normalizedKey = key.toLowerCase()
  return normalizedKey === PROFILES_KEY || normalizedKey.startsWith(`${PROFILES_KEY}.`)
}

/**
 * The parsed config without `capture.profiles`, which `capture` still holds in a file written before WOR-171. The rest
 * of `capture` stays. A config with no `capture`, or one that isn't an object, is returned as it is.
 */
export function withoutRemovedProfiles<T extends Record<string, unknown>>(parsed: T): T {
  const { capture } = parsed
  if (capture === null || typeof capture !== 'object' || Array.isArray(capture)) return parsed
  const { profiles: _removedProfiles, ...keptCapture } = capture as Record<string, unknown>
  return { ...parsed, capture: keptCapture }
}
