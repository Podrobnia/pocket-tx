# Started after explicit approval in the desktop app. No fixes are written to disk.
param([Parameter(Mandatory)][int]$ParentId)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Device
$owner = [Diagnostics.Process]::GetProcessById($ParentId)
$watcher = [System.Device.Location.GeoCoordinateWatcher]::new(
    [System.Device.Location.GeoPositionAccuracy]::High)
try {
    [void]$watcher.TryStart($false, [TimeSpan]::FromSeconds(10))
    $start = [DateTimeOffset]::UtcNow
    $previous = $null
    while (-not $owner.HasExited) {
        if ($watcher.Permission -eq 'Denied' -or $watcher.Status -eq 'Disabled') {
            [Console]::WriteLine('{"error":"denied"}')
            break
        }
        $position = $watcher.Position
        $coordinate = $position.Location
        if (-not $coordinate.IsUnknown -and $position.Timestamp -ne $previous -and
                ([DateTimeOffset]::UtcNow - $position.Timestamp).TotalSeconds -le 60) {
            $previous = $position.Timestamp
            $point = @{
                lat = $coordinate.Latitude
                lng = $coordinate.Longitude
                accuracy = $coordinate.HorizontalAccuracy
            }
            [Console]::WriteLine(($point | ConvertTo-Json -Compress))
        }
        if ($null -eq $previous -and ([DateTimeOffset]::UtcNow - $start).TotalSeconds -gt 15) { break }
        Start-Sleep -Milliseconds 1000
    }
} finally {
    $watcher.Dispose()
    $owner.Dispose()
}
