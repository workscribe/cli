import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { bashLiteral, composeGitBashHook, type GitBashHookSettings } from '../../src/capture/gitbash-hook'
import {
  SHELL_HOOK_VERSIONS,
  hookVersionOf,
  injectBinaryPath,
  pinnedPathsOfGitBashHook,
  shellHookHealth,
} from '../../src/capture/shell-hook'
import { GIT_BASH_HOOK_VERSION, isGitBash } from '../../src/capture/shell-targets'

const TEMPLATE = fs.readFileSync(path.join(__dirname, '..', '..', 'shell', 'hook.gitbash'), 'utf-8')

const settings: GitBashHookSettings = {
  node: 'C:\\Program Files\\nodejs\\node.exe',
  script: 'C:\\Users\\dev\\AppData\\Roaming\\npm\\node_modules\\@workscribe\\cli\\dist\\index.js',
  spoolDirectory: 'C:\\Users\\dev\\AppData\\Local\\Workscribe\\spool',
  filtersFile: 'C:\\Users\\dev\\AppData\\Local\\Workscribe\\capture-filters.json',
  pauseFlag: 'C:\\Users\\dev\\AppData\\Local\\Workscribe\\paused',
  uninstalledFlag: 'C:\\Users\\dev\\AppData\\Local\\Workscribe\\uninstalled',
}

describe('bashLiteral', () => {
  it('closes, escapes and reopens at a quote, so a single-quoted string survives it', () => {
    expect(bashLiteral("C:/it's/here")).toBe("C:/it'\\''s/here")
  })

  it('refuses a line break or NUL, which would end the setting', () => {
    expect(() => bashLiteral('a\nb')).toThrow(/line break/)
    expect(() => bashLiteral('a\rb')).toThrow(/line break/)
    expect(() => bashLiteral('a\0b')).toThrow(/line break/)
  })
})

describe('composeGitBashHook', () => {
  it('writes every setting in the form Git Bash reads, and leaves no token', () => {
    const composed = composeGitBashHook(TEMPLATE, settings)

    expect(composed).toContain("_workscribe_node='/c/Program Files/nodejs/node.exe'")
    expect(composed).toContain("_workscribe_spool_dir='/c/Users/dev/AppData/Local/Workscribe/spool'")
    expect(composed).toContain("_workscribe_filters_file='/c/Users/dev/AppData/Local/Workscribe/capture-filters.json'")
    expect(composed).toContain("_workscribe_pause_flag='/c/Users/dev/AppData/Local/Workscribe/paused'")
    expect(composed).toContain('_workscribe_ingest_seconds=60')
    expect(composed).not.toMatch(/__WORKSCRIBE_/)
  })

  it('writes empty settings for an install that cannot be pinned, so nothing is started', () => {
    const composed = composeGitBashHook(TEMPLATE, { ...settings, node: null, script: null })

    expect(composed).toContain("_workscribe_node=''")
    expect(composed).toContain("_workscribe_script=''")
  })

  it('quotes a path with an apostrophe and does not read a $ in a path as a pattern', () => {
    const composed = composeGitBashHook(TEMPLATE, { ...settings, spoolDirectory: "C:\\Users\\O'Brien\\$&\\spool" })

    expect(composed).toContain("_workscribe_spool_dir='/c/Users/O'\\''Brien/$&/spool'")
  })

  it('keeps the interval at five seconds or more', () => {
    expect(composeGitBashHook(TEMPLATE, { ...settings, ingestSeconds: 1 })).toContain('_workscribe_ingest_seconds=5')
    expect(composeGitBashHook(TEMPLATE, { ...settings, ingestSeconds: 120.9 })).toContain(
      '_workscribe_ingest_seconds=120'
    )
  })

  it('refuses a template with a token it does not know', () => {
    expect(() => composeGitBashHook(`${TEMPLATE}\n__WORKSCRIBE_SURPRISE__`, settings)).toThrow(
      /__WORKSCRIBE_SURPRISE__/
    )
  })

  it('refuses a setting with a line break', () => {
    expect(() => composeGitBashHook(TEMPLATE, { ...settings, pauseFlag: 'C:\\a\nb' })).toThrow(/line break/)
  })

  it('writes the version the status check expects, inside the hook block', () => {
    const composed = composeGitBashHook(TEMPLATE, settings)

    expect(composed).toContain(`# workscribe:hook-version ${GIT_BASH_HOOK_VERSION}`)
    expect(composed.indexOf('# workscribe:hook:start')).toBeLessThan(composed.indexOf('# workscribe:hook-version'))
    expect(composed.trimEnd().endsWith('# workscribe:hook:end')).toBe(true)
  })
})

