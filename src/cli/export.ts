import { Command } from 'commander'
import fs from 'fs'
import path from 'path'
import { readConfig, type WorkscribeConfig } from '../config'
import { log } from '../utils/logger'
import { todayDate } from '../utils/format'
import { EXPORTS_DIR } from '../utils/paths'
import { currentDirectory } from '../utils/working-directory'
import { exportFileName, exportTitle } from '../summary/export-file'
import { buildExcludedSet } from '../summary/exclusions'
import { createSummaryWriter } from '../summary/writer'
import { renderKeptDay } from '../summary/kept'
import type { ScopedDay } from '../summary/day-scope'
import {
  describeEmptyScope,
  printExcludedFooter,
  printKeptDayNote,
  printAgentNotes,
  printScopeFooter,
  printUnknownDirectoryNote,
} from './day-notes'
import { printLegacyAiNotice } from './notices'
import { loadDayThreads, requireThreadData } from './thread-day'
import { keptSummariesOf } from './kept-day'
import { dateOf } from './date-option'
import { addScopeOptions, chooseScopeFor, isUnknownDirectory } from './scope-options'
import {
  addAgentOption,
  addFreshOption,
  hasNoAgentSummary,
  noAgentSummaryOn,
  renderViews,
  sourceOf,
} from './scoped-day'
import type { SummarySource } from '../summary/day'
import type { ChosenScope } from './day-scope'

/** How many exports of one day, by scopes with one slug, are told apart before the last name is used. */
const MAX_NAME_ATTEMPTS = 50

interface ExportFile {
  /** `--output`; the exports folder's file for the day without it */
  output?: string
  date: string
  summary: string
  /** What the scope is called; undefined for the whole day */
  scopeName?: string
}

/** The first line of a file, or null when it can't be read. */
function firstLineOf(file: string): string | null {
  try {
    return fs.readFileSync(file, 'utf-8').split('\n')[0]
  } catch {
    return null
  }
}

/**
 * The scope's file in the exports folder: the first name that is free or holds this scope's own export of the day, told by
 * its title, so `acme/api` and `acme-api`, which share a slug, never replace each other. A file that can't be read is taken
 * to be this scope's, as the one name for the whole day always was.
 */
function exportPathFor({ date, scopeName }: Pick<ExportFile, 'date' | 'scopeName'>): string {
  const title = exportTitle(date, scopeName)
  let candidate = path.join(EXPORTS_DIR, exportFileName(date, scopeName))
  for (let attempt = 2; scopeName !== undefined && attempt <= MAX_NAME_ATTEMPTS; attempt++) {
    const existing = fs.existsSync(candidate) ? firstLineOf(candidate) : null
    if (existing === null || existing === title) break
    candidate = path.join(EXPORTS_DIR, exportFileName(date, scopeName, attempt))
  }
  return candidate
}

/** Writes the day's markdown to `output`, or to the exports folder, and says where. */
function writeExport({ output, date, summary, scopeName }: ExportFile): void {
  const outputPath = output ?? exportPathFor({ date, scopeName })
  if (!fs.existsSync(EXPORTS_DIR)) fs.mkdirSync(EXPORTS_DIR, { recursive: true, mode: 0o700 })
  fs.writeFileSync(outputPath, `${exportTitle(date, scopeName)}\n\n${summary}\n`, { encoding: 'utf-8', mode: 0o600 })
  log.success(`Saved: ${outputPath}`)
}

/** The scope's name for the file and its title; the whole day has none. */
function scopeNameOf({ scope, label }: ChosenScope): string | undefined {
  return scope.kind === 'all' ? undefined : label
}

interface ExportDayInput {
  output?: string
  source: SummarySource
  date: string
  choice: ChosenScope
  config: WorkscribeConfig
}

/** Notes about the summary stay on the console, out of the file. */
function printExportNotes(view: ScopedDay, { choice, date, config }: ExportDayInput): void {
  printAgentNotes(view, 'export')
  printScopeFooter(view.hiddenProjects, date, todayDate())
  if (isUnknownDirectory(choice)) printUnknownDirectoryNote(currentDirectory())
  if (view.needsGeneration) {
    printExcludedFooter(view.sessionPayloads, buildExcludedSet(config.summary?.includeCategories ?? []))
  }
}

/** A day whose events were removed (WOR-179) still has the summaries saved for it, whole whatever the scope. */
function exportKeptDay({ output, date, choice }: ExportDayInput, kept: string[]): void {
  writeExport({ output, date, summary: renderKeptDay(kept) })
  if (choice.scope.kind !== 'all') printKeptDayNote()
}

/** The same day `workscribe summary` shows, in the words `--agent` chooses — always as markdown, whatever summary.format. */
async function exportDay(input: ExportDayInput, blocks: ReturnType<typeof loadDayThreads>): Promise<void> {
  const { output, source, date, choice, config } = input
  const { view } = await renderViews({
    choice,
    date,
    blocks,
    config,
    provider: createSummaryWriter(config),
    source,
    failure: 'Export failed',
  })
  if (view.sessionPayloads.length === 0) {
    log.plain(describeEmptyScope(choice.label, date, view.hiddenProjects))
    return
  }
  if (hasNoAgentSummary(view)) {
    log.plain(noAgentSummaryOn(date))
    return
  }
  writeExport({ output, date, summary: view.fullSummary, scopeName: scopeNameOf(choice) })
  printExportNotes(view, input)
}

export function registerExport(program: Command): void {
  const exportCommand = program
    .command('export')
    .description('Export work summary as a markdown file')
    .option('--date <YYYY-MM-DD>', 'date to export (default: today)')
    .option('--output <path>', 'output file path (default: ~/.workscribe/exports/)')
  addFreshOption(exportCommand)
  addAgentOption(exportCommand)
  addScopeOptions(exportCommand).action(async (options) => {
    const config = readConfig()
    printLegacyAiNotice(config)
    const date = dateOf(options.date)

    requireThreadData()
    const input = {
      output: options.output,
      source: sourceOf(options),
      date,
      choice: chooseScopeFor(options, config),
      config,
    }
    const blocks = loadDayThreads(date)
    if (blocks.length > 0) return exportDay(input, blocks)

    const kept = keptSummariesOf(date)
    if (kept.length === 0) log.plain(`No activity captured for ${date}`)
    else exportKeptDay(input, kept)
  })
}
