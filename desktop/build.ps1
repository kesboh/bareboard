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

function Build-Desktop {
    foreach ($tool in 'cl.exe', 'rc.exe', 'dumpbin.exe') {
        if (!(Get-Command $tool -ErrorAction SilentlyContinue)) {
            throw "Missing $tool. Run in an x64 Visual Studio developer shell with the Windows SDK installed."
        }
    }

    $version = '1.0.4314.35'
    $sdk = Join-Path $build "webview2-$version"
    $package = Join-Path $downloads "webview2-$version.nupkg"
    $sha256 = '90778deb1b77e36292828b4b5833c9255c27533f40e0ddd55891ae718944edc4'
    if (!(Test-Path -LiteralPath $package)) {
        $uri = "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/$version/microsoft.web.webview2.$version.nupkg"
        Invoke-Checked curl.exe @('--fail', '--location', '--silent', '--show-error', $uri, '--output', "$package.part")
        Move-Item -LiteralPath "$package.part" -Destination $package
    }
    if ((Get-FileHash -LiteralPath $package -Algorithm SHA256).Hash -ne $sha256) { throw 'WebView2 SDK checksum mismatch' }
    if (!(Test-Path -LiteralPath (Join-Path $sdk '.extracted'))) {
        New-Item -ItemType Directory -Force $sdk | Out-Null
        Invoke-Checked tar.exe @('-xf', $package, '-C', $sdk)
        New-Item -ItemType File -Force (Join-Path $sdk '.extracted') | Out-Null
    }

    Push-Location $build
    try {
        Invoke-Checked node @((Join-Path $PSScriptRoot '../scripts/build.mjs'))
        Copy-Item -LiteralPath (Join-Path $PSScriptRoot '../dist/index.html') -Destination (Join-Path $build 'bareboard-ui.html')
        $notices = Join-Path $build 'LICENSES.txt'
        $licenseText = Get-Content -Encoding UTF8 -Raw -LiteralPath @(
            (Join-Path $PSScriptRoot '../LICENSE'), (Join-Path $PSScriptRoot '../LICENSE-Boost.txt'),
            (Join-Path $PSScriptRoot '../LICENSE-JSBN.txt'), (Join-Path $sdk 'LICENSE.txt'), (Join-Path $sdk 'NOTICE.txt'))
        [IO.File]::WriteAllText($notices, (($licenseText -join "`n") -replace "`r`n", "`n"), [Text.UTF8Encoding]::new($false))
        # Link both the WebView2 loader and the C++ runtime into the executable.
        $resource = Join-Path $build 'Bareboard.res'
        Invoke-Checked rc.exe @('/nologo', '/I', $PSScriptRoot, '/I', $build, '/fo', $resource, (Join-Path $PSScriptRoot 'Bareboard.rc'))
        $linked = Join-Path $build 'Bareboard.exe'
        Invoke-Checked cl.exe @('/nologo', '/O2', '/MT', '/EHsc', '/std:c++20', '/utf-8', '/W4', '/DUNICODE', '/D_UNICODE',
            '/DNDEBUG', '/I', (Join-Path $sdk 'build/native/include'), (Join-Path $PSScriptRoot 'app.cpp'),
            '/link', '/MACHINE:X64', '/SUBSYSTEM:WINDOWS', '/MANIFEST:NO', '/Brepro', '/INCREMENTAL:NO',
            "/OUT:$linked", $resource, (Join-Path $sdk 'build/native/x64/WebView2LoaderStatic.lib'),
            'gdi32.lib', 'user32.lib', 'ole32.lib', 'shell32.lib', 'shlwapi.lib', 'uuid.lib', 'advapi32.lib', 'version.lib')

        $imports = Invoke-Checked dumpbin.exe @('/nologo', '/dependents', $linked)
        if ($imports -match 'WebView2Loader\.dll|(?:msvcp|vcruntime)\d+.*\.dll') { throw 'Unexpected dynamic loader or C++ runtime dependency' }
        # A console subsystem executable opens a terminal when launched from Explorer.
        $image = [IO.File]::ReadAllBytes($linked)
        $optionalHeader = [BitConverter]::ToInt32($image, 0x3c) + 24
        if ([BitConverter]::ToUInt16($image, $optionalHeader + 68) -ne 2) {
            throw 'Bareboard.exe must use the Windows GUI subsystem.'
        }
        $exe = Join-Path $dist 'Bareboard.exe'
        Copy-Item -LiteralPath $linked -Destination $exe
        Copy-Item -LiteralPath $notices -Destination $dist
        $zip = Join-Path $dist 'Bareboard-WebView2-win-x64.zip'
        # A fresh checkout changes file times. Keep them out of the ZIP diff so
        # CI can skip the update commit when the packaged files are unchanged.
        Add-Type -AssemblyName System.IO.Compression.FileSystem
        $staging = Join-Path $build ([IO.Path]::GetRandomFileName())
        $archive = [IO.Compression.ZipFile]::Open($staging, 'Create')
        try {
            foreach ($file in $exe, $notices) {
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
    }
}

# Accept an x64 developer shell or locate Visual Studio / Build Tools on Windows.
if (!(Get-Command cl.exe -ErrorAction SilentlyContinue)) {
    $vswhere = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio/Installer/vswhere.exe'
    if (Test-Path -LiteralPath $vswhere) {
        $vs = & $vswhere -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
        if ($vs) {
            & (Join-Path $vs 'Common7/Tools/Launch-VsDevShell.ps1') -Arch amd64 -HostArch amd64 -SkipAutomaticLocation
        }
    }
}
# A portable MSVC/Windows SDK cache can also supply the x64 toolchain.
$tools = Join-Path $build 'ms-tools'
if (!(Get-Command cl.exe -ErrorAction SilentlyContinue) -and (Test-Path -LiteralPath $tools)) {
    $vc = (Get-ChildItem "$tools/Contents/VC/Tools/MSVC" -Directory | Sort-Object Name -Descending | Select-Object -First 1).FullName
    $kit = (Get-ChildItem "$tools/c/Include" -Directory | Sort-Object Name -Descending | Select-Object -First 1).Name
    $include = "$tools/c/Include/$kit"
    $savedPath, $savedInclude, $savedLib = $env:PATH, $env:INCLUDE, $env:LIB
    try {
        $env:PATH = "$vc/bin/Hostx64/x64;$tools/bin/$kit/x64;$savedPath"
        $env:INCLUDE = "$vc/include;$include/ucrt;$include/shared;$include/um;$include/winrt"
        $env:LIB = "$vc/lib/x64;$tools/c/ucrt/x64;$tools/c/um/x64"
        Build-Desktop
    } finally {
        $env:PATH, $env:INCLUDE, $env:LIB = $savedPath, $savedInclude, $savedLib
    }
} else {
    Build-Desktop
}
