param([Parameter(Mandatory)][string]$Request,[switch]$ValidateOnly,[switch]$Preview,[switch]$CaptureDriver,[switch]$PromptDriver,[switch]$QueueAction,[string]$VirtualOutput,[string]$RasterOutput)
$ErrorActionPreference = 'Stop'
if ($Preview -and -not $ValidateOnly) { throw 'A preview cannot submit a print job.' }
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$job = Get-Content -LiteralPath $Request -Encoding utf8 -Raw | ConvertFrom-Json
if ($QueueAction) {
    $matched=@(Get-PrintJob -PrinterName $job.queue -ErrorAction Stop | Where-Object DocumentName -CEQ $job.document)
    if ($matched.Count -ne 1) {
        @{status='not-in-queue'; detail='Windows has no matching pending job. Inspect the physical output.'} | ConvertTo-Json -Compress
        return
    }
    if ($job.cancel) {
        Remove-PrintJob -PrinterName $job.queue -ID $matched[0].ID -ErrorAction Stop
        @{status='cancel-requested'; detail='Windows accepted cancellation. Inspect for partly printed sheets.'} | ConvertTo-Json -Compress
    } else {
        @{status='in-queue'; detail=[string]$matched[0].JobStatus} | ConvertTo-Json -Compress
    }
    return
}

Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class CardStudioDevMode {
    [DllImport("kernel32.dll")] static extern IntPtr GlobalLock(IntPtr h);
    [DllImport("kernel32.dll")] static extern bool GlobalUnlock(IntPtr h);
    [DllImport("kernel32.dll")] static extern IntPtr GlobalFree(IntPtr h);
    [DllImport("kernel32.dll")] static extern UIntPtr GlobalSize(IntPtr h);
    [DllImport("kernel32.dll")] static extern IntPtr GlobalAlloc(uint flags, UIntPtr size);
    [DllImport("winspool.drv", CharSet=CharSet.Unicode, SetLastError=true)] static extern bool OpenPrinter(string name, out IntPtr printer, IntPtr defaults);
    [DllImport("winspool.drv", SetLastError=true)] static extern bool ClosePrinter(IntPtr printer);
    [DllImport("winspool.drv", CharSet=CharSet.Unicode, SetLastError=true)] static extern int DocumentProperties(
        IntPtr owner, IntPtr printer, string name, IntPtr output, IntPtr input, int mode);
    public static string Choose(string name,IntPtr owner) {
        const int Output=2, Prompt=4, Input=8, Ok=1, Cancel=2;
        IntPtr printer;
        if(!OpenPrinter(name,out printer,IntPtr.Zero)) throw new InvalidOperationException("Open the Epson print queue again.");
        IntPtr buffer=IntPtr.Zero;
        try {
            int capacity=DocumentProperties(IntPtr.Zero,printer,name,IntPtr.Zero,IntPtr.Zero,0);
            if(capacity<88 || capacity>131070) throw new InvalidOperationException("Invalid Epson driver settings.");
            buffer=Marshal.AllocHGlobal(capacity);
            if(DocumentProperties(IntPtr.Zero,printer,name,buffer,IntPtr.Zero,Output)!=Ok)
                throw new InvalidOperationException("Could not read the Epson settings.");
            // The prompted settings are returned to Card Studio only. No printer update flag is used.
            int result=DocumentProperties(owner,printer,name,buffer,buffer,Input|Output|Prompt);
            if(result==Cancel) return null;
            if(result!=Ok) throw new InvalidOperationException("The Epson settings dialog did not finish.");
            int count=(ushort)Marshal.ReadInt16(buffer,68)+(ushort)Marshal.ReadInt16(buffer,70);
            if(count<88 || count>capacity) throw new InvalidOperationException("Invalid Epson driver settings.");
            if((Marshal.ReadInt32(buffer,72)&16)!=0 && Marshal.ReadInt16(buffer,84)!=100)
                throw new InvalidOperationException("Choose Actual Size at 100 percent.");
            var bytes=new byte[count];
            Marshal.Copy(buffer,bytes,0,count);
            return Convert.ToBase64String(bytes);
        } finally {
            if(buffer!=IntPtr.Zero) Marshal.FreeHGlobal(buffer);
            ClosePrinter(printer);
        }
    }
    public static string Read(IntPtr h) {
        var p=GlobalLock(h);
        if(p==IntPtr.Zero) throw new InvalidOperationException("Could not read the Windows printer settings.");
        try {
            int count=(ushort)Marshal.ReadInt16(p,68)+(ushort)Marshal.ReadInt16(p,70);
            if(count<88 || (ulong)count>GlobalSize(h).ToUInt64()) throw new InvalidOperationException("Invalid Windows printer settings.");
            var data=new byte[count]; Marshal.Copy(p,data,0,count); return Convert.ToBase64String(data);
        } finally { GlobalUnlock(h); }
    }
    public static IntPtr Open(string data) {
        var bytes=Convert.FromBase64String(data);
        if(bytes.Length<88 || bytes.Length>131070 || BitConverter.ToUInt16(bytes,68)+BitConverter.ToUInt16(bytes,70)!=bytes.Length)
            throw new InvalidOperationException("Invalid saved Windows printer settings.");
        var h=GlobalAlloc(2,new UIntPtr((uint)bytes.Length));
        var p=GlobalLock(h);
        if(p==IntPtr.Zero) { Free(h); throw new InvalidOperationException("Could not load the saved printer settings."); }
        try { Marshal.Copy(bytes,0,p,bytes.Length); } finally { GlobalUnlock(h); }
        return h;
    }
    public static bool Compatible(IntPtr a,IntPtr b) {
        var first=GlobalLock(a);
        var second=GlobalLock(b);
        try {
            return first!=IntPtr.Zero && second!=IntPtr.Zero &&
                Marshal.ReadInt16(first,66)==Marshal.ReadInt16(second,66) &&
                Marshal.ReadInt16(first,68)==Marshal.ReadInt16(second,68) &&
                Marshal.ReadInt16(first,70)==Marshal.ReadInt16(second,70);
        } finally {
            if(first!=IntPtr.Zero) GlobalUnlock(a);
            if(second!=IntPtr.Zero) GlobalUnlock(b);
        }
    }
    public static bool Unscaled(IntPtr h) {
        var p=GlobalLock(h);
        if(p==IntPtr.Zero) return false;
        try {
            int fields=Marshal.ReadInt32(p,72);
            return (fields & 16)==0 || Marshal.ReadInt16(p,84)==100;
        } finally { GlobalUnlock(h); }
    }
    public static void Free(IntPtr h) { if(h!=IntPtr.Zero) GlobalFree(h); }
}
'@

