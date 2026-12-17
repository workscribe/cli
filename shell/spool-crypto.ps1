# Encrypts one spool record for the current Windows user (RFC §3.3 D2). The PowerShell hook dot-sources this file and
# appends what Protect-SpoolRecord returns as one line of its spool file; `workscribe _ingest` decrypts it.
# ProtectedData with CurrentUser scope was measured the faster of the two methods in both editions (WOR-229).
# Valid in PowerShell 7 and Windows PowerShell 5.1: no &&, no ?:, no ?. and no other PowerShell 7 syntax.
# Dot-sourcing a script file needs an execution policy that allows it (the default on Windows client is Restricted).
Add-Type -AssemblyName System.Security

function Protect-SpoolRecord {
  param([Parameter(Mandatory = $true)][string]$Json)
  $bytes = [System.Text.UTF8Encoding]::new($false).GetBytes($Json)
  $protected = [System.Security.Cryptography.ProtectedData]::Protect($bytes, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser)
  return [Convert]::ToBase64String($protected)
}
