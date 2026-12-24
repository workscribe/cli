# Workscribe — developer work journal
# Do not edit this block manually. Managed by `workscribe init`.
# workscribe:hook:start
# workscribe:hook-version 4
# The PowerShell capture hook (RFC §4). It wraps `prompt`, and for each command writes one DPAPI-encrypted line to this
# shell's spool file; `workscribe _ingest` turns the lines into events later. No process is started per prompt.
# `workscribe init` writes this file with the settings below filled in and Protect-SpoolRecord (spool-crypto.ps1)
# appended, so the one file is all that is ever sourced (an AllSigned machine needs only it signed).
# Valid in PowerShell 7 and Windows PowerShell 5.1: no &&, no ||, no ?:, no ?? and no ?. anywhere.
# Nothing here writes to the console: the hook is silent, and a failure only means one command was not recorded.

if ($global:WorkscribeHookLoaded) { return }

$workscribeSettings = @{
  Node          = '__WORKSCRIBE_NODE__'
  Script        = '__WORKSCRIBE_SCRIPT__'
  SpoolDir      = '__WORKSCRIBE_SPOOL_DIR__'
  FiltersFile   = '__WORKSCRIBE_FILTERS_FILE__'
  PauseFlag     = '__WORKSCRIBE_PAUSE_FLAG__'
  Uninstalled   = '__WORKSCRIBE_UNINSTALLED_FLAG__'
  AlertsFile    = '__WORKSCRIBE_ALERTS_FILE__'
  StateDir      = '__WORKSCRIBE_STATE_DIR__'
  IngestSeconds = __WORKSCRIBE_INGEST_SECONDS__
}
# Join-Path, not a .NET call: this line runs before the language mode is known
$workscribeDisabledFile = Join-Path $workscribeSettings.StateDir 'hook-disabled.json'

# Constrained Language Mode (AppLocker, WDAC) blocks the .NET calls below, so the hook stays off and leaves its reason
# for `workscribe status`. Set-Content is a cmdlet, which that mode allows.
if ($ExecutionContext.SessionState.LanguageMode -ne 'FullLanguage') {
  try {
    $workscribeReason = '{"reason":"constrained-language-mode","mode":"' + $ExecutionContext.SessionState.LanguageMode + '"}'
    Set-Content -LiteralPath $workscribeDisabledFile -Value $workscribeReason -Encoding ASCII -ErrorAction Stop
  } catch { }
  return
}

try { [System.IO.File]::Delete($workscribeDisabledFile) } catch { }

# Everything the hook remembers between prompts is here, so loading it twice or reading it in a test is one variable.
$global:WorkscribeHook = @{
  Settings        = $workscribeSettings
  Session         = [System.Guid]::NewGuid().ToString('N')
  Shell           = $(if ($PSVersionTable.PSEdition -eq 'Core') { 'pwsh' } else { 'powershell' })
  LastHistoryId   = -1
  LastExitCode    = $global:LASTEXITCODE
  Primed          = $false
  SpoolDay        = ''
  SpoolFile       = ''
  FiltersStamp    = [System.DateTime]::MinValue
  Prefixes        = @()
  LastIngestAt    = [System.DateTime]::MinValue
  IngestProcess   = $null
  OriginalPrompt  = $function:prompt
}
Remove-Variable workscribeSettings, workscribeDisabledFile -ErrorAction SilentlyContinue

# A spool file stops growing here (SPOOL_FILE_CAP_BYTES); a command is cut at this many characters, and again if its
# escaped record is still near the 64 KB a line may hold (MAX_LINE_LENGTH)
$global:WorkscribeHook.FileCapBytes = 5 * 1024 * 1024
$global:WorkscribeHook.MaxCommandLength = 16000
$global:WorkscribeHook.ShortCommandLength = 4000
$global:WorkscribeHook.MaxRecordLength = 60000
$global:WorkscribeHook.RecordMaxAgeHours = 24

