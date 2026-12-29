# The Windows install-to-uninstall smoke test (WOR-242, RFC section 8).
#
# It packs the CLI, installs it globally from the tarball, runs `init`, captures two commands through the real PowerShell
# hook, reads them back, checks `status`, and uninstalls: the hooks first, then everything, with a data file locked on
# purpose (the EBUSY case), then the package. A PowerShell session that loaded the hook stays open the whole time, and runs
# a command after the uninstall: nothing may come back.
#
# It changes the machine it runs on: it installs a global npm package, adds a line to the PowerShell profile (put back at
# the end) and deletes Workscribe's data. CI runs it on a fresh runner; anywhere else it refuses unless you pass -Force, and
# it refuses on any machine that already has Workscribe data, since the full uninstall step deletes it.
#
#   pwsh -File scripts/smoke/windows-install.ps1                 # CI
#   pwsh -File scripts/smoke/windows-install.ps1 -Force          # a machine you can afford to change
#   powershell -File scripts/smoke/windows-install.ps1 -Force -Shell powershell   # Windows PowerShell 5.1
#
# Works in PowerShell 7 and Windows PowerShell 5.1. `npm pack` builds first (the `prepack` script), so run `npm ci` before.
[CmdletBinding()]
param(
  # Install this tarball instead of packing the repository
  [string]$Tarball,
  # Run outside CI
  [switch]$Force,
  # Leave the long-lived session running and the temporary files in place, to look at them
  [switch]$KeepOpen,
  # The PowerShell edition `init --shell` installs the hook into, and that the sessions run in
  [ValidateSet('pwsh', 'powershell')]
  [string]$Shell = 'pwsh'
)

$ErrorActionPreference = 'Stop'

if ([Environment]::OSVersion.Platform -ne 'Win32NT') { throw 'This smoke test runs on Windows only.' }
if (-not $env:CI -and -not $Force) {
  throw 'This installs a global npm package and edits your PowerShell profile. Run it in CI, or pass -Force on a machine you can change.'
}

# How long each kind of wait may take, in seconds
$ProcessTimeoutSeconds = 120
$InitTimeoutSeconds = 180
$SessionReadySeconds = 60
$EventsDeadlineSeconds = 60
$PollSeconds = 2
$SessionStopMilliseconds = 15000
$SummaryDetailLimit = 300
# One keypress declines one `init` prompt, and only a prompt that is already listening gets it, so a key is sent over and
# over until `init` says it is done: a machine with coding agents installed asks more questions than a CI runner. The input is
# then closed, since `init` doesn't exit while it is open
$DeclineEveryMilliseconds = 400

$temporaryRoot = Join-Path ([IO.Path]::GetTempPath()) ('workscribe-smoke-' + [Guid]::NewGuid().ToString('N').Substring(0, 8))
New-Item -ItemType Directory -Path $temporaryRoot | Out-Null
$shellExecutable = if ($Shell -eq 'pwsh') { 'pwsh' } else { 'powershell.exe' }
$stopFile = Join-Path $temporaryRoot 'stop-session'
$runAgainFile = Join-Path $temporaryRoot 'run-again'
$ranAgainFile = Join-Path $temporaryRoot 'ran-again'
$uninstalledFlag = Join-Path $HOME '.workscribe-uninstalled'
$hadUninstalledFlag = Test-Path -LiteralPath $uninstalledFlag
$dataFolder = Join-Path $env:LOCALAPPDATA 'Workscribe'
# Every place Workscribe keeps data on Windows: the Known Folders, the legacy folder and the XDG folders Git Bash users have
$storeFolders = @($dataFolder, (Join-Path $env:APPDATA 'Workscribe'), (Join-Path $HOME '.workscribe')) +
  @('.local\share\workscribe', '.config\workscribe', '.local\state\workscribe' | ForEach-Object { Join-Path $HOME $_ })
$hookFile = Join-Path $dataFolder 'shell\hook.ps1'
$blockStart = '# workscribe:hook:start'
$profileMarker = '# smoke-test-marker: this line belongs to the user and must survive'
$firstCommand = 'npm test'
$secondCommand = 'frobnicate-smoke --now'

