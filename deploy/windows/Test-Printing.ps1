param([Parameter(Mandatory)][string]$Python,[Parameter(Mandatory)][string]$Directory,[switch]$VirtualSpooler)
$ErrorActionPreference='Stop'
$Directory=[IO.Path]::GetFullPath($Directory)
if (Test-Path -LiteralPath $Directory) { throw 'Use a new disposable test directory.' }
New-Item -ItemType Directory -Path $Directory | Out-Null
$pdf=Join-Path $Directory 'proof.pdf'
& $Python -c 'from reportlab.pdfgen.canvas import Canvas; import sys; p=Canvas(sys.argv[1],pagesize=(612,792)); p.rect(100,100,283.4645669,283.4645669); p.showPage(); p.save()' $pdf
if ($LASTEXITCODE -ne 0) { throw 'The scale proof could not be generated.' }
$job=@{pdf=$pdf;queue='Microsoft Print to PDF';name='Card Studio virtual test';width=215.9;height=279.4;paper='Letter';quality='standard';color='grayscale';landscape=$false;bounds=@{x=35;y=35;w=120;h=200}}
$request=Join-Path $Directory 'request.json'
$job | ConvertTo-Json | Set-Content -Encoding utf8 -LiteralPath $request
$winPS=Join-Path $env:SystemRoot 'System32/WindowsPowerShell/v1.0/powershell.exe'
$helper=Join-Path $PSScriptRoot 'Print-Page.ps1'
$raster=Join-Path $Directory 'original.png'
$render=& $winPS -NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -File $helper $request -ValidateOnly -RasterOutput $raster
if ($LASTEXITCODE -ne 0) { throw 'Windows PDF rendering failed.' }
$dimensions=$render | ConvertFrom-Json
if ($dimensions.width -ne 2550 -or $dimensions.height -ne 3300) { throw 'The Letter scale proof did not render at 300 pixels per inch.' }
Write-Output 'Windows PDF rendered a US Letter page at 2550 × 3300 pixels (300 PPI).'
if ($VirtualSpooler) {
    $printed=Join-Path $Directory 'virtual.pdf'
    $result=& $winPS -NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -File $helper $request -VirtualOutput $printed
    if ($LASTEXITCODE -ne 0 -or ($result | ConvertFrom-Json).status -ne 'submitted') { throw 'Windows virtual queue submission failed.' }
    $job.pdf=$printed
    $job | ConvertTo-Json | Set-Content -Encoding utf8 -LiteralPath $request
    $printedRaster=Join-Path $Directory 'printed.png'
    $null=& $winPS -NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -File $helper $request -ValidateOnly -RasterOutput $printedRaster
    if ($LASTEXITCODE -ne 0) { throw 'The saved virtual print output did not render.' }
    & $Python -c 'from PIL import Image, ImageOps; import sys; boxes=[ImageOps.invert(Image.open(f).convert("L")).point(lambda p: 255 if p>128 else 0).getbbox() for f in sys.argv[1:]]; print("Original and virtual spooler bounding boxes:",boxes); assert all(abs(a-b)<=3 for a,b in zip(*boxes)), boxes' $raster $printedRaster
    if ($LASTEXITCODE -ne 0) { throw 'The physical position or scale changed in the Windows virtual print path.' }
    Write-Output 'The virtual spooler round trip retained the position and size to within three pixels (0.254 mm at 300 PPI).'
}
