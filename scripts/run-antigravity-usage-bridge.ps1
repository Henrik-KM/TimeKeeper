param(
  [switch]$Check
)

$ErrorActionPreference = 'Stop'
$RepoRoot = Resolve-Path (Join-Path $PSScriptRoot '..')
$NodeCommand = Get-Command node -ErrorAction Stop
$BridgePath = Join-Path $PSScriptRoot 'antigravity-usage-bridge.mjs'

if ($Check) {
  & $NodeCommand.Source $BridgePath --help
  if ($LASTEXITCODE -ne 0) {
    throw 'The Antigravity bridge requires Node.js 22.13 or later with built-in SQLite.'
  }
  exit 0
}

Set-Location $RepoRoot
& $NodeCommand.Source $BridgePath
exit $LASTEXITCODE