# What the steps learn and later steps use
$steps = New-Object System.Collections.Generic.List[object]
$script:nodeExecutable = $null
$script:workscribeScript = $null
$script:shimPath = $null
$script:profileFile = $null
$script:profileRecorded = $false
$script:profileOriginal = $null
$script:eventsProblem = ''
$script:holdSession = $null
$script:heldLock = $null
$script:events = $null

function ConvertTo-Argument([string]$Value) {
  if ($Value -notmatch '[\s"]' -and $Value.Length -gt 0) { return $Value }
  $escaped = $Value -replace '(\\*)"', '$1$1\"'
  $escaped = $escaped -replace '(\\+)$', '$1$1'
  return '"' + $escaped + '"'
}

# A value as a single-quoted PowerShell string, for a script written to a file
function ConvertTo-PowerShellLiteral([string]$Value) {
  return "'" + ($Value -replace "'", "''") + "'"
}

# Runs a program with its input and output redirected: the exit code and both outputs come back
function Invoke-Process {
  param([string]$File, [string[]]$Arguments = @(), [string]$StdinText = '', [int]$TimeoutSeconds = $ProcessTimeoutSeconds,
    # Answer every question with "no" until this shows in the output
    [string]$DeclinePromptsUntil = '')
  $startInfo = New-Object System.Diagnostics.ProcessStartInfo
  $startInfo.FileName = $File
  $startInfo.Arguments = (($Arguments | ForEach-Object { ConvertTo-Argument $_ }) -join ' ')
  $startInfo.UseShellExecute = $false
  $startInfo.CreateNoWindow = $true
  $startInfo.RedirectStandardInput = $true
  $startInfo.RedirectStandardOutput = $true
  $startInfo.RedirectStandardError = $true
  $startInfo.StandardOutputEncoding = [Text.Encoding]::UTF8
  $startInfo.StandardErrorEncoding = [Text.Encoding]::UTF8
  $process = [System.Diagnostics.Process]::Start($startInfo)
  $output = New-Object System.Text.StringBuilder
  $buffer = New-Object char[] 4096
  $readTask = $null
  $errorTask = $process.StandardError.ReadToEndAsync()
  if ($StdinText.Length -gt 0) { $process.StandardInput.Write($StdinText) }
  if ($DeclinePromptsUntil) {
    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    while (-not $output.ToString().Contains($DeclinePromptsUntil) -and (Get-Date) -lt $deadline) {
      if (-not $readTask) { $readTask = $process.StandardOutput.ReadAsync($buffer, 0, $buffer.Length) }
      if ($readTask.Wait($DeclineEveryMilliseconds)) {
        if ($readTask.Result -eq 0) { break }
        [void]$output.Append($buffer, 0, $readTask.Result)
        $readTask = $null
      } else {
        # Quiet: a question may be waiting. The process may end between the check and the write
        try { $process.StandardInput.Write('n'); $process.StandardInput.Flush() } catch { }
      }
    }
  }
  try { $process.StandardInput.Close() } catch { }
  # Only one read of the output may be under way at a time
  if ($readTask) {
    if (-not $readTask.Wait($TimeoutSeconds * 1000)) { $process.Kill() }
    [void]$output.Append($buffer, 0, $readTask.Result)
  }
  $outputTask = $process.StandardOutput.ReadToEndAsync()
  if (-not $process.WaitForExit($TimeoutSeconds * 1000)) {
    $process.Kill()
    throw "$File $($startInfo.Arguments) did not finish in $TimeoutSeconds seconds"
  }
  $process.WaitForExit()
  return [pscustomobject]@{ ExitCode = $process.ExitCode; Output = $output.ToString() + $outputTask.Result; ErrorOutput = $errorTask.Result }
}

