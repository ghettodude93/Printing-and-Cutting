[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Python,
    [Parameter(Mandatory)][string]$Node,
    [string]$BuildDirectory = (Join-Path $PSScriptRoot '../../output/windows')
)
$ErrorActionPreference = 'Stop'
function Get-Executable([string]$value) {
    $resolved = (Resolve-Path -LiteralPath $value).Path
    if (-not (Test-Path -LiteralPath $resolved -PathType Leaf) -or [IO.Path]::GetExtension($resolved) -ne '.exe') {
        throw "Supply a path to an installed executable: $value"
    }
    return $resolved
}
$Python = Get-Executable $Python
$Node = Get-Executable $Node
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
$venv = Join-Path $root '.venv/Scripts/python.exe'
& $Python -c 'import sys,struct; assert sys.version_info[:2]==(3,11) and struct.calcsize("P")==8, "Use Python 3.11 x64"'
if ($LASTEXITCODE -ne 0) { throw 'Python 3.11 x64 is required for the pinned dependencies.' }
& $Node -e 'const [major,minor]=process.versions.node.split(".").map(Number); if(process.arch!=="x64"||major<22||(major===22&&minor<13))process.exit(1)'
if ($LASTEXITCODE -ne 0) { throw 'Use Node.js 22.13 or later, x64.' }
if (-not (Test-Path -LiteralPath $venv -PathType Leaf)) {
    & $Python -m venv (Join-Path $root '.venv')
    if ($LASTEXITCODE -ne 0) { throw 'Could not create the checkout-local Python environment.' }
}
& $venv -c 'import sys,struct; assert sys.version_info[:2]==(3,11) and struct.calcsize("P")==8'
if ($LASTEXITCODE -ne 0) { throw 'The existing checkout-local virtual environment uses a different Python version. Keep it as a backup and create a fresh 3.11 venv.' }
& $venv -m pip install -r (Join-Path $root 'requirements.txt')
if ($LASTEXITCODE -ne 0) { throw 'Could not install the checkout-local Python dependencies.' }
$BuildDirectory = [IO.Path]::GetFullPath($BuildDirectory)
& (Join-Path $PSScriptRoot 'Build-Launcher.ps1') -OutputDirectory $BuildDirectory
# Stage the new files under output so the checkout and older launcher stay available.
Copy-Item -LiteralPath $Node -Destination (Join-Path $BuildDirectory 'node.exe')
$root | Set-Content -Encoding utf8 -LiteralPath (Join-Path $BuildDirectory 'Card-Studio.root.txt')
@"
Card Studio Windows local build
Source root: $root
Python environment: $venv
Double-click Card-Studio.exe in this directory to start the checkout.
The dependency installation left the existing library unchanged.
"@ | Set-Content -Encoding utf8 -LiteralPath (Join-Path $BuildDirectory 'Local-Build.txt')
