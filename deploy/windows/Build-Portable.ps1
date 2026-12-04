[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$RuntimeDirectory,
    [Parameter(Mandatory)][string]$OutputDirectory
)
$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
$runtime = (Resolve-Path -LiteralPath $RuntimeDirectory).Path
$destination = [IO.Path]::GetFullPath($OutputDirectory)
if (Test-Path -LiteralPath $destination) { throw 'Choose a new portable output directory.' }
if (git -C $root status --porcelain --untracked-files=normal) { throw 'Commit the checkout before packaging.' }
$revision = git -C $root rev-parse HEAD
if ($LASTEXITCODE -ne 0 -or $revision -notmatch '^[a-f0-9]{40}$') { throw 'A Git checkout is required.' }
foreach ($file in @('node.exe','Node-LICENSE.txt','python/python.exe','python/python311._pth')) {
    if (-not (Test-Path -LiteralPath (Join-Path $runtime $file))) {
        throw "Use the runtime directory from a verified Card Studio Windows installation. Missing: $file"
    }
}

# Keep source and runtime together so no download or external runtime is needed to launch.
New-Item -ItemType Directory -Path $destination | Out-Null
$source = Join-Path $destination 'source-build.tar'
git -C $root archive --format=tar --output=$source $revision
if ($LASTEXITCODE -ne 0) { throw 'Source packaging failed.' }
tar.exe -xf $source -C $destination
if ($LASTEXITCODE -ne 0) { throw 'Source extraction failed.' }
Remove-Item -LiteralPath $source
$bundled = Join-Path $destination 'runtime'
New-Item -ItemType Directory -Path $bundled | Out-Null
foreach ($file in @('node.exe','Node-LICENSE.txt','python')) {
    Copy-Item -LiteralPath (Join-Path $runtime $file) -Destination $bundled -Recurse
}
& (Join-Path $PSScriptRoot 'Build-Launcher.ps1') -OutputDirectory $destination
Move-Item -LiteralPath (Join-Path $destination 'PortraitUsb.exe') -Destination $bundled
& (Join-Path $bundled 'python/python.exe') -c 'import PIL, numpy, reportlab, sqlite3'
if ($LASTEXITCODE -ne 0) { throw 'The bundled Python dependencies are incomplete.' }
$files = @('Card-Studio.exe','runtime/PortraitUsb.exe','runtime/node.exe','runtime/python/python.exe')
$files | ForEach-Object {
    (Get-FileHash -Algorithm SHA256 -LiteralPath (Join-Path $destination $_)).Hash.ToLowerInvariant() + "  $_"
} | Set-Content -LiteralPath (Join-Path $destination 'SHA256SUMS.txt') -Encoding ascii
$revision | Set-Content -LiteralPath (Join-Path $destination 'Card-Studio.revision.txt') -Encoding ascii
