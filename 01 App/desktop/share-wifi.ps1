[CmdletBinding()]
param(
    [string]$Address,
    [switch]$FirewallOnly
)

$ErrorActionPreference = 'Stop'

function Get-WifiAddresses {
    $adapters = Get-NetAdapter -IncludeHidden | Where-Object { $_.Status -eq 'Up' }
    $addresses = Get-NetIPAddress -AddressFamily IPv4 -AddressState Preferred
    foreach ($adapter in $adapters) {
        $direct = $adapter.ComponentID -match 'vwifimp(?:_wfd)?$' -or
            $adapter.InterfaceDescription -match 'Wi-Fi Direct|Hosted Network Virtual Adapter'
        if (-not $direct -and -not ($adapter.HardwareInterface -and $adapter.InterfaceType -eq 71)) { continue }
        foreach ($ip in $addresses) {
            if ($ip.InterfaceIndex -ne $adapter.ifIndex) { continue }
            $bytes = [Net.IPAddress]::Parse($ip.IPAddress).GetAddressBytes()
            $private = $bytes[0] -eq 10 -or ($bytes[0] -eq 172 -and $bytes[1] -ge 16 -and $bytes[1] -le 31) -or
                ($bytes[0] -eq 192 -and $bytes[1] -eq 168)
            if (-not $private) { continue }
            $prefix = [int]$ip.PrefixLength
            $network = for ($i = 0; $i -lt 4; $i++) {
                $bits = [Math]::Min(8, [Math]::Max(0, $prefix - 8 * $i))
                $bytes[$i] -band ((255 -shl (8 - $bits)) -band 255)
            }
            [pscustomobject]@{
                Address = $ip.IPAddress
                PrefixLength = $prefix
                Subnet = ($network -join '.') + '/' + $prefix
                InterfaceAlias = $adapter.Name
                Hosted = $direct
            }
        }
    }
}

function Select-WifiAddress([string]$Requested) {
    $choices = @(Get-WifiAddresses)
    if ($Requested) {
        $choices = @($choices | Where-Object { $_.Address -eq $Requested })
        if ($choices.Count -eq 0) { throw "$Requested is not an active private IPv4 address on a Wi-Fi adapter." }
    } else {
        $hosted = @($choices | Where-Object Hosted)
        if ($hosted.Count) { $choices = $hosted }
    }
    if (!$choices.Count) { throw 'Connect this PC to the hotspot Wi-Fi, or enable Windows Mobile hotspot, then try again.' }
    if ($choices.Count -eq 1) { return $choices[0] }
    Write-Host 'Select the Wi-Fi network shared by the guests'
    for ($i = 0; $i -lt $choices.Count; $i++) {
        Write-Host ('  {0}. {1}   {2}   {3}' -f ($i + 1), $choices[$i].InterfaceAlias, $choices[$i].Address, $choices[$i].Subnet)
    }
    do {
        $choice = 0
        $valid = [int]::TryParse((Read-Host 'Enter the network number'), [ref]$choice)
    } until ($valid -and $choice -ge 1 -and $choice -le $choices.Count)
    return $choices[$choice - 1]
}

