# Phase 5 E4 — fail-closed Phase 1-4 regression suite runner.
#
# SAFETY CONTRACT:
#  - DATABASE_URL is read ONLY from <repo>/.env.test.
#  - The database name is asserted to be exactly innowit_one_phase5_test
#    BEFORE vitest starts. Production innowit_one is explicitly rejected.
#  - The URL is exported to the child process, so dotenv in server code cannot
#    silently fall back to .env (production).
#  - Secrets are never printed; only host/port/db/user are echoed.
param(
  [Parameter(Mandatory = $true)][string]$Repo,
  [Parameter(Mandatory = $true)][string]$Label,
  [Parameter(Mandatory = $true)][string[]]$Files,
  [Parameter(Mandatory = $true)][string]$Log
)

$ErrorActionPreference = 'Stop'
$allowed = 'innowit_one_phase5_test'

$envPath = Join-Path $Repo '.env.test'
if (-not (Test-Path $envPath)) { throw "ABORT: .env.test not found at $envPath" }

$line = Get-Content $envPath | Where-Object { $_ -match '^\s*DATABASE_URL\s*=' } | Select-Object -First 1
if (-not $line) { throw 'ABORT: DATABASE_URL not present in .env.test' }

$url = ($line -replace '^\s*DATABASE_URL\s*=\s*', '').Trim().Trim('"').Trim("'")
if ([string]::IsNullOrWhiteSpace($url)) { throw 'ABORT: DATABASE_URL in .env.test is empty' }

$uri = [System.Uri]$url
$dbName = $uri.AbsolutePath.TrimStart('/').Split('?')[0]
if ($dbName -eq 'innowit_one') { throw 'ABORT: production database innowit_one is explicitly blocked' }
if ($dbName -ne $allowed) { throw "ABORT: database '$dbName' is not the authorized test database '$allowed'" }

# Fail-closed proof: the same guard the test harness uses, executed before vitest.
$env:DATABASE_URL = $url

$target = "host=$($uri.Host) port=$($uri.Port) db=$dbName user=$($uri.UserInfo.Split(':')[0])"
Write-Output "[preflight] suite=$Label target=$target envFile=.env.test"

Push-Location $Repo
try {
  $vitestArgs = @('vitest', 'run') + $Files
  & npx @vitestArgs *> $Log
  $code = $LASTEXITCODE
  Write-Output "VITEST_EXIT=$code"
  Write-Output "LOG=$Log"
  if ($code -ne 0) { exit $code }
}
finally {
  Pop-Location
}
