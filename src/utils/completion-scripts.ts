import { powerShellLiteral } from './powershell-literal'

export interface CompletionCommand {
  name: string
  description: string
}

export interface CompletionOption {
  /** Every spelling of the option: `-f` and `--format` */
  flags: string[]
  description: string
  /** The values it takes, when there is a fixed list */
  choices: string[]
}

/** A command and what can follow it: the tree the PowerShell completer is generated from. */
export interface CompletionNode {
  name: string
  description: string
  options: CompletionOption[]
  children: CompletionNode[]
  /** The values its first argument takes, when there is a fixed list (`completions` takes a shell) */
  values: string[]
}

// Descriptions are free text ("the day's work"), so quote them for the shell
// that will read them. An unescaped apostrophe breaks the whole script, and the
// parse error is printed on every shell start.
function zshQuote(text: string): string {
  return `'${text.replace(/'/g, `'\\''`)}'`
}

function fishQuote(text: string): string {
  return `"${text.replace(/[\\"$]/g, '\\$&')}"`
}

export function bashCompletion(commands: CompletionCommand[]): string {
  const names = commands.map((command) => command.name).join(' ')
  return `\
_workscribe_completion() {
  local cur="\${COMP_WORDS[COMP_CWORD]}"
  local prev="\${COMP_WORDS[COMP_CWORD-1]}"
  local commands="${names}"
  case "$prev" in
    completions) COMPREPLY=( $(compgen -W "bash zsh fish" -- "$cur") ); return ;;
    config)      COMPREPLY=( $(compgen -W "get set list" -- "$cur") ); return ;;
  esac
  COMPREPLY=( $(compgen -W "$commands" -- "$cur") )
}
complete -F _workscribe_completion workscribe`
}

export function zshCompletion(commands: CompletionCommand[]): string {
  const commandList = commands.map((command) => `    ${zshQuote(`${command.name}:${command.description}`)}`).join('\n')
  return `\
#compdef workscribe
_workscribe() {
  local state
  _arguments '1: :->command' '*: :->args'
  case $state in
    command)
      local -a commands
      commands=(
${commandList}
      )
      _describe 'command' commands
      ;;
    args)
      case $words[2] in
        completions) local -a shells; shells=('bash' 'zsh' 'fish'); _describe 'shell' shells ;;
        config)      local -a sub; sub=('get:Get a value' 'set:Set a value' 'list:List all values'); _describe 'subcommand' sub ;;
      esac
      ;;
  esac
}
compdef _workscribe workscribe`
}

export function fishCompletion(commands: CompletionCommand[]): string {
  const lines = [
    'complete -c workscribe -f',
    ...commands.map(
      (command) =>
        `complete -c workscribe -n "__fish_use_subcommand" -a ${command.name.padEnd(12)} -d ${fishQuote(command.description)}`
    ),
    'complete -c workscribe -n "__fish_seen_subcommand_from completions" -a "bash zsh fish"',
    'complete -c workscribe -n "__fish_seen_subcommand_from config"      -a "get set list"',
  ]
  return lines.join('\n')
}

// ── PowerShell ─────────────────────────────────────────────────────────────────────────────────────────────────────
// One hashtable of what can follow each command path, and one completer that reads it: no process, no file, no
// module. It is pasted into the hook file, so it must be valid in PowerShell 7 and Windows PowerShell 5.1 (no `??`,
// `?.`, ternary, `&&` or `||`), and must never throw, or its error would print in the prompt.

