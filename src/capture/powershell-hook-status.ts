// What `workscribe status` tells a PowerShell user about their hook (RFC §4.2). Pure functions over text the caller read,
// so each check is tested without a PowerShell or a profile; `powerShellHookProblems` is the one place they come together.
import fs from 'fs'
import path from 'path'

const PROFILE_BLOCK_START = '# workscribe:hook:start'
const PROFILE_BLOCK_END = '# workscribe:hook:end'
const VERSION_LINE = /^# workscribe:hook-version (\d+)$/m
// What a prompt tool writes into a profile to take `prompt` over: each replaces the function our hook wrapped
const PROMPT_TOOLS: { name: string; pattern: RegExp }[] = [
  { name: 'oh-my-posh', pattern: /^[^#\n]*\boh-my-posh(?:\.exe)?\b[^\n]*\binit\b/im },
  { name: 'oh-my-posh', pattern: /^[^#\n]*\bSet-PoshPrompt\b/im },
  { name: 'starship', pattern: /^[^#\n]*\bstarship(?:\.exe)?\b[^\n]*\binit\b/im },
]
const PINNED_NODE = /^\s*Node\s*=\s*'((?:[^']|'')*)'/m
const PINNED_SCRIPT = /^\s*Script\s*=\s*'((?:[^']|'')*)'/m
/** These stop a profile's unsigned script from running at all */
const BLOCKING_POLICIES = new Set(['allsigned', 'restricted'])

/** The version a block or hook file declares; a block from before versions were declared is 1. */
function versionOf(text: string | null): number | null {
  if (text === null) return null
  const match = VERSION_LINE.exec(text)
  return match ? Number(match[1]) : 1
}

/** The prompt tool a profile starts after the Workscribe block, which then replaces the prompt the hook wrapped. */
export function promptToolAfterHook(profileText: string): string | null {
  const end = profileText.indexOf(PROFILE_BLOCK_END)
  if (end === -1) return null
  const after = profileText.slice(end + PROFILE_BLOCK_END.length)
  return PROMPT_TOOLS.find((tool) => tool.pattern.test(after))?.name ?? null
}