function Invoke-Workscribe {
  param([string[]]$Arguments, [string]$StdinText = '', [int]$TimeoutSeconds = $ProcessTimeoutSeconds, [string]$DeclinePromptsUntil = '')
  return Invoke-Process -File $script:nodeExecutable -Arguments (@($script:workscribeScript) + $Arguments) -StdinText $StdinText -TimeoutSeconds $TimeoutSeconds -DeclinePromptsUntil $DeclinePromptsUntil
}

function Assert-That([bool]$Condition, [string]$Message) {
  if (-not $Condition) { throw $Message }
}

# A process result must have the exit code wanted; the message carries everything it printed
function Assert-Exited($Result, [string]$What, [int]$ExpectedExitCode = 0) {
  Assert-That ($Result.ExitCode -eq $ExpectedExitCode) "$What exited $($Result.ExitCode), wanted ${ExpectedExitCode}: $($Result.Output) $($Result.ErrorOutput)"
}

# Whole seconds before a deadline, at least one, for a call that has to end by then
function Get-SecondsLeft([datetime]$Deadline) {
  return [Math]::Max(1, [int][Math]::Ceiling(($Deadline - (Get-Date)).TotalSeconds))
}

# Checks the condition, given the deadline, every few seconds until it is true or the time is up. It is not checked again
# once the deadline has passed
function Wait-Until([scriptblock]$Condition, [int]$TimeoutSeconds, [int]$IntervalSeconds = 0) {
  $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
  while ((Get-Date) -lt $deadline) {
    if (& $Condition $deadline) { return $true }
    if ($IntervalSeconds -gt 0) { Start-Sleep -Seconds $IntervalSeconds } else { Start-Sleep -Milliseconds 200 }
  }
  return $false
}

function Invoke-Step([string]$Name, [scriptblock]$Body) {
  Write-Host "::group::$Name"
  $started = Get-Date
  try {
    & $Body
    $steps.Add([pscustomobject]@{ Name = $Name; Result = 'passed'; Seconds = [int]((Get-Date) - $started).TotalSeconds; Detail = '' })
    Write-Host "passed: $Name"
  } catch {
    $steps.Add([pscustomobject]@{ Name = $Name; Result = 'FAILED'; Seconds = [int]((Get-Date) - $started).TotalSeconds; Detail = $_.Exception.Message })
    Write-Host "FAILED: $Name`n$($_.Exception.Message)"
    throw
  } finally {
    Write-Host '::endgroup::'
  }
}

function Write-StepSummary {
  $lines = @("### Windows install smoke test ($Shell)", '', '| Step | Result | Seconds | Detail |', '| --- | --- | --- | --- |')
  foreach ($step in $steps) {
    $detail = ($step.Detail -replace '\s+', ' ').Trim()
    if ($detail.Length -gt $SummaryDetailLimit) { $detail = $detail.Substring(0, $SummaryDetailLimit) + '...' }
    $lines += "| $($step.Name) | $($step.Result) | $($step.Seconds) | $($detail -replace '\|', '/') |"
  }
  $text = $lines -join "`n"
  Write-Host $text
  if ($env:GITHUB_STEP_SUMMARY) { Add-Content -LiteralPath $env:GITHUB_STEP_SUMMARY -Value $text }
}

# The full uninstall step answers yes to deleting Workscribe's data: nothing of a real install may be there to lose
function Assert-NoExistingStore {
  $existing = @($storeFolders | Where-Object { Test-Path -LiteralPath $_ })
  Assert-That ($existing.Count -eq 0) "Workscribe data is already on this machine and the smoke test would delete it: $($existing -join ', '). Run it on a machine without Workscribe data."
}

# The profile as it was, so the run can put it back
function Save-Profile {
  $script:profileRecorded = $true
  if (Test-Path -LiteralPath $script:profileFile) { $script:profileOriginal = [IO.File]::ReadAllBytes($script:profileFile) }
}

function Restore-Profile {
  if (-not $script:profileRecorded) { return }
  if ($null -ne $script:profileOriginal) {
    [IO.File]::WriteAllBytes($script:profileFile, $script:profileOriginal)
  } elseif (Test-Path -LiteralPath $script:profileFile) {
    Remove-Item -LiteralPath $script:profileFile -Force
  }
}

