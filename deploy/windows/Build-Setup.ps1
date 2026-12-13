[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Python,
    [string]$OutputDirectory = (Join-Path $PSScriptRoot '../../output/setup'),
    [string]$CacheDirectory = (Join-Path $PSScriptRoot '../../output/runtime-cache')
)
$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
$revision = git -C $root rev-parse HEAD
if ($LASTEXITCODE -ne 0 -or $revision -notmatch '^[a-f0-9]{40}$') { throw 'A published Git revision is required.' }
if (git -C $root status --porcelain --untracked-files=normal) { throw 'Commit the checkout before building a release.' }
$OutputDirectory = [IO.Path]::GetFullPath($OutputDirectory)
$CacheDirectory = [IO.Path]::GetFullPath($CacheDirectory)
New-Item -ItemType Directory -Force -Path $OutputDirectory,$CacheDirectory | Out-Null
Add-Type -AssemblyName System.IO.Compression.FileSystem

function Receive-Archive([string]$Url,[string]$Path,[string]$Sha256) {
    if (-not (Test-Path -LiteralPath $Path)) {
        $partial = "$Path.download"
        try {
            Invoke-WebRequest -Uri $Url -OutFile $partial -UseBasicParsing -TimeoutSec 180
            Move-Item -LiteralPath $partial -Destination $Path
        } finally {
            if (Test-Path -LiteralPath $partial) { Remove-Item -LiteralPath $partial }
        }
    }
    $actual = (Get-FileHash -Algorithm SHA256 -LiteralPath $Path).Hash.ToLowerInvariant()
    if ($Sha256 -and $actual -ne $Sha256) { throw "Unexpected checksum for $Path" }
    return $actual
}

$nodeZip = Join-Path $CacheDirectory 'node.zip'
$pythonZip = Join-Path $CacheDirectory 'python.zip'
$sourceZip = Join-Path $CacheDirectory "$revision-source.zip"
$sourceUrl = "https://codeload.github.com/ghettodude93/Printing-and-Cutting/zip/$revision"
$sourceHash = Receive-Archive $sourceUrl $sourceZip ''
$null = Receive-Archive 'https://nodejs.org/dist/v24.23.0/node-v24.23.0-win-x64.zip' $nodeZip '7f8cb5585b380e593928948c25f94dedea987f5f5a8d51fbbf3b2a1511cc8772'
$null = Receive-Archive 'https://www.python.org/ftp/python/3.11.9/python-3.11.9-embed-amd64.zip' $pythonZip '009d6bf7e3b2ddca3d784fa09f90fe54336d5b60f0e0f305c37f400bf83cfd3b'
$archive = [IO.Compression.ZipFile]::OpenRead($sourceZip)
try {
    $prefix = "Printing-and-Cutting-$revision/"
    if (-not $archive.GetEntry($prefix + 'studio/windows-start.mjs')) { throw 'The pinned source archive is missing Card Studio.' }
} finally { $archive.Dispose() }

$temp = Join-Path $OutputDirectory ('build-' + [Guid]::NewGuid().ToString('N'))
$payload = Join-Path $temp 'payload'
$nodeHome = Join-Path $temp 'node-temp'
$pythonHome = Join-Path $payload 'runtime/python'
New-Item -ItemType Directory -Path $payload,$nodeHome,$pythonHome -Force | Out-Null
try {
    [IO.Compression.ZipFile]::ExtractToDirectory($nodeZip,$nodeHome)
    [IO.Compression.ZipFile]::ExtractToDirectory($pythonZip,$pythonHome)
    $nodeDist = Join-Path $nodeHome 'node-v24.23.0-win-x64'
    Copy-Item -LiteralPath (Join-Path $nodeDist 'node.exe') -Destination (Join-Path $payload 'runtime/node.exe')
    Copy-Item -LiteralPath (Join-Path $nodeDist 'LICENSE') -Destination (Join-Path $payload 'runtime/Node-LICENSE.txt')
    $packages = Join-Path $pythonHome 'packages'
    & $Python -c 'import sys, struct; assert sys.version_info[:2] == (3,11) and struct.calcsize("P")==8'
    if ($LASTEXITCODE -ne 0) { throw 'Build with Python 3.11 x64 to select matching Windows wheels.' }
    & $Python -m pip --isolated install --disable-pip-version-check --only-binary=:all: --no-compile --target $packages -r (Join-Path $PSScriptRoot 'requirements-standalone.txt')
    if ($LASTEXITCODE -ne 0) { throw 'Could not stage the pinned Python packages.' }
    @('python311.zip','.','packages','..\..','..\..\studio') | Set-Content -LiteralPath (Join-Path $pythonHome 'python311._pth') -Encoding ascii
    & (Join-Path $pythonHome 'python.exe') -c 'import PIL,reportlab,numpy,sqlite3'
    if ($LASTEXITCODE -ne 0) { throw 'The private runtime dependency test failed.' }

    $binaries = Join-Path $temp 'binaries'
    & (Join-Path $PSScriptRoot 'Build-Launcher.ps1') -OutputDirectory $binaries
    Copy-Item -LiteralPath (Join-Path $binaries 'Card-Studio.exe') -Destination $payload
    Copy-Item -LiteralPath (Join-Path $binaries 'PortraitUsb.exe') -Destination (Join-Path $payload 'runtime')
    $bundle = Join-Path $temp 'runtime.zip'
    [IO.Compression.ZipFile]::CreateFromDirectory($payload,$bundle,[IO.Compression.CompressionLevel]::Optimal,$false)
    $buildInfo = Join-Path $temp 'BuildInfo.cs'
    @"
internal static class BuildInfo {
  public const string Revision = "$revision";
  public const string SourceUrl = "$sourceUrl";
  public const string SourcePrefix = "$prefix";
  public const string SourceHash = "$sourceHash";
}
"@ | Set-Content -Encoding ascii -LiteralPath $buildInfo
    $compiler = Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
    $installer = Join-Path $OutputDirectory ('Card-Studio-Setup-' + $revision.Substring(0,12) + '-x64.exe')
    & $compiler /nologo /target:winexe /platform:x64 /optimize+ /reference:System.Windows.Forms.dll /reference:System.Drawing.dll /reference:System.IO.Compression.dll /reference:System.IO.Compression.FileSystem.dll "/resource:$bundle,CardStudio.Runtime.zip" "/out:$installer" (Join-Path $PSScriptRoot 'Setup.cs') $buildInfo
    if ($LASTEXITCODE -ne 0) { throw 'Setup compilation failed.' }
    (Get-FileHash -Algorithm SHA256 -LiteralPath $installer).Hash.ToLowerInvariant() + '  ' + (Split-Path -Leaf $installer) |
        Set-Content -Encoding ascii -LiteralPath (Join-Path $OutputDirectory 'SHA256SUMS.txt')
    Write-Output $installer
} finally {
    $temporaryPath = (Resolve-Path -LiteralPath $temp).Path
    if (-not $temporaryPath.StartsWith($OutputDirectory.TrimEnd('\','/') + [IO.Path]::DirectorySeparatorChar,[StringComparison]::OrdinalIgnoreCase)) { throw 'Temporary build path is outside the output directory.' }
    Remove-Item -LiteralPath $temporaryPath -Recurse -Force
}