# The text as a JSON string, with its quotes. Built by hand: ConvertTo-Json is several milliseconds a call.
function global:ConvertTo-WorkscribeJsonString([string]$Text) {
  $escaped = $Text.Replace('\', '\\').Replace('"', '\"').Replace("`r", '\r').Replace("`n", '\n').Replace("`t", '\t')
  if ([System.Text.RegularExpressions.Regex]::IsMatch($escaped, '[\x00-\x1f]')) {
    $escaped = [System.Text.RegularExpressions.Regex]::Replace($escaped, '[\x00-\x1f]', {
        param($match)
        '\u' + ([int][char]$match.Value).ToString('x4')
      })
  }
  return '"' + $escaped + '"'
}

# The branch `.git/HEAD` names, found without starting git: walks up from the folder, follows a worktree's `gitdir:`
# file, and reads one small file. `$null` is a detached HEAD or no repository. '?' (never a branch name: git forbids it)
# is a HEAD this cannot read plainly, so the record leaves the branch out and the import asks git.
function global:Get-WorkscribeBranch([string]$Directory) {
  $current = $Directory
  $headFile = $null
  while ($current) {
    $dotGit = [System.IO.Path]::Combine($current, '.git')
    if ([System.IO.Directory]::Exists($dotGit)) {
      $headFile = [System.IO.Path]::Combine($dotGit, 'HEAD')
      break
    }
    if ([System.IO.File]::Exists($dotGit)) {
      $pointer = [System.IO.File]::ReadAllText($dotGit).Trim()
      if ($pointer.StartsWith('gitdir:')) {
        $gitDirectory = $pointer.Substring(7).Trim()
        if (-not [System.IO.Path]::IsPathRooted($gitDirectory)) { $gitDirectory = [System.IO.Path]::Combine($current, $gitDirectory) }
        $headFile = [System.IO.Path]::Combine($gitDirectory, 'HEAD')
      }
      break
    }
    $current = [System.IO.Path]::GetDirectoryName($current)
  }
  if (-not $headFile -or -not [System.IO.File]::Exists($headFile)) { return $null }
  $head = [System.IO.File]::ReadAllText($headFile).Trim()
  if ($head -match '^ref: refs/heads/(.+)$') {
    if ($Matches[1] -eq '.invalid') { return '?' }
    return $Matches[1]
  }
  if ($head -match '^[0-9a-fA-F]{40}([0-9a-fA-F]{24})?$') { return $null }
  return '?'
}

# `capture.excludePaths` as the CLI wrote it for the hook: each folder in `pathKey` form, which is `/` for the separator,
# no trailing one and the case folded. Read again only when the file's time changes.
function global:Test-WorkscribeExcluded([string]$Directory) {
  $state = $global:WorkscribeHook
  $file = $state.Settings.FiltersFile
  $stamp = [System.IO.File]::GetLastWriteTimeUtc($file)
  if ($stamp -ne $state.FiltersStamp) {
    $state.FiltersStamp = $stamp
    $state.Prefixes = @()
    try {
      $filters = [System.IO.File]::ReadAllText($file) | ConvertFrom-Json
      if ($filters.version -eq 1) { $state.Prefixes = @($filters.prefixes) }
    } catch { }
  }
  if ($state.Prefixes.Count -eq 0) { return $false }
  $key = $Directory.Replace('\', '/').ToLowerInvariant()
  if ($key.Length -gt 1 -and $key.EndsWith('/') -and -not ($key -match '^[a-z]:/$')) { $key = $key.TrimEnd('/') }
  foreach ($prefix in $state.Prefixes) {
    if ($key -eq $prefix -or $key.StartsWith($prefix.TrimEnd('/') + '/')) { return $true }
  }
  return $false
}

# Removes the record files of this folder older than a day, unread: a record nobody imported is not kept (RFC §3.3, D4).
# The import deletes them too, and counts them; this is for a machine where it can't run. A `.dropped` count is left
# alone: the import collects it whatever its age.
function global:Remove-WorkscribeOldSpoolFiles([string]$Directory) {
  $limit = [System.DateTime]::UtcNow.AddHours(-$global:WorkscribeHook.RecordMaxAgeHours)
  foreach ($file in [System.IO.Directory]::GetFiles($Directory)) {
    $name = [System.IO.Path]::GetFileName($file)
    if ($name -match '^\d{8}-[\w.-]+\.jsonl$' -and [System.IO.File]::GetLastWriteTimeUtc($file) -lt $limit) {
      try { [System.IO.File]::Delete($file) } catch { }
    }
  }
}

# Adds one to this file's count of the records it had no room for; `status` tells the user. One writer per file.
function global:Add-WorkscribeDroppedRecord {
  $state = $global:WorkscribeHook
  $countFile = [System.IO.Path]::ChangeExtension($state.SpoolFile, '.dropped')
  $count = 0
  if ([System.IO.File]::Exists($countFile)) {
    $parsed = 0
    if ([int]::TryParse([System.IO.File]::ReadAllText($countFile).Trim(), [ref]$parsed)) { $count = $parsed }
  }
  [System.IO.File]::WriteAllText($countFile, [string]($count + 1), [System.Text.Encoding]::ASCII)
}

# Appends one encrypted line to the session's spool file, a new file each UTC day. True when it was written.
function global:Add-WorkscribeSpoolLine([string]$Line) {
  $state = $global:WorkscribeHook
  $day = [System.DateTime]::UtcNow.ToString('yyyyMMdd', [System.Globalization.CultureInfo]::InvariantCulture)
  if ($state.SpoolDay -ne $day) {
    $directory = $state.Settings.SpoolDir
    [void][System.IO.Directory]::CreateDirectory($directory)
    $state.SpoolDay = $day
    $state.SpoolFile = [System.IO.Path]::Combine($directory, $day + '-' + $state.Session + '.jsonl')
    Remove-WorkscribeOldSpoolFiles $directory
  }
  # The cap is on the file as it is now: the import renames a file it claims, and the next append starts a new one, which
  # must not be charged for the bytes of the file before it
  $currentBytes = 0
  if ([System.IO.File]::Exists($state.SpoolFile)) { $currentBytes = ([System.IO.FileInfo]$state.SpoolFile).Length }
  # Base64 is ASCII, so a character is a byte, and the newline is one more
  $size = $Line.Length + 1
  if ($currentBytes + $size -gt $state.FileCapBytes) {
    Add-WorkscribeDroppedRecord
    return $false
  }
  [System.IO.File]::AppendAllText($state.SpoolFile, $Line + "`n")
  return $true
}

# At most one import in the background, at most once in IngestSeconds, and only after something was written. A direct
# Process.Start (Start-Process is several times slower and can flash a window); with no pinned Node there is nothing to
# start, and the commands that read import first instead.
function global:Start-WorkscribeIngest {
  $state = $global:WorkscribeHook
  $settings = $state.Settings
  if (-not $settings.Node) { return }
  $now = [System.DateTime]::UtcNow
  if (($now - $state.LastIngestAt).TotalSeconds -lt $settings.IngestSeconds) { return }
  $previous = $state.IngestProcess
  if ($previous) {
    if (-not $previous.HasExited) { return }
    $previous.Dispose()
    $state.IngestProcess = $null
  }
  $state.LastIngestAt = $now
  $info = New-Object System.Diagnostics.ProcessStartInfo
  $info.FileName = $settings.Node
  $info.Arguments = '--disable-warning=ExperimentalWarning "' + $settings.Script + '" _ingest'
  $info.UseShellExecute = $false
  $info.CreateNoWindow = $true
  $info.RedirectStandardOutput = $true
  $info.RedirectStandardError = $true
  $state.IngestProcess = [System.Diagnostics.Process]::Start($info)
}

# What the last command was, as a record. `$Succeeded` and `$Code` are `$?` and `$LASTEXITCODE` from the first line of the
# prompt. A command that failed with a `$LASTEXITCODE` that changed since the last prompt exited with that code; one that
# failed without it is a failure with no code (-1: failed, code unknown), since the value is stale after a cmdlet.
function global:Invoke-WorkscribeCapture([bool]$Succeeded, $Code) {
  $state = $global:WorkscribeHook
  $previousCode = $state.LastExitCode
  $state.LastExitCode = $Code
  $entry = Get-History -Count 1
  # Empty Enter and Ctrl+C run no command: the last history entry is the one already recorded
  if ($null -eq $entry -or $entry.Id -eq $state.LastHistoryId) { return }
  $state.LastHistoryId = $entry.Id
  $command = [string]$entry.CommandLine
  if ([string]::IsNullOrWhiteSpace($command)) { return }
  if ([System.IO.File]::Exists($state.Settings.PauseFlag)) { return }
  # Uninstalled while this window stayed open: nothing may be written, or the data folders would come back
  if ([System.IO.File]::Exists($state.Settings.Uninstalled)) { return }

  $location = $PWD
  $isFileSystem = $location.Provider.Name -eq 'FileSystem'
  $directory = $location.Path
  if ($isFileSystem) { $directory = $location.ProviderPath }
  if ($isFileSystem -and (Test-WorkscribeExcluded $directory)) { return }

  if ($Succeeded) { $exit = 0 }
  elseif ($null -ne $Code -and $Code -ne $previousCode) { $exit = [int]$Code }
  else { $exit = -1 }

  $branchField = ''
  if ($isFileSystem) {
    $branch = Get-WorkscribeBranch $directory
    if ($null -eq $branch) { $branchField = ',"branch":null' }
    elseif ($branch -ne '?') { $branchField = ',"branch":' + (ConvertTo-WorkscribeJsonString $branch) }
  }

  $format = 'yyyy-MM-ddTHH:mm:ss.fffZ'
  $culture = [System.Globalization.CultureInfo]::InvariantCulture
  $startedAt = $entry.StartExecutionTime.ToUniversalTime().ToString($format, $culture)
  $endedAt = $entry.EndExecutionTime.ToUniversalTime().ToString($format, $culture)
  $identifier = ConvertTo-WorkscribeJsonString ($state.Session + ':' + $entry.Id)
  $folder = ConvertTo-WorkscribeJsonString $directory

  $limit = $state.MaxCommandLength
  while ($true) {
    if ($command.Length -gt $limit) { $command = $command.Substring(0, $limit) }
    $json = '{"v":1,"id":' + $identifier + ',"shell":"' + $state.Shell + '","cmd":' + (ConvertTo-WorkscribeJsonString $command) +
      ',"cwd":' + $folder + ',"ok":' + $Succeeded.ToString().ToLowerInvariant() + ',"exit":' + $exit +
      ',"startedAt":"' + $startedAt + '","endedAt":"' + $endedAt + '"' + $branchField + '}'
    if ($json.Length -le $state.MaxRecordLength -or $limit -le $state.ShortCommandLength) { break }
    $limit = $state.ShortCommandLength
  }
  if ($json.Length -gt $state.MaxRecordLength) { return }

  if (Add-WorkscribeSpoolLine (Protect-SpoolRecord -Json $json)) { Start-WorkscribeIngest }
}

# The first prompt of a session fires before the shell has finished starting, so an alert waits for the second.
function global:Invoke-WorkscribeAlertCheck {
  $state = $global:WorkscribeHook
  if (-not $state.Primed) {
    $state.Primed = $true
    return
  }
  if (-not [System.IO.File]::Exists($state.Settings.AlertsFile)) { return }
  $settings = $state.Settings
  if ($settings.Node) { & $settings.Node '--disable-warning=ExperimentalWarning' $settings.Script 'alerts' '--check' | Out-Host }
  else { & workscribe alerts --check | Out-Host }
}

function global:prompt {
  # First, before anything changes them: what the user's last command left in `$?` and `$LASTEXITCODE`
  $workscribeSucceeded = $?
  $workscribeCode = $global:LASTEXITCODE
  try { Invoke-WorkscribeCapture $workscribeSucceeded $workscribeCode } catch { }
  try { Invoke-WorkscribeAlertCheck } catch { }
  # The prompt that was here before (starship, oh-my-posh, the user's own) sees what it would have seen without us. `$?`
  # is the status of the statement just before it is read, so a failure is put back as the very last statement before
  # the call, with nothing between them.
  $global:LASTEXITCODE = $workscribeCode
  $original = $global:WorkscribeHook.OriginalPrompt
  if ($original) {
    if (-not $workscribeSucceeded) { Write-Error -Message 'workscribe' -ErrorAction Ignore }
    return & $original
  }
  return 'PS ' + $(Get-Location) + '> '
}

# __WORKSCRIBE_CRYPTO__

# Tab completion for `workscribe` (generated by `workscribe init` from the CLI's own commands): data and one loop, no process
# __WORKSCRIBE_COMPLETIONS__

$global:WorkscribeHookLoaded = $true
# workscribe:hook:end