describe('which hook a shell gets', () => {
  it('is Git Bash for bash on Windows only', () => {
    expect(isGitBash('bash', 'win32')).toBe(true)
    expect(isGitBash('bash', 'linux')).toBe(false)
    expect(isGitBash('bash', 'darwin')).toBe(false)
    expect(isGitBash('zsh', 'win32')).toBe(false)
  })

  it("counts Git Bash's version on its own, and leaves bash's alone", () => {
    expect(hookVersionOf('bash', 'win32')).toBe(GIT_BASH_HOOK_VERSION)
    expect(hookVersionOf('bash', 'linux')).toBe(SHELL_HOOK_VERSIONS.bash)
    expect(hookVersionOf('zsh', 'win32')).toBe(SHELL_HOOK_VERSIONS.zsh)
  })
})

describe('pinnedPathsOfGitBashHook', () => {
  it('reads the pinned files back as Windows paths', () => {
    const block = composeGitBashHook(TEMPLATE, settings)

    expect(pinnedPathsOfGitBashHook(block)).toEqual({ nodePath: settings.node, binaryPath: settings.script })
  })

  it('is null for a hook that is not pinned', () => {
    expect(pinnedPathsOfGitBashHook(composeGitBashHook(TEMPLATE, { ...settings, node: null, script: null }))).toBeNull()
  })
})

describe('shellHookHealth for Git Bash', () => {
  const realPlatform = Object.getOwnPropertyDescriptor(process, 'platform')!
  let folder: string
  const rcFileWith = (block: string): { name: string; rcFile: string } => {
    const rcFile = path.join(folder, '.bashrc')
    fs.writeFileSync(rcFile, block)
    return { name: 'bash', rcFile }
  }

  beforeEach(() => {
    folder = fs.mkdtempSync(path.join(os.tmpdir(), 'workscribe-gitbash-health-'))
    Object.defineProperty(process, 'platform', { value: 'win32' })
  })
  afterEach(() => {
    Object.defineProperty(process, 'platform', realPlatform)
    fs.rmSync(folder, { recursive: true, force: true })
  })

  // Files no machine has, so the check finds them gone wherever the tests run (a runner has a real Program Files\\nodejs)
  const gone = {
    node: 'C:\\workscribe-test-gone\\node.exe',
    script: 'C:\\workscribe-test-gone\\index.js',
  }

  it('names the pinned files that are gone, as the Windows paths they are', () => {
    const health = shellHookHealth(rcFileWith(composeGitBashHook(TEMPLATE, { ...settings, ...gone })))

    expect(health.missingPaths).toEqual([gone.node, gone.script])
    expect(health.isOutdated).toBe(false)
  })

  it('tells the old hook.bash block of an earlier release, and its missing pins, though its version is higher', () => {
    const legacy = injectBinaryPath(
      fs.readFileSync(path.join(__dirname, '..', '..', 'shell', 'hook.bash'), 'utf-8'),
      gone.script,
      gone.node
    )

    const health = shellHookHealth(rcFileWith(legacy))

    expect(health.isOutdated).toBe(true)
    expect(health.missingPaths).toEqual([gone.node, gone.script])
  })

  it('says nothing is missing for a hook that is not pinned', () => {
    const health = shellHookHealth(rcFileWith(composeGitBashHook(TEMPLATE, { ...settings, node: null, script: null })))

    expect(health.missingPaths).toEqual([])
  })

  it('says a hook older than the Git Bash template is outdated, by its own count', () => {
    const block = composeGitBashHook(TEMPLATE, settings).replace(/hook-version \d+/, 'hook-version 0')

    expect(shellHookHealth(rcFileWith(block)).isOutdated).toBe(true)
  })
})
