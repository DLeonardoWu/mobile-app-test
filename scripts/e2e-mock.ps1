# Offline end-to-end test using mock adb.
# Flow: standardize -> asset import -> device find -> sediment anchor -> replay plan -> observation
# Usage: pwsh scripts/e2e-mock.ps1
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
Set-Location $root

$env:MTEST_ADB = Join-Path $PSScriptRoot 'mock-adb.cmd'
$env:MTEST_ASSETS_DIR = Join-Path $env:TEMP ("mtest-e2e-" + (Get-Random))

Write-Host "== 1. standardize ==" -ForegroundColor Cyan
node src/cli.ts standardize fixtures/mock-001.case.yaml

Write-Host "== 2. asset import ==" -ForegroundColor Cyan
node src/cli.ts asset import --case fixtures/mock-001.case.yaml

Write-Host "== 3. device find (mock) ==" -ForegroundColor Cyan
node src/cli.ts device find mock-1 --kind text --value "Connected devices"

Write-Host "== 4. sediment anchor ==" -ForegroundColor Cyan
node src/cli.ts sediment anchor --app com.android.settings --page home --intent "tap the Connected devices item" --kind text --value "Connected devices"

Write-Host "== 5. replay plan (expect match) ==" -ForegroundColor Cyan
node src/cli.ts replay plan --app com.android.settings --flow MOCK-001

Write-Host "== 6. sediment observation ==" -ForegroundColor Cyan
node src/cli.ts sediment observation --app com.android.settings --flow MOCK-001 --result pass

Write-Host "e2e-mock OK" -ForegroundColor Green
