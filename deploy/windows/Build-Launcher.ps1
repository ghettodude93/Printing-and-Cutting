[CmdletBinding()]
param(
    [string]$OutputDirectory = (Join-Path $PSScriptRoot '../../output/windows')
)
$ErrorActionPreference = 'Stop'
if ($env:OS -ne 'Windows_NT' -or -not [Environment]::Is64BitOperatingSystem) {
    throw 'Build the Windows launcher on a 64-bit Windows host.'
}
$compiler = Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
if (-not (Test-Path -LiteralPath $compiler)) {
    throw 'The Windows .NET Framework 4.x C# compiler is required.'
}
$OutputDirectory = [IO.Path]::GetFullPath($OutputDirectory)
New-Item -ItemType Directory -Path $OutputDirectory -Force | Out-Null
$repository = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
$revision = (git -C $repository rev-parse HEAD)
if ($LASTEXITCODE -ne 0) { throw 'Build from a Git checkout so the launcher can record a source revision.' }
if (git -C $repository status --porcelain --untracked-files=normal) { $revision += '-dirty' }
$executable = Join-Path $OutputDirectory 'Card-Studio.exe'
$usbHelper = Join-Path $OutputDirectory 'PortraitUsb.exe'
$version = Join-Path $OutputDirectory 'CardStudio-version.tmp.cs'
try {
    @"
using System.Reflection;
[assembly: AssemblyTitle("Card Studio")]
[assembly: AssemblyProduct("Card Studio")]
[assembly: AssemblyFileVersion("1.0.0.0")]
[assembly: AssemblyInformationalVersion("1.0.0-portrait4.3+$revision")]
"@ | Set-Content -Encoding ascii -LiteralPath $version
    $arguments = @('/nologo', '/target:winexe', '/platform:x64', '/optimize+', '/reference:System.Windows.Forms.dll',
        '/reference:System.Drawing.dll', "/out:$executable", (Join-Path $PSScriptRoot 'Launcher.cs'), $version)
    & $compiler @arguments
    if ($LASTEXITCODE -ne 0) { throw 'Windows launcher compilation failed.' }
    & $compiler /nologo /target:exe /platform:x64 /optimize+ "/out:$usbHelper" (Join-Path $PSScriptRoot 'PortraitUsb.cs') $version
    if ($LASTEXITCODE -ne 0) { throw 'Windows USB helper compilation failed.' }
    & $usbHelper self-test
    if ($LASTEXITCODE -ne 0) { throw 'Windows USB helper self-test failed.' }
    @($executable, $usbHelper) | ForEach-Object {
        (Get-FileHash -Algorithm SHA256 -LiteralPath $_).Hash.ToLowerInvariant() + '  ' + (Split-Path -Leaf $_)
    } | Set-Content -Encoding ascii -LiteralPath (Join-Path $OutputDirectory 'SHA256SUMS.txt')
    Write-Output $executable
} finally {
    Remove-Item -LiteralPath $version -ErrorAction SilentlyContinue
}
