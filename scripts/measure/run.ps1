# Runs every measurement of WOR-229 on this machine and prints the table of RFC §10 numbers.
#   pwsh -File scripts/measure/run.ps1 [-Before <ref>] [-After <ref>]
# or, in Windows PowerShell 5.1:
#   powershell -ExecutionPolicy Bypass -File scripts\measure\run.ps1
# Needs Node 22, git and, for the PowerShell numbers, pwsh 7 and/or Windows PowerShell 5.1. Results go to
# measurements/<timestamp>/ (git-ignored).
param(
  # The commit before WOR-224 (hook version 2: `git rev-parse` before every command, git-before from the hook)
  [string]$Before = 'ddfcdbe^',
  [string]$After = 'HEAD',
  [string]$OutDir
)

$ErrorActionPreference = 'Stop'
$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$measure = Join-Path $repoRoot 'scripts\measure'
if (-not $OutDir) { $OutDir = Join-Path $repoRoot ('measurements\' + (Get-Date -Format 'yyyyMMdd-HHmmss')) }
New-Item -ItemType Directory -Path $OutDir -Force | Out-Null

function Invoke-Node {
  & node @args
  if ($LASTEXITCODE -ne 0) { throw ('node ' + ($args -join ' ') + ' failed with exit code ' + $LASTEXITCODE) }
}

# A ref the caret of which cmd.exe or a shell could eat is resolved to a commit first
function Resolve-Ref([string]$Ref) {
  $commit = (& git -C $repoRoot rev-parse $Ref).Trim()
  if ($LASTEXITCODE -ne 0) { throw "Not a git ref: $Ref" }
  return $commit
}

foreach ($side in @(@('before', $Before), @('after', $After))) {
  $name = $side[0]
  $commit = Resolve-Ref $side[1]
  Write-Host "== $name ($commit): build and measure capture"
  $prepared = & node (Join-Path $measure 'prepare.mjs') --ref $commit | Select-Object -Last 1
  if ($LASTEXITCODE -ne 0 -or -not $prepared) { throw "Could not build $commit" }
  $checkout = $prepared.Trim()
  try {
    Invoke-Node (Join-Path $measure 'capture-baseline.mjs') --root $checkout --out (Join-Path $OutDir "$name.capture.json")
    Invoke-Node (Join-Path $measure 'ingest-throughput.mjs') --root $checkout --out (Join-Path $OutDir "$name.ingest.json")
  } finally {
    & node (Join-Path $measure 'prepare.mjs') --remove $checkout
  }
}

# The PowerShell numbers belong to the edition, not to a ref
$editions = @()
$pwsh = Get-Command pwsh -ErrorAction SilentlyContinue
if ($pwsh) { $editions += , @('pwsh7', $pwsh.Source) }
$windowsPowerShell = Get-Command powershell.exe -ErrorAction SilentlyContinue
if ($windowsPowerShell) { $editions += , @('powershell5', $windowsPowerShell.Source) }
foreach ($edition in $editions) {
  Write-Host ("== " + $edition[0] + ": prompt and DPAPI")
  & $edition[1] -NoProfile -ExecutionPolicy Bypass -File (Join-Path $measure 'prompt-and-dpapi.ps1') -OutFile (Join-Path $OutDir ($edition[0] + '.json'))
  if ($LASTEXITCODE -ne 0) { throw ($edition[0] + ' measurement failed') }
}

# What the import pays to decrypt, from Node (WOR-236); this repo's own source and shell/spool-crypto.ps1
Write-Host '== decrypt from Node'
Invoke-Node (Join-Path $measure 'decrypt-from-node.mjs') --out (Join-Path $OutDir 'decrypt-from-node.json')

$report = (& node (Join-Path $measure 'summarize.mjs') --dir $OutDir) -join "`n"
[IO.File]::WriteAllText((Join-Path $OutDir 'report.md'), $report)
Write-Host $report
if ($env:GITHUB_STEP_SUMMARY) { Add-Content -Path $env:GITHUB_STEP_SUMMARY -Value $report }
Write-Host "Results: $OutDir"
