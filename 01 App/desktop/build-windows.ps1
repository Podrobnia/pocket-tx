# Builds a portable x64 Windows folder with a bundled Electron and Node runtime.
# Run from PowerShell with: & '.\desktop\build-windows.ps1'
[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$project = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$cache = Join-Path $project '.build-cache'
$dist = Join-Path $project 'dist'
$output = Join-Path $dist 'POCKET TX'
$electronVersion = '45.7.0'
$zipName = "electron-v$electronVersion-win32-x64.zip"
$runtimeUrl = "https://github.com/electron/electron/releases/download/v$electronVersion/$zipName"
# From the release's SHASUMS256.txt. Verify cached downloads on every build.
$runtimeHash = '911cf1d9f6f0af55971f53a3e316b5c22706eaba6c54095f976446932c3cfd82'
# SHA-512 from the npm registry's dist.integrity for rcedit 5.0.2.
$editorHash = '760cacc5a797678b272e93e39fc695b47bd90c2c7e69172f65b696060975a6853a38fbacb4cbce923f5af59a80490ea2e58e6ccc9d772d2be09443b0ae6814c4'

function Assert-BuildDirectory($Path, $Parent, $Name) {
    $resolved = [IO.Path]::GetFullPath($Path)
    if ([IO.Path]::GetDirectoryName($resolved) -ne [IO.Path]::GetFullPath($Parent) -or [IO.Path]::GetFileName($resolved) -ne $Name) {
        throw "Unexpected build directory: $resolved"
    }
    if (Test-Path -LiteralPath $resolved) {
        $entry = Get-Item -LiteralPath $resolved -Force
        if (-not $entry.PSIsContainer -or ($entry.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
            throw "Expected an ordinary directory: $resolved"
        }
    }
}

function Assert-ManagedContents($Previous, $Replacement) {
    foreach ($entry in (Get-ChildItem -LiteralPath $Previous -Force -Recurse)) {
        $relative = $entry.FullName.Substring($Previous.Length + 1)
        $expected = Join-Path $Replacement $relative
        $expectedType = if ($entry.PSIsContainer) { 'Container' } else { 'Leaf' }
        if (($entry.Attributes -band [IO.FileAttributes]::ReparsePoint) -or -not (Test-Path -LiteralPath $expected -PathType $expectedType)) {
            throw "The output contains an unmanaged item. Move it before rebuilding: $relative"
        }
    }
}

function Get-VerifiedDownload($Name, $Url, $Algorithm, $Digest) {
    $file = Join-Path $cache $Name
    if ([IO.File]::Exists($file) -and (Get-FileHash -LiteralPath $file -Algorithm $Algorithm).Hash -eq $Digest) {
        return $file
    }
    $partial = Join-Path $cache ("download-" + [Guid]::NewGuid().ToString('N') + '.partial')
    try {
        Invoke-WebRequest -UseBasicParsing -Uri $Url -OutFile $partial
        if ((Get-FileHash -LiteralPath $partial -Algorithm $Algorithm).Hash -ne $Digest) {
            throw "$Name failed its published checksum."
        }
        [IO.File]::Copy($partial, $file, $true)
        return $file
    } finally {
        [IO.File]::Delete($partial)
    }
}

# Keep account databases, API keys, logs and local files outside the distribution.
# Only the explicitly listed application sources and public assets enter resources/app.
$publicFiles = @'
account-plans.js account-saved.js account-session.js app.js bus-arrivals.js bus-motion.js bus-positions.mjs
city-places.js city.css day-plan-store.js day-planner.css day-planner.js event-feed.mjs events.js
fitness-places.js fonts.css google-ratings.js icons.js index.html live-stop-board.mjs map.css map.js mobile.css
gps.js gps.css journey.css journey.js pin-picker.js walk-router.js journey-router.js trip-plan.js
desktop/preload.cjs desktop/location.ps1
place-language.js place-picker.js preferences.css preferences.js private-account.mjs private-journal.css
private-journal.js ratings-feed.mjs ratings.js server.mjs style.css theme.css traffic.css traffic.js
transit-data.js transport-feed.mjs transport-view.js venues.js
assets/atlas.svg assets/dobrich-cover.jpg assets/dobrich-folded-map.svg
assets/manifest.json assets/pocket-192.png assets/pocket-512.png
assets/fonts/dm-sans.woff2 assets/fonts/nunito-cyrillic-600-italic.woff2 assets/fonts/nunito-cyrillic.woff2
assets/fonts/nunito-latin-600-italic.woff2 assets/fonts/nunito-latin.woff2 assets/fonts/nunito-OFL.txt assets/fonts/OFL.txt
assets/map/districts.js assets/map/dobrich.js assets/map/region.js assets/map/street-language.js assets/transit/network.js
assets/photos/burger.jpg assets/photos/cafe.jpg assets/photos/cappuccino.jpg assets/photos/coffeebeans.jpg
assets/photos/cookies.jpg assets/photos/gallery.jpg assets/photos/kebab.jpg assets/photos/market.jpg
assets/photos/music.jpg assets/photos/nightlife.jpg assets/photos/pizza.jpg assets/photos/sandwich.jpg
assets/photos/theatre.jpg assets/photos/youth.jpg desktop/main.cjs desktop/pocket-tx.ico
desktop/share-wifi.ps1 desktop/hotspot-certificate.ps1 desktop/hotspot-firewall.ps1 desktop/hotspot.mjs
'@ -split '\s+'

$companionFiles = @('Read me.txt', 'Share on Wi-Fi.cmd', 'Allow Wi-Fi access.cmd')
foreach ($source in ($publicFiles + @('desktop/application.json') + @($companionFiles | ForEach-Object { 'desktop/' + $_ }))) {
    if (-not [IO.File]::Exists((Join-Path $project $source))) { throw "Missing application source: $source" }
}
Assert-BuildDirectory $cache $project '.build-cache'
Assert-BuildDirectory $dist $project 'dist'
[void][IO.Directory]::CreateDirectory($cache)
[void][IO.Directory]::CreateDirectory($dist)
$zip = Get-VerifiedDownload $zipName $runtimeUrl 'SHA256' $runtimeHash
$editorArchive = Get-VerifiedDownload 'rcedit-5.0.2.tgz' 'https://registry.npmjs.org/rcedit/-/rcedit-5.0.2.tgz' 'SHA512' $editorHash
$buildId = [Guid]::NewGuid().ToString('N')
$stage = Join-Path $cache ('stage-' + $buildId)
$backup = Join-Path $cache ('previous-' + $buildId)
try {
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    [IO.Compression.ZipFile]::ExtractToDirectory($zip, $stage)
    [IO.File]::Delete((Join-Path $stage 'resources/default_app.asar'))
    $app = Join-Path $stage 'resources/app'
    foreach ($source in $publicFiles) {
        $target = Join-Path $app $source
        [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($target))
        [IO.File]::Copy((Join-Path $project $source), $target)
    }
    [IO.File]::Copy((Join-Path $PSScriptRoot 'application.json'), (Join-Path $app 'package.json'))
    foreach ($companion in $companionFiles) {
        [IO.File]::Copy((Join-Path $PSScriptRoot $companion), (Join-Path $stage $companion))
    }

    $exe = Join-Path $stage 'POCKET TX.exe'
    [IO.File]::Move((Join-Path $stage 'electron.exe'), $exe)
    & tar.exe -xf $editorArchive -C $stage --strip-components 2 'package/bin/rcedit-x64.exe'
    if ($LASTEXITCODE -ne 0) { throw 'Could not extract the Windows resource editor.' }
    $editor = Join-Path $stage 'rcedit-x64.exe'
    $version = (Get-Content -Raw -LiteralPath (Join-Path $app 'package.json') | ConvertFrom-Json).version
    & $editor $exe --set-icon (Join-Path $app 'desktop/pocket-tx.ico') --set-file-version $version --set-product-version $version --set-version-string ProductName 'POCKET TX' --set-version-string FileDescription 'POCKET TX' --set-version-string OriginalFilename 'POCKET TX.exe'
    if ($LASTEXITCODE -ne 0) { throw 'Could not apply the POCKET TX Windows icon and name.' }
    [IO.File]::Delete($editor)

    # Keep builds on the same volume and publish only a completely staged folder.
    # Retain the previous release until the new one has taken its place.
    $publishLock = [IO.File]::Open((Join-Path $cache 'publish.lock'), 'OpenOrCreate', 'ReadWrite', 'None')
    try {
        Assert-BuildDirectory $dist $project 'dist'
        Assert-BuildDirectory $cache $project '.build-cache'
        Assert-BuildDirectory $output $dist 'POCKET TX'
        Assert-BuildDirectory $stage $cache ('stage-' + $buildId)
        Assert-BuildDirectory $backup $cache ('previous-' + $buildId)
        if (Test-Path -LiteralPath $backup) { throw "Build backup already exists: $backup" }
        if ([IO.Directory]::Exists($output)) {
            Assert-ManagedContents $output $stage
            $oldExe = Join-Path $output 'POCKET TX.exe'
            if ([IO.File]::Exists($oldExe)) {
                # Windows can briefly reopen the executable during a build.
                # Keep the exclusive check and report the underlying error on failure.
                for ($attempt = 0; ; $attempt++) {
                    try {
                        [IO.File]::Open($oldExe, 'Open', 'ReadWrite', 'None').Dispose()
                        break
                    } catch {
                        $reason = $_.Exception.GetBaseException()
                        if (($reason.HResult -band 65535) -notin 32,33 -or $attempt -ge 24) {
                            throw "Could not replace the previous executable. $($reason.Message)"
                        }
                        Start-Sleep -Milliseconds 250
                    }
                }
            }
            [IO.Directory]::Move($output, $backup)
        }
        try {
            [IO.Directory]::Move($stage, $output)
        } catch {
            if ([IO.Directory]::Exists($backup)) {
                try { [IO.Directory]::Move($backup, $output) }
                catch { throw "Could not restore the previous release. It is available at $backup" }
            }
            throw
        }
        if ([IO.Directory]::Exists($backup)) {
            try {
                Assert-BuildDirectory $backup $cache ('previous-' + $buildId)
                Assert-ManagedContents $backup $output
                Remove-Item -LiteralPath $backup -Recurse -Force
            } catch {
                Write-Warning "The new build is ready. The previous build is still at $backup"
            }
        }
    } finally { $publishLock.Dispose() }
    Write-Output (Join-Path $output 'POCKET TX.exe')
} finally {
    # Only remove the unique staging folder allocated by this invocation.
    Assert-BuildDirectory $cache $project '.build-cache'
    Assert-BuildDirectory $stage $cache ('stage-' + $buildId)
    if ([IO.Directory]::Exists($stage)) {
        Remove-Item -LiteralPath $stage -Recurse -Force
    }
}
