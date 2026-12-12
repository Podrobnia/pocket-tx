[CmdletBinding()]
param(
    [Parameter(Mandatory)][ipaddress]$Address,
    [Parameter(Mandatory)][ValidateRange(1,32)][int]$PrefixLength,
    [Parameter(Mandatory)][string]$InterfaceAlias,
    [Parameter(Mandatory)][string]$Subnet,
    [Parameter(Mandatory)][string]$Program
)
$ErrorActionPreference = 'Stop'
$ip = $Address.IPAddressToString
$binding = @(Get-NetIPAddress -AddressFamily IPv4 -IPAddress $ip | Where-Object {
    $_.InterfaceAlias -eq $InterfaceAlias -and $_.PrefixLength -eq $PrefixLength
})
if ($binding.Count -ne 1) { throw 'The Wi-Fi address changed. Run Allow Wi-Fi access again.' }
$programPath = (Get-Item -LiteralPath $Program).FullName
if ([IO.Path]::GetFileName($programPath) -notin @('POCKET TX.exe','node.exe')) {
    throw 'Select the POCKET TX runtime to allow Wi-Fi access.'
}

$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$principal = New-Object Security.Principal.WindowsPrincipal($identity)
if (!$principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    Write-Host "Windows needs administrator approval to allow POCKET TX on $InterfaceAlias ($Subnet) for TCP ports 4174 and 4175."
    # Resolve the current scope again after elevation in case the Wi-Fi network changed.
    $script = Join-Path $PSScriptRoot 'share-wifi.ps1'
    $arguments = '-NoProfile -ExecutionPolicy Bypass -File "' + $script + '" -Address ' + $ip + ' -FirewallOnly'
    $elevated = Start-Process -FilePath 'powershell.exe' -ArgumentList $arguments -Verb RunAs -Wait -PassThru -WindowStyle Hidden
    if ($elevated.ExitCode -ne 0) { throw 'Windows could not apply the Wi-Fi firewall rule.' }
    Write-Host "POCKET TX can accept connections on $ip from $Subnet."
    return
}

$networkProfile = (Get-NetConnectionProfile -InterfaceIndex $binding[0].InterfaceIndex -ErrorAction SilentlyContinue |
    Select-Object -First 1).NetworkCategory
if ($networkProfile -eq 'DomainAuthenticated') { $networkProfile = 'Domain' }
if (!$networkProfile) { $networkProfile = 'Any' } # Wi-Fi Direct may have no connection profile.
$hash = [Security.Cryptography.SHA256]::Create()
try {
    $key = "$programPath|$ip|$Subnet|$InterfaceAlias|$networkProfile"
    $suffix = [BitConverter]::ToString($hash.ComputeHash([Text.Encoding]::UTF8.GetBytes($key))).Replace('-','').Substring(0,16)
} finally { $hash.Dispose() }
$name = 'PocketTX-Hotspot-' + $suffix
$scope = @{
    Direction='Inbound'; Action='Allow'; Enabled='True'; Protocol='TCP'; LocalPort=@(4174,4175)
    LocalAddress=$ip; RemoteAddress=$Subnet; InterfaceAlias=[WildcardPattern]::Escape($InterfaceAlias)
    Profile=$networkProfile; Program=$programPath; EdgeTraversalPolicy='Block'
}
if (Get-NetFirewallRule -Name $name -ErrorAction SilentlyContinue) {
    Set-NetFirewallRule -Name $name @scope | Out-Null
} else {
    New-NetFirewallRule -Name $name -DisplayName "POCKET TX hotspot ($ip, $InterfaceAlias)" @scope | Out-Null
}
Write-Host "POCKET TX can accept connections on $ip from $Subnet."