function Install-Tarball {
  # Windows PowerShell 5.1 turns a native command's stderr into an error under 'Stop'; the exit code is checked instead
  $ErrorActionPreference = 'Continue'
  $script:nodeExecutable = (Get-Command node -ErrorAction Stop).Source
  if ($Tarball) {
    $tarballPath = (Resolve-Path $Tarball).Path
  } else {
    $packed = & npm pack --pack-destination $temporaryRoot --silent 2>&1
    Assert-That ($LASTEXITCODE -eq 0) "npm pack failed: $packed"
    # The file is looked for, not read from npm's output: a lifecycle script (husky) prints a line with no newline before it
    $tarballs = @(Get-ChildItem -LiteralPath $temporaryRoot -Filter '*.tgz')
    Assert-That ($tarballs.Count -eq 1) "npm pack left $($tarballs.Count) tarballs in $temporaryRoot, wanted 1: $packed"
    $tarballPath = $tarballs[0].FullName
  }
  Assert-That (Test-Path -LiteralPath $tarballPath) "The tarball is not at $tarballPath"
  $installed = & npm install -g $tarballPath 2>&1
  Assert-That ($LASTEXITCODE -eq 0) "npm install -g failed: $installed"

  $globalRoot = (& npm root -g).ToString().Trim()
  $script:workscribeScript = Join-Path $globalRoot '@workscribe\cli\dist\index.js'
  Assert-That (Test-Path -LiteralPath $script:workscribeScript) "The installed CLI is not at $script:workscribeScript"
  $installedVersion = (Get-Content -Raw -LiteralPath (Join-Path $globalRoot '@workscribe\cli\package.json') | ConvertFrom-Json).version
  $reported = Invoke-Workscribe @('--version')
  Assert-Exited $reported 'workscribe --version'
  Assert-That ($reported.Output.Trim() -eq $installedVersion) "workscribe --version said '$($reported.Output.Trim())', the package says $installedVersion"

  # The shim npm wrote is what a user types: it must be there and start the same CLI
  $prefix = (& npm config get prefix).ToString().Trim()
  $script:shimPath = Join-Path $prefix 'workscribe.cmd'
  Assert-That (Test-Path -LiteralPath $script:shimPath) "npm wrote no workscribe.cmd in $prefix"
  $viaShim = Invoke-Process -File $script:shimPath -Arguments @('--version')
  Assert-Exited $viaShim 'workscribe.cmd --version'
  Assert-That ($viaShim.Output.Trim() -eq $installedVersion) "workscribe.cmd --version said '$($viaShim.Output.Trim())', the package says $installedVersion"
}

function Find-ProfileFile {
  $asked = Invoke-Process -File $shellExecutable -Arguments @('-NoLogo', '-NoProfile', '-Command', '$PROFILE.CurrentUserAllHosts')
  Assert-Exited $asked "$shellExecutable asking for its profile"
  $script:profileFile = $asked.Output.Trim()
  Assert-That ($script:profileFile.Length -gt 0) "$shellExecutable gave no profile path"
}

function Install-Hook {
  $profileFolder = Split-Path -Parent $script:profileFile
  if (-not (Test-Path -LiteralPath $profileFolder)) { New-Item -ItemType Directory -Path $profileFolder -Force | Out-Null }
  Save-Profile
  # Added to what is there, never over it: the uninstall must leave this line, and the run puts the profile back
  Add-Content -LiteralPath $script:profileFile -Value $profileMarker -Encoding UTF8
  $initialised = Invoke-Workscribe @('init', '--shell', $Shell) -DeclinePromptsUntil 'Setup complete!' -TimeoutSeconds $InitTimeoutSeconds
  Assert-Exited $initialised 'init'
  # A prompt nobody answers ends `init` quietly with exit 0, so the end of its output is what shows it finished
  Assert-That ($initialised.Output.Contains('Setup complete!')) "init stopped before the end, probably at a prompt: $($initialised.Output)"
  $profileText = Get-Content -Raw -LiteralPath $script:profileFile
  Assert-That ($profileText.Contains($blockStart)) "The profile has no Workscribe block after init: $($initialised.Output)"
  Assert-That ($profileText.Contains($profileMarker)) 'init removed the profile text that was there'
  Assert-That (Test-Path -LiteralPath $hookFile) "init wrote no hook file at $hookFile"
}

