import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import {
  installIntoProfile,
  powerShellHookFileIn,
  powerShellProfileBlock,
  removeFromProfile,
  removeHookFile,
  writeHookFile,
  type ProfileFiles,
} from '../../src/capture/powershell-install'
import { hookRegion, installedBlockIn } from '../../src/capture/shell-hook'
import type { ProfileText } from '../../src/capture/profile-file'
import type { PowerShellTarget } from '../../src/capture/shell-targets'

const HOOK_FILE = 'C:\\Users\\dev\\AppData\\Local\\Workscribe\\shell\\hook.ps1'
const BLOCK = powerShellProfileBlock(HOOK_FILE)

const target = (overrides: Partial<PowerShellTarget> = {}): PowerShellTarget => ({
  name: 'pwsh',
  rcFile: 'C:\\Users\\dev\\Documents\\PowerShell\\profile.ps1',
  executable: 'pwsh',
  executionPolicy: 'RemoteSigned',
  ...overrides,
})

/** Profiles held in memory: what was written, and which were backed up first. */
function memoryFiles(initial: Record<string, ProfileText> = {}): ProfileFiles & {
  store: Record<string, ProfileText>
  backups: string[]
} {
  const store = { ...initial }
  const backups: string[] = []
  return {
    store,
    backups,
    read: (file) => store[file] ?? null,
    write: (file, profile) => {
      store[file] = profile
    },
    backUp: (file) => {
      backups.push(file)
      return `${file}.workscribe-backup-1`
    },
  }
}

const profileOf = (text: string, overrides: Partial<ProfileText> = {}): ProfileText => ({
  text,
  encoding: 'utf8',
  eol: '\n',
  ...overrides,
})

describe('powerShellProfileBlock', () => {
  it('is marked, versioned, and one line that sources the hook only when it is there', () => {
    expect(BLOCK).toBe(
      [
        '# Workscribe — developer work journal',
        '# Do not edit this block manually. Managed by `workscribe init`.',
        '# workscribe:hook:start',
        '# workscribe:hook-version 4',
        `if (Test-Path -LiteralPath '${HOOK_FILE}') { . '${HOOK_FILE}' }`,
        '# workscribe:hook:end',
      ].join('\n')
    )
  })

  it('doubles an apostrophe, straight or curly, so the path stays one string', () => {
    const block = powerShellProfileBlock("C:\\Users\\O'Neil\\O’Brien\\hook.ps1")

    expect(block).toContain("'C:\\Users\\O''Neil\\O’’Brien\\hook.ps1'")
  })

  it('is found by the same marker code the other shells use, header lines included', () => {
    const content = `# before\n${BLOCK}\n# after\n`

    const region = hookRegion(content)

    expect(content.slice(region!.start, region!.end)).toBe(BLOCK)
    expect(installedBlockIn(content)).toContain('# workscribe:hook:start')
  })
})

