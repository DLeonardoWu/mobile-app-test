# Offline integration test. All writes are confined to a new test directory.
$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot -Parent)
$tempRoot = Join-Path $env:TEMP ("mtest-e2e-" + [guid]::NewGuid())
$env:MTEST_TEAM_REMOTE = ''
$env:MTEST_TEAM_ROLE = 'admin'
$env:MTEST_ADB = Join-Path $PSScriptRoot 'mock-adb.cmd'
$env:MTEST_ASSETS_DIR = Join-Path $tempRoot 'assets'
$env:MTEST_REPORTS_DIR = Join-Path $tempRoot 'reports'
$env:MTEST_MOCK_STATE = Join-Path $tempRoot 'state.json'
$env:MTEST_DATA_FILE = Join-Path $tempRoot 'data.yaml'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)

function Invoke-MtestJson {
  $output = & node --experimental-strip-types src/cli.ts --json @args
  if ($LASTEXITCODE -ne 0) { throw "CLI failed ($LASTEXITCODE): $args" }
  $result = ($output -join [Environment]::NewLine) | ConvertFrom-Json
  if ($result.ok -ne $true) { throw "Unexpected result: $args" }
  return $result
}

$case = 'fixtures/mock-001.case.yaml'
$app = 'com.example'
$flow = 'MOCK-001'
$initial = Invoke-MtestJson standardize $case
if ($initial.replayReady) { throw 'New case must require exploration' }
$null = Invoke-MtestJson asset import --case $case
$target = Invoke-MtestJson device find mock-1 --kind id --value btn_go
if ($target.x -ne 200 -or $target.y -ne 250) { throw 'Unexpected coordinates' }
$null = Invoke-MtestJson sediment anchor --app $app --page home --intent 'go to detail' --kind resource-id --value btn_go
$null = Invoke-MtestJson standardize $case --replay
$plan = Invoke-MtestJson replay plan --app $app --flow $flow
if (!$plan.replayReady -or !$plan.steps[0].matched) { throw 'Unbound step' }
$run = Invoke-MtestJson replay run --app $app --flow $flow --serial mock-1
if ($run.steps.Count -ne 1 -or !$run.steps[0].assertions[0].ok) { throw 'Missing assertion' }
$report = Invoke-MtestJson report show $run.runId
if ($report.run.meta.result -ne 'pass' -or !$report.run.steps[0].assertions[0].ok) { throw 'Report mismatch' }
$null = Invoke-MtestJson sediment observation --app $app --flow $flow --result $report.run.meta.result
Write-Host "e2e-mock OK ($tempRoot)" -ForegroundColor Green
