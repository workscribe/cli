# Measures, in the PowerShell edition that runs it (pwsh 7 or Windows PowerShell 5.1), what RFC §10 asks about the
# prompt and about DPAPI (WOR-229):
#   - the time a prototype in-process hook adds to the prompt, with and without encrypting the record
#   - DPAPI cost per record, for both methods: ConvertFrom-SecureString and ProtectedData.Protect
#   - the cost of loading DPAPI at shell start, in a fresh process
# Writes one JSON file. Valid in both editions: no &&, no ?:, no ?. and no other PowerShell 7 syntax.
param(
  [Parameter(Mandatory = $true)][string]$OutFile,
  [int]$PromptCalls = 500,
  [int]$DpapiRecords = 1000,
  [int]$ColdLoadSamples = 20
)

$ErrorActionPreference = 'Stop'
$PROMPT_WARMUP_CALLS = 20
$ON_WINDOWS = [Environment]::OSVersion.Platform -eq 'Win32NT'

function Get-Percentile([double[]]$Values, [double]$Fraction) {
  if ($Values.Count -eq 0) { return $null }
  $sorted = @($Values | Sort-Object)
  $rank = [int][Math]::Ceiling($Fraction * $sorted.Count)
  $index = [Math]::Min($sorted.Count, [Math]::Max(1, $rank)) - 1
  return [double]$sorted[$index]
}

function Get-Summary([double[]]$Values) {
  $total = 0.0
  foreach ($value in $Values) { $total += $value }
  return [ordered]@{
    count = $Values.Count
    mean  = $total / [Math]::Max(1, $Values.Count)
    p50   = Get-Percentile $Values 0.5
    p95   = Get-Percentile $Values 0.95
    max   = ($Values | Measure-Object -Maximum).Maximum
  }
}

# Milliseconds each call of the block takes, after a warm-up
function Measure-Calls([scriptblock]$Block, [int]$Count, [int]$Warmup) {
  for ($call = 0; $call -lt $Warmup; $call++) { & $Block | Out-Null }
  $timings = New-Object 'System.Collections.Generic.List[double]'
  $stopwatch = New-Object Diagnostics.Stopwatch
  for ($call = 0; $call -lt $Count; $call++) {
    $stopwatch.Restart()
    & $Block | Out-Null
    $stopwatch.Stop()
    $timings.Add($stopwatch.Elapsed.TotalMilliseconds)
  }
  return , $timings.ToArray()
}

# --- DPAPI -------------------------------------------------------------------------------------------------------

function Protect-WithSecureString([string]$Text) {
  $secure = ConvertTo-SecureString -String $Text -AsPlainText -Force
  return ConvertFrom-SecureString -SecureString $secure
}

function Unprotect-WithSecureString([string]$Encrypted) {
  $secure = ConvertTo-SecureString -String $Encrypted
  $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
  try { return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer) }
  finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer) }
}

function Protect-WithProtectedData([string]$Text) {
  $bytes = [Text.Encoding]::UTF8.GetBytes($Text)
  $scope = [Security.Cryptography.DataProtectionScope]::CurrentUser
  return [Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Protect($bytes, $null, $scope))
}

function Unprotect-WithProtectedData([string]$Encrypted) {
  $scope = [Security.Cryptography.DataProtectionScope]::CurrentUser
  $bytes = [Security.Cryptography.ProtectedData]::Unprotect([Convert]::FromBase64String($Encrypted), $null, $scope)
  return [Text.Encoding]::UTF8.GetString($bytes)
}

# --- The prototype hook ------------------------------------------------------------------------------------------

function Find-GitHead([string]$Directory) {
  $current = $Directory
  while ($current) {
    $head = [IO.Path]::Combine($current, '.git', 'HEAD')
    if ([IO.File]::Exists($head)) { return $head }
    $current = [IO.Path]::GetDirectoryName($current)
  }
  return $null
}

