/** Whether `latest` is a higher major, minor or patch version than `current` (`v` prefixes allowed). */
export function isNewer(latest: string, current: string): boolean {
  const parse = (version: string) => version.replace(/^v/, '').split('.').map(Number)
  const [latestMajor, latestMinor, latestPatch] = parse(latest)
  const [currentMajor, currentMinor, currentPatch] = parse(current)
  if (latestMajor !== currentMajor) return latestMajor > currentMajor
  if (latestMinor !== currentMinor) return latestMinor > currentMinor
  return latestPatch > currentPatch
}
