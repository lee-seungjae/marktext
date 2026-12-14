# Run only on a disposable, interactive GitHub Actions Windows desktop.
param([Parameter(Mandatory)][string]$Exe)
$ErrorActionPreference = 'Stop'
if ($env:RUNNER_OS -ne 'Windows' -or $env:GITHUB_ACTIONS -ne 'true') {
    throw 'Requires an isolated GitHub Actions Windows runner.'
}
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$folder = Join-Path $env:RUNNER_TEMP ("한글 저장소 " + [guid]::NewGuid().ToString('N'))
[void][IO.Directory]::CreateDirectory($folder)
$file = Join-Path $folder '테스트 문서.md'
$profilePath = Join-Path $folder 'profile'
$utf8 = [Text.UTF8Encoding]::new($false, $true)
[IO.File]::WriteAllText($file, "Hello`r`nWorld", $utf8)
$exePath = (Resolve-Path -LiteralPath $Exe).Path
$app = Start-Process -FilePath $exePath -ArgumentList ('--user-data-dir "' + $profilePath + '" "' + $file + '"') -PassThru
$shell = New-Object -ComObject WScript.Shell
function Send-TestKey([string]$keys) {
    if ($app.HasExited -or !$shell.AppActivate($app.Id)) { throw 'MarkText has no active window' }
    Start-Sleep -Milliseconds 100
    $shell.SendKeys($keys)
    Start-Sleep -Milliseconds 350
}
function Read-TestDocument {
    [IO.File]::ReadAllText($file, $utf8)
}
try {
    for ($i = 0; $i -lt 60; $i++) {
        $app.Refresh()
        if ($app.HasExited) { throw "MarkText exited with code $($app.ExitCode)" }
        if ($app.MainWindowHandle -ne 0 -and $app.MainWindowTitle.Contains('테스트 문서')) { break }
        Start-Sleep -Milliseconds 500
    }
    Write-Host "Opened window: $($app.MainWindowTitle)"
    Start-Sleep -Seconds 2
    Send-TestKey '^{END}'
    Send-TestKey 'x'
    Send-TestKey '^s'
    Start-Sleep -Seconds 1
    Write-Host "Document after typing x: $(ConvertTo-Json -InputObject (Read-TestDocument) -Compress)"
    Send-TestKey '+{ENTER}'
    Send-TestKey 'y'
    Send-TestKey '^s'
    $expected = "Hello Worldx  `r`ny"
    for ($i = 0; $i -lt 20 -and (Read-TestDocument) -cne $expected; $i++) { Start-Sleep -Milliseconds 250 }
    if ((Read-TestDocument) -cne $expected) { throw "Unexpected Ctrl+S result: $(ConvertTo-Json -InputObject (Read-TestDocument) -Compress)" }
    Write-Host 'PASS: packaged marktext.exe, Korean path, Shift+Enter, Ctrl+S and CRLF'
    $image = [Drawing.Bitmap]::new(13, 7)
    try {
        $image.SetPixel(2, 3, [Drawing.Color]::Red)
        [Windows.Forms.Clipboard]::SetImage($image)
    } finally {
        $image.Dispose()
    }
    Send-TestKey '^v'
    for ($i = 0; $i -lt 40; $i++) {
        if (Test-Path (Join-Path $folder 'assets/*.png')) { break }
        Start-Sleep -Milliseconds 250
    }
    Start-Sleep -Seconds 1
    Send-TestKey '^s'
    $pattern = '^' + [regex]::Escape($expected) + '!\[\]\((assets/[a-f0-9-]{36}\.png)\)\z'
    for ($i = 0; $i -lt 20 -and (Read-TestDocument) -cnotmatch $pattern; $i++) { Start-Sleep -Milliseconds 250 }
    if ((Read-TestDocument) -cnotmatch $pattern) { throw "Unexpected Ctrl+V result: $(ConvertTo-Json -InputObject (Read-TestDocument) -Compress)" }
    $png = [Drawing.Bitmap]::FromFile((Join-Path $folder $Matches[1]))
    try {
        if ($png.Width -ne 13 -or $png.Height -ne 7 -or $png.RawFormat.Guid -ne [Drawing.Imaging.ImageFormat]::Png.Guid) {
            throw 'Clipboard bitmap size or file format changed.'
        }
    } finally {
        $png.Dispose()
    }
    Write-Host 'PASS: Windows clipboard bitmap, Ctrl+V, relative assets path, PNG and Ctrl+S'
} finally {
    if (!$app.HasExited) { [void]$app.CloseMainWindow() }
}
