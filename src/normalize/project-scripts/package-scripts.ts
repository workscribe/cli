// What a project's `package.json` says a script does (WOR-202): the body of one entry of its `scripts`. Pure; anything it
// can't read gives no body, never an error, so a command that can't be resolved is left as it is.

/** The body of the script `name`, or null when the file isn't a `package.json` object, has no such script, or it isn't text. */
export function packageScript(text: string, name: string): string | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return null // not JSON: nothing to resolve through
  }
  if (!isRecord(parsed) || !isRecord(parsed.scripts)) return null
  if (!Object.hasOwn(parsed.scripts, name)) return null
  const body = parsed.scripts[name]
  return typeof body === 'string' && body.trim() !== '' ? body.trim() : null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}