Add-Type -AssemblyName System.Runtime.WindowsRuntime,System.Drawing
if ($CaptureDriver) {
    if ($PromptDriver) {
        Add-Type -AssemblyName System.Windows.Forms
        $owner=[Windows.Forms.Form]::new()
        $owner.Text='Card Studio - Epson preset'
        $owner.StartPosition=[Windows.Forms.FormStartPosition]::CenterScreen
        $owner.ShowInTaskbar=$true
        $owner.Size=[Drawing.Size]::new(380,110)
        $owner.TopMost=$true
        $label=[Windows.Forms.Label]::new()
        $label.Text='Choose your saved glossy preset in the Epson dialog.'
        $label.Dock=[Windows.Forms.DockStyle]::Fill
        $label.TextAlign=[Drawing.ContentAlignment]::MiddleCenter
        $owner.Controls.Add($label)
        try {
            $owner.Show()
            $owner.Activate()
            @{data=[CardStudioDevMode]::Choose($job.queue,$owner.Handle)} | ConvertTo-Json -Compress
        } finally { $owner.Dispose() }
        return
    }
    $printer=[Drawing.Printing.PrinterSettings]::new()
    $printer.PrinterName=$job.queue
    if (-not $printer.IsValid) { throw 'Card Studio: The saved Windows print queue is unavailable.' }
    $handle=$printer.GetHdevmode()
    try { @{data=[CardStudioDevMode]::Read($handle)} | ConvertTo-Json -Compress }
    finally { [CardStudioDevMode]::Free($handle) }
    return
}
[void][Windows.Storage.StorageFile,Windows.Storage,ContentType=WindowsRuntime]
[void][Windows.Data.Pdf.PdfDocument,Windows.Data.Pdf,ContentType=WindowsRuntime]
[void][Windows.Data.Pdf.PdfPageRenderOptions,Windows.Data.Pdf,ContentType=WindowsRuntime]
[void][Windows.Storage.Streams.InMemoryRandomAccessStream,Windows.Storage.Streams,ContentType=WindowsRuntime]
[void][Windows.Foundation.IAsyncAction,Windows.Foundation,ContentType=WindowsRuntime]
$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.IsGenericMethodDefinition -and $_.GetParameters().Count -eq 1 -and
    $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
} | Select-Object -First 1
$asAction = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and -not $_.IsGenericMethod -and $_.GetParameters().Count -eq 1 -and
    $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncAction'
} | Select-Object -First 1
function Wait-Result($Operation,[Type]$Type) {
    $task = $asTask.MakeGenericMethod($Type).Invoke($null,@($Operation))
    $task.GetAwaiter().GetResult()
}