/** The Node and Workscribe script a hook file runs for the background import; null for either when none was pinned. */
export function pinnedPathsOfPowerShellHook(hookText: string): { node: string | null; script: string | null } {
  const read = (pattern: RegExp): string | null => {
    // `powerShellLiteral` doubles every quote character, the typographic ones too, which PowerShell reads as a single one
    const value = pattern.exec(hookText)?.[1]?.replace(/(['‘’‚‛])\1/g, '$1')
    return value ? value : null
  }
  return { node: read(PINNED_NODE), script: read(PINNED_SCRIPT) }
}

/** Whether an execution policy keeps the profile, and with it the hook, from running. */
export function isBlockingExecutionPolicy(policy: string | null): boolean {
  return policy !== null && BLOCKING_POLICIES.has(policy.trim().toLowerCase())
}

export interface DisabledNote {
  reason: string
}

/** The note the hook leaves when it turns itself off; null when there is none or it can't be read. */
export function parseDisabledNote(text: string): DisabledNote | null {
  try {
    const parsed = JSON.parse(text.replace(/^﻿/, '')) as { reason?: unknown }
    return typeof parsed.reason === 'string' ? { reason: parsed.reason } : null
  } catch {
    return null
  }
}

export interface PowerShellHookFacts {
  /** The profile that holds the block, or null when it can't be read */
  profileText: string | null
  /** The installed hook file, or null when there is none */
  hookText: string | null
  disabledNote: DisabledNote | null
  /** `Get-ExecutionPolicy` for the edition, or null when it couldn't be asked */
  executionPolicy: string | null
  /** Whether a path is a file that exists */
  exists: (file: string) => boolean
  /** The hook version this CLI installs; when given, an older block or hook file is reported */
  expectedVersion?: number
}

export interface PowerShellHookProblem {
  message: string
  fix: string
}

/** Everything wrong with the PowerShell hook that `status` can tell, one entry each. */
export function powerShellHookProblems(facts: PowerShellHookFacts): PowerShellHookProblem[] {
  const problems: PowerShellHookProblem[] = []
  if (facts.disabledNote?.reason === 'constrained-language-mode') {
    problems.push({
      message:
        "Your PowerShell is in Constrained Language Mode, so the Workscribe hook turned itself off — commands aren't being captured.",
      fix: 'An administrator sets this (AppLocker or WDAC); Workscribe can capture in Git Bash or a shell outside that policy',
    })
  } else if (facts.disabledNote) {
    problems.push({
      message: `The PowerShell hook turned itself off (${facts.disabledNote.reason}) — commands aren't being captured.`,
      fix: 'Run workscribe init to repair it, then open a new terminal',
    })
  }
  const hasBlock = facts.profileText !== null && facts.profileText.includes(PROFILE_BLOCK_START)
  if (facts.profileText !== null && !hasBlock) {
    problems.push({
      message: "The PowerShell hook isn't installed in your profile — commands aren't being captured.",
      fix: 'Run workscribe init, then open a new terminal',
    })
  }
  if (hasBlock && facts.hookText === null) {
    problems.push({
      message: "Your PowerShell profile sources a Workscribe hook file that is gone — commands aren't being captured.",
      fix: 'Run workscribe init to repair it, then open a new terminal',
    })
  }
  if (facts.expectedVersion !== undefined && hasBlock) {
    const installed = [versionOf(facts.profileText), facts.hookText === null ? null : versionOf(facts.hookText)]
    if (installed.some((version) => version !== null && version < facts.expectedVersion!)) {
      problems.push({
        message: 'Your PowerShell hook is from an older version.',
        fix: 'Run workscribe init to update it, then open a new terminal',
      })
    }
  }
  const tool = facts.profileText === null ? null : promptToolAfterHook(facts.profileText)
  if (tool) {
    problems.push({
      message: `${tool} starts after the Workscribe block in your profile and replaces the prompt the hook wraps — commands aren't being captured.`,
      fix: `Move the ${tool} line above the Workscribe block, or run workscribe init to put the block last`,
    })
  }
  if (isBlockingExecutionPolicy(facts.executionPolicy)) {
    const restricted = facts.executionPolicy?.trim().toLowerCase() === 'restricted'
    problems.push({
      message: restricted
        ? `Your PowerShell execution policy is Restricted, which stops the hook from running — commands aren't being captured.`
        : `Your PowerShell execution policy is AllSigned: the hook runs only if its file and your profile are signed, otherwise commands aren't being captured.`,
      fix: 'Run Set-ExecutionPolicy -Scope CurrentUser RemoteSigned in PowerShell, or have an administrator sign the hook file',
    })
  }
  if (facts.hookText !== null) {
    const pinned = pinnedPathsOfPowerShellHook(facts.hookText)
    if (pinned.node === null || pinned.script === null) {
      problems.push({
        message:
          'The PowerShell hook has no Node to import with, so commands are imported only when you run a command that reads, like summary.',
        fix: 'Run workscribe init from a normal install to pin it',
      })
    } else {
      for (const file of [pinned.node, pinned.script]) {
        if (!facts.exists(file)) {
          problems.push({
            message: `Your PowerShell hook runs ${file}, which no longer exists — commands are not being imported.`,
            fix: 'Run workscribe init to repair it',
          })
        }
      }
    }
  }
  return problems
}

/** A file's text, or null when it isn't there or can't be read. */
export function readTextOrNull(file: string): string | null {
  try {
    return fs.readFileSync(file, 'utf-8')
  } catch {
    return null
  }
}

/** Where `init` puts the composed hook, in the data folder. */
export function powerShellHookFileIn(dataDirectory: string): string {
  return path.join(dataDirectory, 'shell', 'hook.ps1')
}

/** Where the hook leaves its note when it turns itself off, beside the capture-filters file. */
export function disabledNotePath(stateDirectory: string): string {
  return path.join(stateDirectory, 'hook-disabled.json')
}
