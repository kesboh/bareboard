$ErrorActionPreference = 'Stop'
$build = Join-Path $PSScriptRoot '.build'
$downloads = Join-Path $build 'downloads'
$dist = Join-Path $PSScriptRoot 'dist'
New-Item -ItemType Directory -Force $build, $downloads, $dist | Out-Null

function Invoke-Checked {
    param([string]$Program, [string[]]$Arguments)
    & $Program @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$Program exited with code $LASTEXITCODE" }
}

function Get-Dependency {
    param([string]$Directory, [string]$Archive, [string]$Uri, [string]$Sha256, [switch]$Flat)
    $source = Join-Path $build $Directory
    $ready = if ($Flat) { Join-Path $source '.extracted' } else { Join-Path $source 'zig.exe' }
    if (Test-Path -LiteralPath $ready) { return $source }

    $file = Join-Path $downloads $Archive
    if (!(Test-Path -LiteralPath $file)) {
        Write-Host "Downloading $Directory"
        Invoke-Checked curl.exe @('--fail', '--location', '--silent', '--show-error', $Uri, '--output', "$file.part")
        Move-Item -LiteralPath "$file.part" -Destination $file
    }
    if ((Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -ne $Sha256) {
        throw "SHA-256 verification failed for $file"
    }
    if ($Flat) {
        New-Item -ItemType Directory -Force $source | Out-Null
        Invoke-Checked tar.exe @('-xf', $file, '-C', $source)
        New-Item -ItemType File -Force $ready | Out-Null
    } else {
        Invoke-Checked tar.exe @('-xf', $file, '-C', $build)
    }
    return $source
}

$zig = Join-Path (Get-Dependency 'zig-x86_64-windows-0.15.2' 'zig.zip' `
    'https://ziglang.org/download/0.15.2/zig-x86_64-windows-0.15.2.zip' `
    '3a0ed1e8799a2f8ce2a6e6290a9ff22e6906f8227865911fb7ddedc3cc14cb0c') 'zig.exe'
$sdk = Get-Dependency 'webview2-1.0.4314.35' 'webview2-1.0.4314.35.nupkg' `
    'https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/1.0.4314.35/microsoft.web.webview2.1.0.4314.35.nupkg' `
    '90778deb1b77e36292828b4b5833c9255c27533f40e0ddd55891ae718944edc4' -Flat

$previousCache = $env:ZIG_GLOBAL_CACHE_DIR
$env:ZIG_GLOBAL_CACHE_DIR = Join-Path $build 'cache'
Push-Location $build
try {
    Invoke-Checked node @((Join-Path $PSScriptRoot '../scripts/build.mjs'))
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot '../dist/index.html') -Destination (Join-Path $build 'bareboard-ui.html')
    $resource = Join-Path $build 'Bareboard.res'
    Invoke-Checked $zig @('rc', '/I', $PSScriptRoot, '/I', $build, '/fo', $resource, (Join-Path $PSScriptRoot 'Bareboard.rc'))
    $linked = Join-Path $build 'Bareboard.exe'
    Invoke-Checked $zig @('c++', '-target', 'x86_64-windows-gnu', '-O2', '-DNDEBUG', '-std=c++20',
        '-fms-extensions', '-municode', '-Wl,--subsystem,windows', '-Wall', '-Wextra',
        '-I', (Join-Path $PSScriptRoot 'compat'), '-isystem', (Join-Path $sdk 'build/native/include'),
        (Join-Path $PSScriptRoot 'app.cpp'), $resource, '-lgdi32', '-luser32', '-lole32', '-lshell32',
        '-lshlwapi', '-luuid', '-o', $linked)

    # A console subsystem executable opens a terminal when launched from Explorer.
    $image = [IO.File]::ReadAllBytes($linked)
    $optionalHeader = [BitConverter]::ToInt32($image, 0x3c) + 24
    if ([BitConverter]::ToUInt16($image, $optionalHeader + 68) -ne 2) {
        throw 'Bareboard.exe must use the Windows GUI subsystem.'
    }

    $exe = Join-Path $dist 'Bareboard.exe'
    $loader = Join-Path $dist 'WebView2Loader.dll'
    $notices = Join-Path $dist 'LICENSES.txt'
    Copy-Item -LiteralPath $linked -Destination $exe
    Copy-Item -LiteralPath (Join-Path $sdk 'build/native/x64/WebView2Loader.dll') -Destination $loader
    $licenseText = Get-Content -Raw -LiteralPath @(
        (Join-Path $PSScriptRoot '../LICENSE'), (Join-Path $PSScriptRoot '../LICENSE-Boost.txt'),
        (Join-Path $PSScriptRoot '../LICENSE-JSBN.txt'), (Join-Path $sdk 'LICENSE.txt'), (Join-Path $sdk 'NOTICE.txt'))
    Set-Content -Encoding UTF8 -LiteralPath $notices -Value ($licenseText -join "`r`n")
    $zip = Join-Path $dist 'Bareboard-WebView2-win-x64.zip'
    # A fresh checkout changes file times. Keep them out of the ZIP diff so
    # CI can skip the update commit when the packaged files are unchanged.
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $staging = Join-Path $build ([IO.Path]::GetRandomFileName())
    $archive = [IO.Compression.ZipFile]::Open($staging, 'Create')
    try {
        foreach ($file in $exe, $loader, $notices) {
            $entry = $archive.CreateEntry([IO.Path]::GetFileName($file))
            $entry.LastWriteTime = [DateTimeOffset]::new(2000, 1, 1, 0, 0, 0, [TimeSpan]::Zero)
            $bytes = [IO.File]::ReadAllBytes($file)
            $stream = $entry.Open()
            try { $stream.Write($bytes, 0, $bytes.Length) } finally { $stream.Dispose() }
        }
    } finally {
        $archive.Dispose()
    }
    Move-Item -LiteralPath $staging -Destination $zip -Force
    Write-Host "Built $zip"
} finally {
    Pop-Location
    $env:ZIG_GLOBAL_CACHE_DIR = $previousCache
}
