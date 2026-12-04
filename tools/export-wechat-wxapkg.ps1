param(
    [string] $OutputDirectory = (Join-Path $PSScriptRoot '../work/exports'),
    [string] $CacheRoot = (Join-Path $env:APPDATA 'Tencent/xwechat/radium/users')
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$appId = 'wx2ea52a972ea18e5e'
$names = @('__APP__.wxapkg', '_src_chunks_.wxapkg')
if (!(Test-Path -LiteralPath $CacheRoot -PathType Container)) {
    throw 'WeChat cache not found. Open the game in WeChat for Windows and wait for it to load.'
}

$candidates = foreach ($profile in Get-ChildItem -LiteralPath $CacheRoot -Directory) {
    $packages = Join-Path $profile.FullName "applet/packages/$appId"
    if (!(Test-Path -LiteralPath $packages -PathType Container)) { continue }
    foreach ($version in Get-ChildItem -LiteralPath $packages -Directory) {
        if ($version.Name -notmatch '^\d{1,12}$') { continue }
        $files = @($names | ForEach-Object {
            $file = Get-Item -LiteralPath (Join-Path $version.FullName $_) -ErrorAction SilentlyContinue
            if ($file -and !$file.PSIsContainer -and $file.Length -ge 18) { $file }
        })
        if ($files.Count -eq $names.Count) {
            [pscustomobject]@{ Version = [long] $version.Name; Modified = $version.LastWriteTimeUtc; Files = $files }
        }
    }
}

$selected = $candidates | Sort-Object Version, Modified -Descending | Select-Object -First 1
if (!$selected) {
    throw 'No complete game package pair was found in the WeChat cache.'
}

$base = [System.IO.Path]::GetFullPath($OutputDirectory)
$name = 'wxapkg-v{0}-{1}' -f $selected.Version, (Get-Date -Format 'yyyyMMdd-HHmmss')
$destination = Join-Path $base $name
New-Item -ItemType Directory -Path $destination -ErrorAction Stop | Out-Null
foreach ($file in $selected.Files) {
    $target = Join-Path $destination $file.Name
    $expected = (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash
    Copy-Item -LiteralPath $file.FullName -Destination $target
    if ((Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash -ne $expected) {
        throw 'The WeChat cache changed during export. Wait for the game to finish loading and export again.'
    }
}

[pscustomobject]@{
    Version = $selected.Version
    Directory = $destination
    Files = $names
}