describe('installIntoProfile', () => {
  it('adds the block to the end of a profile, after a blank line, and backs the file up first', async () => {
    const files = memoryFiles({ [target().rcFile]: profileOf('Set-Alias g git\n') })

    const outcome = await installIntoProfile({ target: target(), hookFile: HOOK_FILE, files })

    expect(outcome.kind).toBe('installed')
    expect(files.store[target().rcFile].text).toBe(`Set-Alias g git\n\n${BLOCK}\n`)
    expect(files.backups).toEqual([target().rcFile])
  })

  it('makes the profile when there is none, with no backup, as UTF-8 with a mark and CRLF', async () => {
    const files = memoryFiles()

    const outcome = await installIntoProfile({ target: target(), hookFile: HOOK_FILE, files })

    expect(outcome).toMatchObject({ kind: 'installed', backup: null })
    expect(files.store[target().rcFile]).toEqual({ text: `\n${BLOCK}\n`, encoding: 'utf8-bom', eol: '\r\n' })
    expect(files.backups).toEqual([])
  })

  it('keeps the encoding and line ending of the profile it adds to', async () => {
    const files = memoryFiles({ [target().rcFile]: profileOf('echo hi\n', { encoding: 'utf16le', eol: '\r\n' }) })

    await installIntoProfile({ target: target(), hookFile: HOOK_FILE, files })

    expect(files.store[target().rcFile]).toMatchObject({ encoding: 'utf16le', eol: '\r\n' })
  })

  it('adds a mark to a UTF-8 file with none when the hook path is not ASCII, so Windows PowerShell 5.1 reads it', async () => {
    const accented = 'C:\\Users\\José\\AppData\\Local\\Workscribe\\shell\\hook.ps1'
    const files = memoryFiles({ [target().rcFile]: profileOf('echo hi\n') })

    await installIntoProfile({ target: target(), hookFile: accented, files })

    expect(files.store[target().rcFile].encoding).toBe('utf8-bom')
  })

  it('leaves a UTF-8 file with none as it is when the path is plain ASCII', async () => {
    const files = memoryFiles({ [target().rcFile]: profileOf('echo hi\n') })

    await installIntoProfile({ target: target(), hookFile: HOOK_FILE, files })

    expect(files.store[target().rcFile].encoding).toBe('utf8')
  })

  it('changes nothing when the block is already this version, and does not back up', async () => {
    const files = memoryFiles({ [target().rcFile]: profileOf(`a\n\n${BLOCK}\n`) })

    const outcome = await installIntoProfile({ target: target(), hookFile: HOOK_FILE, files })

    expect(outcome.kind).toBe('unchanged')
    expect(files.backups).toEqual([])
  })

  it('replaces a block that differs, keeping everything around it, after asking', async () => {
    const old = powerShellProfileBlock('C:\\old\\hook.ps1').replace('hook-version 4', 'hook-version 0')
    const files = memoryFiles({ [target().rcFile]: profileOf(`a\n\n${old}\nb\n`) })
    const asked: string[] = []

    const outcome = await installIntoProfile({
      target: target(),
      hookFile: HOOK_FILE,
      files,
      confirmUpdate: async (asking) => {
        asked.push(asking.rcFile)
        return true
      },
    })

    expect(outcome.kind).toBe('updated')
    expect(files.store[target().rcFile].text).toBe(`a\n\n${BLOCK}\nb\n`)
    expect(asked).toEqual([target().rcFile])
  })

  it('leaves a differing block when the update is declined', async () => {
    const old = powerShellProfileBlock('C:\\old\\hook.ps1')
    const files = memoryFiles({ [target().rcFile]: profileOf(`${old}\n`) })

    const outcome = await installIntoProfile({
      target: target(),
      hookFile: HOOK_FILE,
      files,
      confirmUpdate: async () => false,
    })

    expect(outcome.kind).toBe('update-declined')
    expect(files.store[target().rcFile].text).toBe(`${old}\n`)
    expect(files.backups).toEqual([])
  })

  it('moves the block to the end when a prompt tool starts after it, without a question', async () => {
    const files = memoryFiles({
      [target().rcFile]: profileOf(`${BLOCK}\noh-my-posh init pwsh | Invoke-Expression\n$x = 1\n`),
    })

    const outcome = await installIntoProfile({
      target: target(),
      hookFile: HOOK_FILE,
      files,
      confirmUpdate: async () => {
        throw new Error('should not ask')
      },
    })

    expect(outcome).toMatchObject({ kind: 'moved', promptTool: 'oh-my-posh' })
    const { text } = files.store[target().rcFile]
    expect(text.indexOf('oh-my-posh init')).toBeLessThan(text.indexOf('# workscribe:hook:start'))
    expect(text.match(/# workscribe:hook:start/g)).toHaveLength(1)
    expect(text).toContain('$x = 1')
    expect(files.backups).toEqual([target().rcFile])
  })

  it('does not move a block that no prompt tool follows, so a second run changes nothing', async () => {
    const files = memoryFiles({
      [target().rcFile]: profileOf(`oh-my-posh init pwsh | Invoke-Expression\n\n${BLOCK}\n`),
    })

    expect((await installIntoProfile({ target: target(), hookFile: HOOK_FILE, files })).kind).toBe('unchanged')
  })

  it.each(['Restricted', 'AllSigned', 'restricted'])('adds nothing under the %s policy', async (policy) => {
    const files = memoryFiles({ [target().rcFile]: profileOf('echo hi\n') })

    const outcome = await installIntoProfile({
      target: target({ executionPolicy: policy }),
      hookFile: HOOK_FILE,
      files,
    })

    expect(outcome).toMatchObject({ kind: 'blocked', policy })
    expect(files.store[target().rcFile].text).toBe('echo hi\n')
    expect(files.backups).toEqual([])
  })

  it.each(['RemoteSigned', 'Unrestricted', 'Bypass', 'Undefined', null])(
    'installs under the %s policy',
    async (policy) => {
      const files = memoryFiles()

      const outcome = await installIntoProfile({
        target: target({ executionPolicy: policy }),
        hookFile: HOOK_FILE,
        files,
      })

      expect(outcome.kind).toBe('installed')
    }
  )

  it('reports a profile it cannot write as the outcome instead of throwing', async () => {
    const files = memoryFiles()
    files.write = () => {
      throw new Error('EBUSY: resource busy or locked')
    }

    const outcome = await installIntoProfile({ target: target(), hookFile: HOOK_FILE, files })

    expect(outcome).toMatchObject({ kind: 'failed', reason: 'EBUSY: resource busy or locked' })
  })

  it('fails, before any backup or write, when the profile cannot be read, rather than treating it as missing', async () => {
    const files = memoryFiles()
    files.read = () => {
      throw new Error('EBUSY: resource busy or locked')
    }

    const outcome = await installIntoProfile({ target: target(), hookFile: HOOK_FILE, files })

    expect(outcome).toMatchObject({ kind: 'failed', reason: 'EBUSY: resource busy or locked' })
    expect(files.backups).toEqual([])
    expect(files.store).toEqual({})
  })

  it('leaves a profile with a start marker and no end marker alone, and says why', async () => {
    const rcFile = target().rcFile
    const broken = profileOf('# mine\n# workscribe:hook:start\n. something\n')
    const files = memoryFiles({ [rcFile]: broken })

    const outcome = await installIntoProfile({ target: target(), hookFile: HOOK_FILE, files })

    expect(outcome).toMatchObject({ kind: 'failed', reason: expect.stringContaining('without its end marker') })
    expect(files.store[rcFile]).toBe(broken)
    expect(files.backups).toEqual([])
  })
})

describe('removeFromProfile — a profile it cannot trust', () => {
  it('leaves a half-marked profile alone and fails', () => {
    const rcFile = target().rcFile
    const files = memoryFiles({ [rcFile]: profileOf('# workscribe:hook:end\n# workscribe:hook:start\n') })

    expect(removeFromProfile(target(), files)).toMatchObject({ kind: 'failed' })
    expect(files.backups).toEqual([])
  })

  it('fails, not "absent", when the profile cannot be read', () => {
    const files = memoryFiles()
    files.read = () => {
      throw new Error('EPERM')
    }

    expect(removeFromProfile(target(), files)).toMatchObject({ kind: 'failed', reason: 'EPERM' })
  })
})

describe('removeFromProfile', () => {
  it('takes the block out and leaves the rest of the profile as it was', () => {
    const files = memoryFiles({
      [target().rcFile]: profileOf(`a\n\nb\n\n${BLOCK}\n`, { encoding: 'utf16le', eol: '\r\n' }),
    })

    const outcome = removeFromProfile(target(), files)

    expect(outcome.kind).toBe('removed')
    expect(files.store[target().rcFile]).toEqual({ text: 'a\n\nb\n', encoding: 'utf16le', eol: '\r\n' })
    expect(files.backups).toEqual([target().rcFile])
  })

  it('has nothing to do for a profile without the block or without a file', () => {
    const files = memoryFiles({ [target().rcFile]: profileOf('echo hi\n') })

    expect(removeFromProfile(target(), files).kind).toBe('absent')
    expect(removeFromProfile(target({ rcFile: 'C:\\none.ps1' }), files).kind).toBe('absent')
    expect(files.backups).toEqual([])
  })

  it('installing and removing again gives back the original text', async () => {
    const original = '# mine\nSet-Alias g git\n'
    const files = memoryFiles({ [target().rcFile]: profileOf(original) })

    await installIntoProfile({ target: target(), hookFile: HOOK_FILE, files })
    removeFromProfile(target(), files)

    expect(files.store[target().rcFile].text).toBe(original)
  })
})

describe('the hook file', () => {
  let folder: string

  beforeEach(() => {
    folder = fs.mkdtempSync(path.join(os.tmpdir(), 'workscribe-hookfile-'))
  })
  afterEach(() => {
    fs.rmSync(folder, { recursive: true, force: true })
  })

  it('lives in the shell folder of the data folder', () => {
    expect(powerShellHookFileIn(folder)).toBe(path.join(folder, 'shell', 'hook.ps1'))
  })

  it('is written with a byte order mark, so Windows PowerShell 5.1 reads its paths as Unicode', () => {
    const file = powerShellHookFileIn(folder)

    writeHookFile(file, "$x = 'José'\n")

    const bytes = fs.readFileSync(file)
    expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf])
    expect(bytes.subarray(3).toString('utf-8')).toBe("$x = 'José'\n")
    expect(fs.readdirSync(path.dirname(file))).toEqual(['hook.ps1'])
  })

  it('replaces an earlier one, and is deleted by removeHookFile once', () => {
    const file = powerShellHookFileIn(folder)
    writeHookFile(file, 'one')
    writeHookFile(file, 'two')

    expect(fs.readFileSync(file, 'utf-8')).toBe('\uFEFFtwo')
    expect(removeHookFile(file)).toBe(true)
    expect(removeHookFile(file)).toBe(false)
  })
})