/** A description as one line of text. */
function oneLine(text: string): string {
  return text
    .replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** `text` as a PowerShell single-quoted string: one line, quotes doubled (the typographic ones too). */
function powerShellString(text: string): string {
  return `'${powerShellLiteral(oneLine(text))}'`
}

/** What Tab shows beside a name: its description, or the name itself, since a completion result needs a tip. */
function tipOf(description: string, name: string): string {
  return oneLine(description) === '' ? name : description
}

function powerShellList(items: string[]): string {
  return `@(${items.map(powerShellString).join(', ')})`
}

function powerShellPairs(entries: [string, string][]): string {
  return `@{ ${entries.map(([key, value]) => `'${powerShellLiteral(key)}' = ${value}`).join('; ')} }`
}

/** Keeps the first of each name, whatever its case: a hashtable literal reads `-v` and `-V` as one key, and a repeat is a parse error. */
function uniqueByName<Item>(items: Item[], nameOf: (item: Item) => string): Item[] {
  const seen = new Set<string>()
  return items.filter((item) => {
    const key = nameOf(item).toLowerCase()
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

function powerShellEntries(node: CompletionNode): string[] {
  const flags = uniqueByName(
    node.options.flatMap((option) => option.flags.map((flag) => ({ flag, option }))),
    ({ flag }) => flag
  )
  const withChoices = flags.filter(({ option }) => option.choices.length > 0)
  const children = uniqueByName(node.children, (child) => child.name)
  return [
    `Children = ${powerShellPairs(children.map((child) => [child.name, powerShellString(tipOf(child.description, child.name))]))}`,
    `Options = ${powerShellPairs(flags.map(({ flag, option }) => [flag, powerShellString(tipOf(option.description, flag))]))}`,
    `Choices = ${powerShellPairs(withChoices.map(({ flag, option }) => [flag, powerShellList(option.choices)]))}`,
    `Values = ${powerShellList(node.values)}`,
  ]
}

function powerShellNodes(node: CompletionNode, path: string[], into: string[]): void {
  const key = path.join(' ')
  into.push(
    `  '${powerShellLiteral(key)}' = @{\n${powerShellEntries(node)
      .map((entry) => `    ${entry}`)
      .join('\n')}\n  }`
  )
  for (const child of uniqueByName(node.children, (item) => item.name)) {
    powerShellNodes(child, [...path, child.name], into)
  }
}

export function powerShellCompletion(root: CompletionNode): string {
  const nodes: string[] = []
  powerShellNodes(root, [], nodes)
  return `\
$global:WorkscribeCompletionTree = @{
${nodes.join('\n')}
}
Register-ArgumentCompleter -Native -CommandName 'workscribe' -ScriptBlock {
  param($wordToComplete, $commandAst, $cursorPosition)
  try {
    $word = [string]$wordToComplete
    # Windows PowerShell 5.1 hands over an empty word for a bare double dash, so the word is read from the line as typed
    if ($word -eq '') {
      $line = $commandAst.Extent.Text
      $length = [Math]::Max(0, [Math]::Min($line.Length, $cursorPosition - $commandAst.Extent.StartOffset))
      $lastWord = ($line.Substring(0, $length) -split '\\s+')[-1]
      if ($lastWord -like '-*') { $word = $lastWord }
    }
    $tree = $global:WorkscribeCompletionTree
    $path = ''
    $previous = ''
    foreach ($element in @($commandAst.CommandElements | Select-Object -Skip 1)) {
      if ($element.Extent.EndOffset -ge $cursorPosition) { break }
      $typed = $element.Extent.Text.Trim([char[]]@(39, 34))
      $next = $(if ($path -eq '') { $typed } else { $path + ' ' + $typed })
      if ($typed -notlike '-*' -and $tree[$path].Children.ContainsKey($typed) -and $tree.ContainsKey($next)) { $path = $next }
      $previous = $typed
    }
    $node = $tree[$path]
    $found = @{}
    if ($previous -like '-*' -and $node.Choices.ContainsKey($previous)) {
      foreach ($value in $node.Choices[$previous]) { $found[$value] = $value }
    } elseif ($word -like '-*') {
      foreach ($flag in $node.Options.Keys) { $found[$flag] = $node.Options[$flag] }
    } else {
      foreach ($value in $node.Values) { $found[$value] = $value }
      foreach ($name in $node.Children.Keys) { $found[$name] = $node.Children[$name] }
    }
    foreach ($text in ($found.Keys | Sort-Object)) {
      if ($text.StartsWith($word, [System.StringComparison]::OrdinalIgnoreCase)) {
        [System.Management.Automation.CompletionResult]::new($text, $text, 'ParameterValue', [string]$found[$text])
      }
    }
  } catch { }
}`
}