# What the real hook will do per prompt (RFC §3): read the last history entry and the status, find the branch from
# .git/HEAD without starting git, and append one line to the session's spool file. $Protect, when given, encrypts it.
function Invoke-PrototypeHook([string]$SpoolFile, [bool]$Succeeded, [int]$NativeExit, [scriptblock]$Protect) {
  $last = Get-History -Count 1
  $command = ''
  if ($last) { $command = [string]$last.CommandLine }
  $branch = ''
  $head = Find-GitHead (Get-Location).ProviderPath
  if ($head) { $branch = ([IO.File]::ReadAllText($head)).Trim() }
  $escaped = $command.Replace('\', '\\').Replace('"', '\"')
  $line = '{"c":"' + $escaped + '","x":' + $NativeExit + ',"ok":' + $Succeeded.ToString().ToLower() + ',"b":"' + $branch + '","w":"' + (Get-Location).ProviderPath.Replace('\', '\\') + '"}'
  if ($Protect) { $line = & $Protect $line }
  [IO.File]::AppendAllText($SpoolFile, $line + "`n")
}

# --- Run ---------------------------------------------------------------------------------------------------------

$scratch = Join-Path ([IO.Path]::GetTempPath()) ('workscribe-measure-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $scratch | Out-Null
$insideRepo = Join-Path $scratch 'repo\src'
New-Item -ItemType Directory -Path (Join-Path $scratch 'repo\.git') -Force | Out-Null
New-Item -ItemType Directory -Path $insideRepo -Force | Out-Null
[IO.File]::WriteAllText((Join-Path $scratch 'repo\.git\HEAD'), "ref: refs/heads/main`n")
$outsideRepo = Join-Path $scratch 'plain'
New-Item -ItemType Directory -Path $outsideRepo | Out-Null
$spool = Join-Path $scratch 'spool.jsonl'

$historyAvailable = $true
try {
  Add-History -InputObject ([pscustomobject]@{
      CommandLine        = 'git commit -m "wip: measure the prompt"'
      ExecutionStatus    = 'Completed'
      StartExecutionTime = [DateTime]::Now
      EndExecutionTime   = [DateTime]::Now
    })
  if (-not (Get-History -Count 1)) { $historyAvailable = $false }
} catch {
  $historyAvailable = $false
}

$edition = $PSVersionTable.PSEdition
$result = [ordered]@{
  edition = $edition
  version = $PSVersionTable.PSVersion.ToString()
  windows = $ON_WINDOWS
  historyAvailable = $historyAvailable
  defenderRealtimeMonitoring = $null
}
try { $result.defenderRealtimeMonitoring = -not (Get-MpPreference).DisableRealtimeMonitoring } catch { }

# Prompt overhead, without encryption
Push-Location $insideRepo
$result.promptInRepo = Get-Summary (Measure-Calls { Invoke-PrototypeHook $spool $true 0 $null } $PromptCalls $PROMPT_WARMUP_CALLS)
Pop-Location
Push-Location $outsideRepo
$result.promptOutsideRepo = Get-Summary (Measure-Calls { Invoke-PrototypeHook $spool $true 0 $null } $PromptCalls $PROMPT_WARMUP_CALLS)
Pop-Location

if ($ON_WINDOWS) {
  Add-Type -AssemblyName System.Security
  $records = @{
    small = '{"c":"git commit -m \"wip\"","x":0,"ok":true,"b":"ref: refs/heads/main","w":"C:\\Users\\dev\\api"}'
    large = '{"c":"' + ('x' * 1000) + '","x":0,"ok":true,"b":"main","w":"C:\\Users\\dev\\api"}'
  }
  $dpapi = [ordered]@{}
  foreach ($size in @('small', 'large')) {
    $record = $records[$size]
    $encryptedSecure = Protect-WithSecureString $record
    $encryptedData = Protect-WithProtectedData $record
    $dpapi[$size] = [ordered]@{
      bytes = $record.Length
      secureStringEncrypt = Get-Summary (Measure-Calls { Protect-WithSecureString $record } $DpapiRecords 20)
      secureStringDecrypt = Get-Summary (Measure-Calls { Unprotect-WithSecureString $encryptedSecure } $DpapiRecords 20)
      protectedDataEncrypt = Get-Summary (Measure-Calls { Protect-WithProtectedData $record } $DpapiRecords 20)
      protectedDataDecrypt = Get-Summary (Measure-Calls { Unprotect-WithProtectedData $encryptedData } $DpapiRecords 20)
    }
  }
  $result.dpapi = $dpapi

  # The prompt with each method added, in the repo
  Push-Location $insideRepo
  $withSecure = { param($text) Protect-WithSecureString $text }
  $withData = { param($text) Protect-WithProtectedData $text }
  $result.promptInRepoSecureString = Get-Summary (Measure-Calls { Invoke-PrototypeHook $spool $true 0 $withSecure } $PromptCalls $PROMPT_WARMUP_CALLS)
  $result.promptInRepoProtectedData = Get-Summary (Measure-Calls { Invoke-PrototypeHook $spool $true 0 $withData } $PromptCalls $PROMPT_WARMUP_CALLS)
  Pop-Location

  # Cost at shell start: a fresh process per sample, with nothing, with the assembly alone, with the assembly and a first Protect call, with a first ConvertFrom-SecureString
  $executable = (Get-Process -Id $PID).Path
  $startups = [ordered]@{
    nothing      = '$null'
    cmdletOnly   = '[void](Get-Date)'
    assemblyOnly = 'Add-Type -AssemblyName System.Security; [void][Security.Cryptography.DataProtectionScope]::CurrentUser'
    protectedData = 'Add-Type -AssemblyName System.Security; [void][Security.Cryptography.ProtectedData]::Protect([byte[]](1, 2, 3), $null, [Security.Cryptography.DataProtectionScope]::CurrentUser)'
    secureString = '$s = ConvertTo-SecureString -String x -AsPlainText -Force; [void](ConvertFrom-SecureString -SecureString $s)'
  }
  $samples = @{}
  foreach ($name in $startups.Keys) { $samples[$name] = New-Object 'System.Collections.Generic.List[double]' }
  $stopwatch = New-Object Diagnostics.Stopwatch
  for ($sample = -2; $sample -lt $ColdLoadSamples; $sample++) {
    foreach ($name in $startups.Keys) {
      $stopwatch.Restart()
      & $executable -NoProfile -NonInteractive -Command $startups[$name] | Out-Null
      $stopwatch.Stop()
      if ($sample -ge 0) { $samples[$name].Add($stopwatch.Elapsed.TotalMilliseconds) }
    }
  }
  $nothing = Get-Summary $samples['nothing'].ToArray()
  $cmdletOnly = Get-Summary $samples['cmdletOnly'].ToArray()
  $assemblyOnly = Get-Summary $samples['assemblyOnly'].ToArray()
  $protectedData = Get-Summary $samples['protectedData'].ToArray()
  $secureString = Get-Summary $samples['secureString'].ToArray()
  $result.coldLoad = [ordered]@{
    nothing = $nothing
    cmdletOnly = $cmdletOnly
    assemblyOnly = $assemblyOnly
    protectedData = $protectedData
    secureString = $secureString
    addedByCmdletOnlyMs = [ordered]@{ p50 = $cmdletOnly.p50 - $nothing.p50; p95 = $cmdletOnly.p95 - $nothing.p95 }
    # Every cost below is against a process that ran a first cmdlet too: any shell pays that one (about 80-130 ms of
    # startup), so what a profile adds is what comes after it
    addedByAssemblyOnlyMs = [ordered]@{ p50 = $assemblyOnly.p50 - $cmdletOnly.p50; p95 = $assemblyOnly.p95 - $cmdletOnly.p95 }
    addedByProtectedDataMs = [ordered]@{ p50 = $protectedData.p50 - $cmdletOnly.p50; p95 = $protectedData.p95 - $cmdletOnly.p95 }
    addedBySecureStringMs = [ordered]@{ p50 = $secureString.p50 - $cmdletOnly.p50; p95 = $secureString.p95 - $cmdletOnly.p95 }
  }
}

[IO.File]::WriteAllText($OutFile, ($result | ConvertTo-Json -Depth 8))
Remove-Item -Recurse -Force $scratch -ErrorAction SilentlyContinue