# A session that loaded the profile and stays open, so the hook's files are in use while uninstalling
function Start-HeldSession {
  $readyFile = Join-Path $temporaryRoot 'session-ready'
  $holdScript = Join-Path $temporaryRoot 'hold-session.ps1'
  $profileLiteral = ConvertTo-PowerShellLiteral $script:profileFile
  $readyLiteral = ConvertTo-PowerShellLiteral $readyFile
  $stopLiteral = ConvertTo-PowerShellLiteral $stopFile
  $runAgainLiteral = ConvertTo-PowerShellLiteral $runAgainFile
  $ranAgainLiteral = ConvertTo-PowerShellLiteral $ranAgainFile
  Set-Content -LiteralPath $holdScript -Encoding UTF8 -Value @(
    ". $profileLiteral",
    "Set-Content -LiteralPath $readyLiteral -Value ready",
    "while (-not (Test-Path -LiteralPath $stopLiteral)) {",
    "  if ((Test-Path -LiteralPath $runAgainLiteral) -and -not (Test-Path -LiteralPath $ranAgainLiteral)) {",
    "    Add-History -InputObject ([pscustomobject]@{ CommandLine = 'after-uninstall'; ExecutionStatus = 'Completed'; StartExecutionTime = [DateTime]::Now.AddSeconds(-2); EndExecutionTime = [DateTime]::Now })",
    '    $null = prompt',
    "    Set-Content -LiteralPath $ranAgainLiteral -Value done",
    "  }",
    "  Start-Sleep -Milliseconds 200",
    "}")
  $script:holdSession = Start-Process -FilePath $shellExecutable -PassThru -WindowStyle Hidden -ArgumentList @(
    '-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$holdScript`"")
  $isReady = Wait-Until { (Test-Path -LiteralPath $readyFile) -or $script:holdSession.HasExited } $SessionReadySeconds
  Assert-That ($isReady -and (Test-Path -LiteralPath $readyFile)) 'The session that loads the profile never became ready'
  Assert-That (-not $script:holdSession.HasExited) 'The session that loads the profile exited'
}

# Two commands through the hook the way tests/shell/powershell-hook.test.ts does (history, then the prompt), then read back
function Invoke-CaptureSession {
  $working = Join-Path $temporaryRoot 'work'
  New-Item -ItemType Directory -Path $working | Out-Null
  $captureScript = Join-Path $temporaryRoot 'capture-session.ps1'
  $lines = @(". $(ConvertTo-PowerShellLiteral $script:profileFile)", "Set-Location -LiteralPath $(ConvertTo-PowerShellLiteral $working)")
  foreach ($command in @($firstCommand, $secondCommand)) {
    $lines += "Add-History -InputObject ([pscustomobject]@{ CommandLine = $(ConvertTo-PowerShellLiteral $command); ExecutionStatus = 'Completed'; StartExecutionTime = [DateTime]::Now.AddSeconds(-2); EndExecutionTime = [DateTime]::Now })"
    $lines += '$null = prompt'
  }
  Set-Content -LiteralPath $captureScript -Encoding UTF8 -Value $lines
  $session = Invoke-Process -File $shellExecutable -Arguments @('-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', $captureScript)
  Assert-Exited $session 'The capture session'

  # The hook's own background import may have taken the file already, so the import is run here and the events asked for until they show
  $script:events = $null
  $script:eventsProblem = ''
  $hasBoth = Wait-Until {
    param($deadline)
    try {
      $null = Invoke-Workscribe @('_ingest') -TimeoutSeconds (Get-SecondsLeft $deadline)
      $eventsRead = Invoke-Workscribe @('events', '--json') -TimeoutSeconds (Get-SecondsLeft $deadline)
    } catch {
      $script:eventsProblem = $_.Exception.Message
      return $false
    }
    if ($eventsRead.ExitCode -eq 0 -and $eventsRead.Output.Trim().StartsWith('{')) { $script:events = $eventsRead.Output | ConvertFrom-Json }
    return ($null -ne $script:events -and $script:events.total -ge 2)
  } $EventsDeadlineSeconds $PollSeconds
  $count = if ($script:events) { $script:events.total } else { 'no' }
  $spool = Get-ChildItem -LiteralPath $dataFolder -Recurse -Filter '*.jsonl*' -ErrorAction SilentlyContinue | ForEach-Object Name
  Assert-That $hasBoth "events --json held $count events, wanted 2. $script:eventsProblem Spool files: $($spool -join ', ')"
  $categories = @($script:events.events | ForEach-Object { $_.category })
  Assert-That ($categories -contains 'testing') "No testing event for '$firstCommand'; categories: $($categories -join ', ')"
  Assert-That ($categories -contains 'other') "No other event for '$secondCommand'; categories: $($categories -join ', ')"
}

function Test-StatusReport {
  $reported = Invoke-Workscribe @('status', '--shell', $Shell)
  Assert-Exited $reported 'status'
  # status says nothing when all is well, so the problems are the full messages of the PowerShell hook check
  foreach ($problem in @("The PowerShell hook isn't installed in your profile", 'Your PowerShell hook is from an older version',
      'sources a Workscribe hook file that is gone', 'The PowerShell hook turned itself off', "commands aren't being captured")) {
    Assert-That (-not $reported.Output.Contains($problem)) "status warned: $problem`n$($reported.Output)"
  }
  # and what it does say shows it read the data the two commands made
  Assert-That ($reported.Output -match 'Capture\s+active') "status did not say capture is active: $($reported.Output)"
  $total = [regex]::Match($reported.Output, 'Events total\s+(\d+)')
  Assert-That ($total.Success -and [int]$total.Groups[1].Value -ge 2) "status did not count the two events: $($reported.Output)"
}

function Invoke-HooksOnlyUninstall {
  Assert-That (-not $script:holdSession.HasExited) 'The open session ended before the uninstall'
  $removed = Invoke-Workscribe @('uninstall', '--hooks-only')
  Assert-Exited $removed 'uninstall --hooks-only'
  $profileText = Get-Content -Raw -LiteralPath $script:profileFile
  Assert-That (-not $profileText.Contains($blockStart)) 'The Workscribe block is still in the profile'
  Assert-That ($profileText.Contains($profileMarker)) "uninstall removed profile text that was not Workscribe's"
  Assert-That (-not (Test-Path -LiteralPath $hookFile)) "The hook file is still at $hookFile"
}

# A file nobody may delete makes the folder stay: the uninstall must say so, with a command that works once it is released
function Invoke-LockedUninstall {
  $lockedFile = Join-Path $dataFolder 'smoke-lock.txt'
  $script:heldLock = [IO.File]::Open($lockedFile, [IO.FileMode]::OpenOrCreate, [IO.FileAccess]::ReadWrite, [IO.FileShare]::None)
  # The one prompt of a full uninstall is whether to delete the data; a keypress answers it
  $removed = Invoke-Workscribe @('uninstall') -StdinText 'y' -TimeoutSeconds $InitTimeoutSeconds
  Assert-That ($removed.Output -notmatch 'Data kept') "The delete-data prompt was not answered: $($removed.Output)"
  Assert-Exited $removed 'uninstall with a locked file' 1
  # Each folder that stays gets its own command; the locked one must be among them
  $removalCommands = @([regex]::Matches($removed.Output + $removed.ErrorOutput, "Remove-Item -LiteralPath '[^']+' -Recurse -Force") | ForEach-Object Value)
  Assert-That ($removalCommands.Count -gt 0) "uninstall printed no Remove-Item command: $($removed.Output) $($removed.ErrorOutput)"
  Assert-That (@($removalCommands | Where-Object { $_.Contains($dataFolder) }).Count -gt 0) "uninstall printed no command for the locked folder $dataFolder`: $($removalCommands -join '; ')"
  $script:heldLock.Dispose()
  $script:heldLock = $null
  foreach ($removalCommand in $removalCommands) { Invoke-Expression $removalCommand }
  $left = @($storeFolders | Where-Object { Test-Path -LiteralPath $_ })
  Assert-That ($left.Count -eq 0) "The full uninstall and the printed commands left data in place: $($left -join ', ')"
}

# The hook the held session loaded is still in its memory: its next command must leave nothing behind
function Test-OpenSessionAfterUninstall {
  Assert-That (-not $script:holdSession.HasExited) 'The open session ended before it could run a command'
  Assert-That (Test-Path -LiteralPath $uninstalledFlag) "uninstall left no $uninstalledFlag"
  Set-Content -LiteralPath $runAgainFile -Value run
  Assert-That (Wait-Until { Test-Path -LiteralPath $ranAgainFile } $SessionReadySeconds) 'The open session never ran the command'
  $left = @($storeFolders | Where-Object { Test-Path -LiteralPath $_ })
  Assert-That ($left.Count -eq 0) "A command in the open session brought data back: $($left -join ', ')"
}

function Invoke-PackageUninstall {
  $ErrorActionPreference = 'Continue'
  $uninstalled = & npm uninstall -g '@workscribe/cli' 2>&1
  Assert-That ($LASTEXITCODE -eq 0) "npm uninstall -g failed: $uninstalled"
  Assert-That (-not (Test-Path -LiteralPath $script:shimPath)) "The shim is still at $script:shimPath"
  Assert-That (-not (Test-Path -LiteralPath $script:workscribeScript)) "The package is still at $script:workscribeScript"
}

function Stop-HeldSession {
  if (-not $script:holdSession -or $script:holdSession.HasExited) { return }
  Set-Content -LiteralPath $stopFile -Value stop
  if (-not $script:holdSession.WaitForExit($SessionStopMilliseconds)) { $script:holdSession.Kill() }
}

try {
  Invoke-Step 'the machine has no Workscribe data to lose' { Assert-NoExistingStore }
  Invoke-Step 'pack and install the tarball' { Install-Tarball }
  Invoke-Step 'find the PowerShell profile' { Find-ProfileFile }
  Invoke-Step 'init installs the hook into the profile' { Install-Hook }
  Invoke-Step 'a session that loaded the hook stays open' { Start-HeldSession }
  Invoke-Step 'two commands go through the hook and come back from events' { Invoke-CaptureSession }
  Invoke-Step 'status names no problem with the hook' { Test-StatusReport }
  Invoke-Step 'uninstall --hooks-only, with the session still open' { Invoke-HooksOnlyUninstall }
  Invoke-Step 'a full uninstall reports a folder that stays locked, and its command works' { Invoke-LockedUninstall }
  Invoke-Step 'a command in the open session brings nothing back' { Test-OpenSessionAfterUninstall }
  Invoke-Step 'npm uninstall -g removes the package' { Invoke-PackageUninstall }
} finally {
  if ($script:heldLock) { $script:heldLock.Dispose() }
  Restore-Profile
  # The marker as it was: this run's uninstall leaves one, and its `init` removes one that was there
  if (-not $hadUninstalledFlag -and (Test-Path -LiteralPath $uninstalledFlag)) { Remove-Item -LiteralPath $uninstalledFlag -Force }
  if ($hadUninstalledFlag -and -not (Test-Path -LiteralPath $uninstalledFlag)) { New-Item -ItemType File -Path $uninstalledFlag | Out-Null }
  if (-not $KeepOpen) {
    Stop-HeldSession
    Remove-Item -LiteralPath $temporaryRoot -Recurse -Force -ErrorAction SilentlyContinue
  }
  Write-StepSummary
}