$file = Wait-Result ([Windows.Storage.StorageFile]::GetFileFromPathAsync($job.pdf)) ([Windows.Storage.StorageFile])
$pdf = Wait-Result ([Windows.Data.Pdf.PdfDocument]::LoadFromFileAsync($file)) ([Windows.Data.Pdf.PdfDocument])
if ($pdf.PageCount -ne 1) { throw 'Card Studio: The print helper accepts exactly one saved PDF page.' }
$page = $pdf.GetPage(0)
$stream = [Windows.Storage.Streams.InMemoryRandomAccessStream]::new()
$document = [Drawing.Printing.PrintDocument]::new()
function Render-Page {
    $ppi = if ($Preview) { 120 } elseif ($job.quality -eq 'high') { 1200 } else { 300 }
    $options = [Windows.Data.Pdf.PdfPageRenderOptions]::new()
    $options.DestinationWidth = [uint32][math]::Round($job.width / 25.4 * $ppi)
    $options.DestinationHeight = [uint32][math]::Round($job.height / 25.4 * $ppi)
    $action = $page.RenderToStreamAsync($stream,$options)
    [void]$asAction.Invoke($null,@($action)).GetAwaiter().GetResult()
    $stream.Seek(0)
}
try {
    if ([math]::Abs($page.Size.Width / 96 * 25.4 - $job.width) -gt .2 -or
        [math]::Abs($page.Size.Height / 96 * 25.4 - $job.height) -gt .2) {
        throw 'Card Studio: The PDF page size does not match the saved sheet.'
    }
    if ($ValidateOnly) {
        Render-Page
        $reader = [System.IO.WindowsRuntimeStreamExtensions]::AsStream($stream)
        try {
            $image = [Drawing.Image]::FromStream($reader)
            try {
                if ($RasterOutput) { $image.Save($RasterOutput,[Drawing.Imaging.ImageFormat]::Png) }
                @{status='rendered'; width=$image.Width; height=$image.Height} | ConvertTo-Json -Compress
            }
            finally { $image.Dispose() }
        } finally { $reader.Dispose() }
        return
    }
    $document.PrinterSettings.PrinterName = $job.queue
    if (-not $document.PrinterSettings.IsValid) { throw 'Card Studio: The saved Windows print queue is unavailable.' }
    if ($VirtualOutput) {
        if ($job.queue -ne 'Microsoft Print to PDF' -or -not [IO.Path]::IsPathRooted($VirtualOutput) -or
            (Test-Path -LiteralPath $VirtualOutput)) { throw 'Virtual printing requires a new absolute PDF path and the Microsoft PDF queue.' }
        $document.PrinterSettings.PrintToFile = $true
        $document.PrinterSettings.PrintFileName = $VirtualOutput
    }
    if ($job.driverSettings) {
        $captured=[CardStudioDevMode]::Open($job.driverSettings)
        $current=$document.PrinterSettings.GetHdevmode()
        try {
            if (-not [CardStudioDevMode]::Compatible($captured,$current)) {
                throw 'Card Studio: The Epson driver settings changed. Capture a new driver preset.'
            }
            $document.PrinterSettings.SetHdevmode($captured)
            $document.DefaultPageSettings.SetHdevmode($captured)
        } finally { [CardStudioDevMode]::Free($captured); [CardStudioDevMode]::Free($current) }
    }
    $paperKind = if ($job.paper -eq 'Letter') { [Drawing.Printing.PaperKind]::Letter } else { [Drawing.Printing.PaperKind]::A4 }
    $paper = $document.PrinterSettings.PaperSizes | Where-Object { $_.Kind -eq $paperKind -and $_.PaperName -notmatch 'borderless|edge.to.edge' } | Select-Object -First 1
    if (-not $paper) { throw 'Card Studio: This printer does not expose the requested non-borderless paper size.' }
    $document.DocumentName = $job.name
    $document.PrintController = [Drawing.Printing.StandardPrintController]::new()
    $document.PrinterSettings.Copies = 1
    if ($document.PrinterSettings.CanDuplex) { $document.PrinterSettings.Duplex = [Drawing.Printing.Duplex]::Simplex }
    $settings = $document.DefaultPageSettings
    $settings.PaperSize = $paper
    $settings.Landscape = [bool]$job.landscape
    $settings.Margins = [Drawing.Printing.Margins]::new(0,0,0,0)
    $settings.Color = $job.color -ne 'grayscale'
    if ($settings.Color -and -not $document.PrinterSettings.SupportsColor) {
        throw 'Card Studio: The selected queue does not support colour printing.'
    }
    $inkTop = $job.bounds.y / 25.4 * 100
    $inkLeft = $job.bounds.x / 25.4 * 100
    $inkBottom = ($job.bounds.y + $job.bounds.h) / 25.4 * 100
    $inkRight = ($job.bounds.x + $job.bounds.w) / 25.4 * 100
    $area = $settings.PrintableArea
    if (-not $VirtualOutput -and $area.X -le 0 -and $area.Y -le 0) { throw 'Card Studio: The driver appears to be in borderless mode. Disable it in Windows before printing.' }
    if ($job.landscape -and $area.Width -lt $area.Height) {
        $left=$area.Y; $top=$area.X; $areaW=$area.Height; $areaH=$area.Width
    } else { $left=$area.X; $top=$area.Y; $areaW=$area.Width; $areaH=$area.Height }
    if ($inkLeft -lt $left - .5 -or $inkTop -lt $top - .5 -or
        $inkRight -gt $left + $areaW + .5 -or $inkBottom -gt $top + $areaH + .5) {
        throw 'Card Studio: The driver reports that the marks or artwork would be clipped. Use compatible margins or open the PDF.'
    }
    $hDevMode = $document.PrinterSettings.GetHdevmode($settings)
    try {
        if (-not [CardStudioDevMode]::Unscaled($hDevMode)) { throw 'Card Studio: Set scaling to 100% in Windows Printing Preferences.' }
    } finally { [CardStudioDevMode]::Free($hDevMode) }
    $kind = if ($job.quality -eq 'high') { 'High' } else { 'Medium' }
    $resolution = $document.PrinterSettings.PrinterResolutions | Where-Object { $_.Kind.ToString() -eq $kind } | Select-Object -First 1
    if ($resolution) { $settings.PrinterResolution = $resolution }
    Render-Page
    $reader = [System.IO.WindowsRuntimeStreamExtensions]::AsStream($stream)
    $image = [Drawing.Image]::FromStream($reader)
    try {
        $document.add_PrintPage({
            param($sender,$printEvent)
            $graphics = $printEvent.Graphics
            $graphics.PageUnit = [Drawing.GraphicsUnit]::Inch
            $rectangle = [Drawing.RectangleF]::new(-$printEvent.PageSettings.HardMarginX / 100,
                -$printEvent.PageSettings.HardMarginY / 100,$job.width / 25.4,$job.height / 25.4)
            $graphics.DrawImage($image,$rectangle)
            $printEvent.HasMorePages = $false
        })
        $document.Print()
    } finally { $image.Dispose(); $reader.Dispose() }
    @{status='submitted'; document=$job.name} | ConvertTo-Json -Compress
} finally { $document.Dispose(); $stream.Dispose(); $page.Dispose() }