function Get-AccountDirectory([string]$Runtime) {
    if ($env:POCKET_TX_DATA_DIR) { return [IO.Path]::GetFullPath($env:POCKET_TX_DATA_DIR) }
    $desktopProfile = $env:POCKET_TX_PROFILE_DIR
    if (-not $desktopProfile) { $desktopProfile = Join-Path ([Environment]::GetFolderPath('ApplicationData')) 'POCKET TX' }
    $savedLocation = Join-Path $desktopProfile 'account-location.json'
    if ([IO.File]::Exists($savedLocation)) {
        $directory = ([IO.File]::ReadAllText($savedLocation) | ConvertFrom-Json).directory
        if (-not $directory -or -not [IO.File]::Exists((Join-Path $directory 'accounts.sqlite'))) {
            throw "Could not find the saved account database. Check $savedLocation."
        }
        return $directory
    }
    $defaultDirectory = Join-Path $desktopProfile 'accounts'
    if ([IO.File]::Exists((Join-Path $defaultDirectory 'accounts.sqlite'))) { return $defaultDirectory }
    $projects = @()
    if ([IO.Path]::GetFileName($Runtime) -eq 'POCKET TX.exe') {
        $projects += [IO.Path]::GetFullPath((Join-Path ([IO.Path]::GetDirectoryName($Runtime)) '..\..'))
    } else {
        $projects += [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
    }
    $projects += Join-Path ([Environment]::GetFolderPath('MyDocuments')) 'ChatGPT\POCKET TX'
    foreach ($project in $projects) {
        $directory = Join-Path $project '.private-data'
        if ([IO.File]::Exists((Join-Path $project 'server.mjs')) -and [IO.File]::Exists((Join-Path $directory 'accounts.sqlite'))) {
            return $directory
        }
    }
    return $defaultDirectory
}

$selected = Select-WifiAddress $Address
$applicationRoot = [IO.Directory]::GetParent($PSScriptRoot)
$packaged = $applicationRoot.Name -eq 'app' -and $applicationRoot.Parent.Name -eq 'resources'
if ($packaged) {
    $runtime = Join-Path $applicationRoot.Parent.Parent.FullName 'POCKET TX.exe'
} else {
    $runtime = Join-Path $applicationRoot.FullName 'dist\POCKET TX\POCKET TX.exe'
}
$bundled = [IO.File]::Exists($runtime)
if (-not $bundled) {
    if ($packaged) { throw 'POCKET TX.exe is missing. Keep the whole app folder together.' }
    $node = Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $node) { throw 'The POCKET TX runtime is missing. Keep the whole app folder together, or install Node.js 24 to run from source.' }
    $runtime = $node.Source
}
Write-Host ('Using {0} on {1} ({2}).' -f $selected.Address, $selected.InterfaceAlias, $selected.Subnet)
if ($FirewallOnly) {
    & (Join-Path $PSScriptRoot 'hotspot-firewall.ps1') -Address $selected.Address -PrefixLength $selected.PrefixLength -InterfaceAlias $selected.InterfaceAlias -Program $runtime -Subnet $selected.Subnet
    return
}

$entry = Join-Path $PSScriptRoot 'hotspot.mjs'
if (-not [IO.File]::Exists($entry)) { throw "Missing application file: $entry" }
. (Join-Path $PSScriptRoot 'hotspot-certificate.ps1')
$keyDirectory = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'POCKET TX\hotspot'
$certificate = Get-PocketHotspotCertificate -Address $selected.Address -Directory $keyDirectory
$accountDirectory = Get-AccountDirectory $runtime
Write-Host ('Public certificate for trusted sign-in: {0}' -f $certificate.PublicCAPath)
Write-Host ('Certificate SHA-256 fingerprint: {0}' -f $certificate.Fingerprint)
Write-Host 'If another device cannot connect, open "Allow Wi-Fi access.cmd" beside "Share on Wi-Fi.cmd".'

# The private PFX password stays in the child environment. The console keeps
# the host in the foreground so Ctrl+C or closing this window stops sharing.
$launch = [Diagnostics.ProcessStartInfo]::new()
$launch.FileName = $runtime
$launch.Arguments = '"' + $entry + '"'
$launch.UseShellExecute = $false
$launch.CreateNoWindow = $true
$launch.RedirectStandardInput = $true
$launch.RedirectStandardOutput = $true
$launch.RedirectStandardError = $true
$launch.WorkingDirectory = [IO.Path]::GetDirectoryName($entry)
if ($bundled) { $launch.EnvironmentVariables['ELECTRON_RUN_AS_NODE'] = '1' }
$launch.EnvironmentVariables['POCKET_TX_LAN_ADDRESS'] = $selected.Address
$launch.EnvironmentVariables['POCKET_TX_LAN_PREFIX'] = [string]$selected.PrefixLength
$launch.EnvironmentVariables['POCKET_TX_LAN_PFX'] = $certificate.PfxPath
$launch.EnvironmentVariables['POCKET_TX_LAN_PASSPHRASE'] = $certificate.Password
$launch.EnvironmentVariables['POCKET_TX_LAN_CA'] = $certificate.PublicCAPath
$launch.EnvironmentVariables['POCKET_TX_LAN_PARENT'] = 'stdin'
$launch.EnvironmentVariables['POCKET_TX_DATA_DIR'] = $accountDirectory
$child = [Diagnostics.Process]::Start($launch)
try {
    $stdoutCopy = $child.StandardOutput.BaseStream.CopyToAsync([Console]::OpenStandardOutput())
    $stderrCopy = $child.StandardError.BaseStream.CopyToAsync([Console]::OpenStandardError())
    while (-not $child.WaitForExit(300)) { }
    [Threading.Tasks.Task]::WaitAll([Threading.Tasks.Task[]]@($stdoutCopy, $stderrCopy))
    if ($child.ExitCode -ne 0) { throw "POCKET TX sharing stopped with exit code $($child.ExitCode)." }
} finally {
    if (-not $child.HasExited) { $child.Kill(); $child.WaitForExit() }
    $child.Dispose()
}
