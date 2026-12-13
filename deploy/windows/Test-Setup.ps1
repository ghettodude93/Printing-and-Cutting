[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Setup,
    [Parameter(Mandatory)][string]$TestDirectory
)
$ErrorActionPreference = 'Stop'
$Setup = (Resolve-Path -LiteralPath $Setup).Path
$TestDirectory = [IO.Path]::GetFullPath($TestDirectory)
if (Test-Path -LiteralPath $TestDirectory) { throw 'Choose a new disposable test directory.' }
New-Item -ItemType Directory -Path $TestDirectory | Out-Null
$env:CARD_STUDIO_SEED = '0'
$env:CARD_STUDIO_SETUP_LOG = Join-Path $TestDirectory 'setup-error.txt'

function Run-Setup([string]$Directory) {
    $env:CARD_STUDIO_SETUP_TEST_ROOT = $Directory
    $setupProcess = Start-Process -FilePath $Setup -ArgumentList '--smoke-install' -WindowStyle Hidden -PassThru -Wait
    if ($setupProcess.ExitCode -ne 0) {
        if (Test-Path -LiteralPath $env:CARD_STUDIO_SETUP_LOG) { Get-Content -LiteralPath $env:CARD_STUDIO_SETUP_LOG }
        throw "Setup smoke test failed with exit code $($setupProcess.ExitCode)."
    }
    return (Get-Content -LiteralPath (Join-Path $Directory 'current.txt') -Raw).Trim()
}

$env:CARD_STUDIO_SETUP_TEST_LEGACY = Join-Path $TestDirectory 'absent'
$cleanRoot = Join-Path $TestDirectory 'clean'
$clean = Run-Setup $cleanRoot
$cleanLibrary = Join-Path $clean 'library'
$db = Join-Path $cleanLibrary 'studio.sqlite'
if (-not (Test-Path -LiteralPath $db)) { throw 'Private runtime did not start Card Studio.' }
if (-not (Test-Path -LiteralPath (Join-Path $cleanRoot 'test-shortcuts/Card Studio/Card Studio.lnk'))) {
    throw 'Setup did not create a Card Studio shortcut.'
}
$expected = (Get-FileHash -LiteralPath $db).Hash
'Keep this exact path' | Set-Content -LiteralPath (Join-Path $cleanLibrary 'original-asset.txt')
Write-Output 'Clean install started with private runtimes and a Windows-only PATH.'

$env:CARD_STUDIO_SETUP_TEST_LEGACY = $clean
$upgradeRoot = Join-Path $TestDirectory 'upgrade'
$upgrade = Run-Setup $upgradeRoot
$boundLibrary = (Get-Content -LiteralPath (Join-Path $upgrade 'Card-Studio.library.txt') -Raw).Trim()
if ($boundLibrary -ne $cleanLibrary) { throw 'Upgrade changed the library path.' }
$backup = Get-ChildItem -LiteralPath (Join-Path $upgradeRoot 'backups') -Directory
if ($backup.Count -ne 1) { throw 'Expected one library backup.' }
if ((Get-FileHash -LiteralPath (Join-Path $backup.FullName 'studio.sqlite')).Hash -ne $expected) { throw 'Pre-upgrade database backup does not match.' }
if (-not (Test-Path -LiteralPath (Join-Path $backup.FullName 'original-asset.txt'))) { throw 'Asset backup missing.' }
if (-not (Test-Path -LiteralPath (Join-Path $clean 'Card-Studio.exe'))) { throw 'Previous launcher was removed.' }
if (-not (Test-Path -LiteralPath (Join-Path $upgradeRoot 'test-shortcuts/Card Studio/Previous Card Studio.lnk'))) {
    throw 'Setup did not create the previous version shortcut.'
}
Write-Output 'Upgrade retained the absolute library path, copied the original database and asset, and retained the previous launcher.'

$env:PORT = '0'
$env:CARD_STUDIO_SMOKE_LOG = Join-Path $TestDirectory 'activation-error.txt'
$launcher = Join-Path $upgrade 'Card-Studio.exe'
$hostProcess = Start-Process -FilePath $launcher -ArgumentList '--smoke-test','--activation-host-test' -WindowStyle Hidden -PassThru
try {
    Start-Sleep -Milliseconds 900
    $client = Start-Process -FilePath $launcher -ArgumentList '--smoke-test','--activation-test' -WindowStyle Hidden -PassThru -Wait
    if ($client.ExitCode -ne 0 -or -not $hostProcess.WaitForExit(30000) -or $hostProcess.ExitCode -ne 0) {
        if (Test-Path -LiteralPath $env:CARD_STUDIO_SMOKE_LOG) { Get-Content -LiteralPath $env:CARD_STUDIO_SMOKE_LOG }
        throw 'The second launch did not activate the first instance.'
    }
} finally {
    if (-not $hostProcess.HasExited) { Stop-Process -Id $hostProcess.Id }
}
Write-Output 'Second launch reused the first instance through its authenticated local pipe.'
$previous = Start-Process -FilePath (Join-Path $clean 'Card-Studio.exe') -ArgumentList '--smoke-test' -WindowStyle Hidden -PassThru -Wait
if ($previous.ExitCode -ne 0) { throw 'Previous installation could not reopen the retained library.' }
Write-Output 'Previous installed version still launches the retained library.'
