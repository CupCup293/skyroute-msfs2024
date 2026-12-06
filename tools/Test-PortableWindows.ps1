$ErrorActionPreference = 'Stop'
$root = Resolve-Path 'dist/windows'
$executables = @(Get-ChildItem -LiteralPath $root -Filter 'SkyRoute-2024-*-windows-x64.exe' -File)
if ($executables.Count -ne 1) { throw 'Expected exactly one portable SkyRoute executable.' }
$binary = $executables[0]
if ($binary.Length -lt 10000000) { throw 'Portable binary is unexpectedly small.' }
$unsignedReference = Join-Path $root 'win-unpacked/resources/app.asar'
$referenceHash = (Get-FileHash -LiteralPath $unsignedReference -Algorithm SHA256).Hash
$before = @(Get-Process SkyRoute -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Id)
$outer = Start-Process -FilePath $binary.FullName -PassThru
$launched = $null
try {
    $deadline = (Get-Date).AddSeconds(65)
    do {
        $launched = Get-Process SkyRoute -ErrorAction SilentlyContinue |
            Where-Object { ($_.Id -notin $before) -and $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -like 'SkyRoute 2024*' } |
            Select-Object -First 1
        if ($launched) { break }
        Start-Sleep -Milliseconds 600
    } while ((Get-Date) -lt $deadline)
    if (-not $launched) { throw 'The portable executable did not open a SkyRoute window.' }
    $innerPath = Join-Path (Split-Path -Parent $launched.Path) 'resources/app.asar'
    if ((Get-FileHash -LiteralPath $innerPath -Algorithm SHA256).Hash -ne $referenceHash) {
        throw 'Portable executable extracted application content different from the tested build.'
    }
    Write-Output ('Verified window: ' + $launched.MainWindowTitle)
    $hash = (Get-FileHash -LiteralPath $binary.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
    "$hash  $($binary.Name)" | Set-Content -Encoding ascii -Path (Join-Path $root 'SHA256SUMS.txt')
    Write-Output "Portable SHA256: $hash"
} finally {
    if ($launched -and -not $launched.HasExited) {
        if ($launched.CloseMainWindow()) { $launched.WaitForExit(6000) | Out-Null }
        if (-not $launched.HasExited) { Stop-Process -Id $launched.Id -Force -ErrorAction SilentlyContinue }
    }
    if ($outer -and -not $outer.HasExited) {
        if (-not $outer.WaitForExit(5000)) { Stop-Process -Id $outer.Id -Force -ErrorAction SilentlyContinue }
    }
}
