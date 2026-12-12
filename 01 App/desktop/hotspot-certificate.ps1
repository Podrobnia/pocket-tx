# Dot-source this helper from Windows PowerShell. It does not install certificates.
function Get-PocketHotspotCertificate {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)][string]$Address,
        [Parameter(Mandatory)][string]$Directory
    )
    $ErrorActionPreference = 'Stop'
    Add-Type -AssemblyName System.Security
    $ip = [Net.IPAddress]::Parse($Address)
    if ($ip.AddressFamily -ne [Net.Sockets.AddressFamily]::InterNetwork -or $ip.ToString() -ne $Address) {
        throw 'The hotspot certificate needs a dotted IPv4 address.'
    }

    $ipDirectory = Join-Path ([IO.Path]::GetFullPath($Directory)) $ip.ToString()
    [void][IO.Directory]::CreateDirectory($ipDirectory)
    $pfxName = 'server.pfx'
    $passwordName = 'server-password.dpapi'
    $publicName = 'POCKET TX Hotspot CA.cer'

    function Read-CertificateBundle([string]$Folder) {
        $pfx = Join-Path $Folder $pfxName
        $ca = Join-Path $Folder $publicName
        $protected = [IO.File]::ReadAllBytes((Join-Path $Folder $passwordName))
        $secret = [Security.Cryptography.ProtectedData]::Unprotect($protected, $null, 'CurrentUser')
        try { $password = [Text.Encoding]::UTF8.GetString($secret) }
        finally { [Array]::Clear($secret, 0, $secret.Length) }
        $leaf = [Security.Cryptography.X509Certificates.X509Certificate2]::new(
            $pfx, $password, [Security.Cryptography.X509Certificates.X509KeyStorageFlags]::EphemeralKeySet)
        try {
            if ($leaf.NotAfter.ToUniversalTime() -le [datetime]::UtcNow) { return }
            if (-not $leaf.HasPrivateKey) { throw 'The hotspot server certificate is missing its private key.' }
            $sha = [Security.Cryptography.SHA256]::Create()
            try { $fingerprint = [BitConverter]::ToString($sha.ComputeHash([IO.File]::ReadAllBytes($ca))).Replace('-', '') }
            finally { $sha.Dispose() }
            return [pscustomobject]@{PfxPath=$pfx; Password=$password; PublicCAPath=$ca; Fingerprint=$fingerprint}
        } finally { $leaf.Dispose() }
    }

    # Concurrent launches must present the same CA to guests. A completed directory
    # becomes visible in a single rename after all three files have been written.
    $lockPath = Join-Path $ipDirectory 'generation.lock'
    $deadline = [datetime]::UtcNow.AddSeconds(25)
    while ($true) {
        try {
            $lock = [IO.File]::Open($lockPath, 'OpenOrCreate', 'ReadWrite', 'None')
            break
        } catch [IO.IOException] {
            if ([datetime]::UtcNow -ge $deadline) { throw }
            Start-Sleep -Milliseconds 150
        }
    }
    try {
        $latest = [IO.Directory]::GetDirectories($ipDirectory, 'cert-*') | Sort-Object -Descending | Select-Object -First 1
        if ($latest) {
            $bundle = Read-CertificateBundle $latest
            if ($bundle) { return $bundle }
        }

        $now = [datetimeoffset]::UtcNow
        $id = [guid]::NewGuid().ToString('N')
        $stage = Join-Path $ipDirectory ('.new-' + $id)
        $generation = Join-Path $ipDirectory ('cert-' + $now.UtcTicks.ToString('D19') + '-' + $id)
        $caName = [Security.Cryptography.X509Certificates.X500DistinguishedName]::new(
            'CN=POCKET TX Hotspot CA ' + $id.Substring(0,8))
        $serverName = [Security.Cryptography.X509Certificates.X500DistinguishedName]::new('CN=' + $ip.ToString())
        $hash = [Security.Cryptography.HashAlgorithmName]::SHA256
        $padding = [Security.Cryptography.RSASignaturePadding]::Pkcs1
        $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
        $caKey = [Security.Cryptography.RSACng]::new(2048)
        $serverKey = [Security.Cryptography.RSACng]::new(2048)
        $caPublic = $leafPublic = $leafWithKey = $null
        try {
            $caRequest = [Security.Cryptography.X509Certificates.CertificateRequest]::new($caName, $caKey, $hash, $padding)
            $caRequest.CertificateExtensions.Add([Security.Cryptography.X509Certificates.X509BasicConstraintsExtension]::new($true, $true, 0, $true))
            $caRequest.CertificateExtensions.Add([Security.Cryptography.X509Certificates.X509KeyUsageExtension]::new('KeyCertSign', $true))
            $caRequest.CertificateExtensions.Add([Security.Cryptography.X509Certificates.X509SubjectKeyIdentifierExtension]::new($caRequest.PublicKey, $false))
            $signer = [Security.Cryptography.X509Certificates.X509SignatureGenerator]::CreateForRSA($caKey, $padding)
            $serial = [byte[]]::new(16)
            $rng.GetBytes($serial)
            $caPublic = $caRequest.Create($caName, $signer, $now.AddMinutes(-10), $now.AddDays(366), $serial)

            $leafRequest = [Security.Cryptography.X509Certificates.CertificateRequest]::new($serverName, $serverKey, $hash, $padding)
            $leafRequest.CertificateExtensions.Add([Security.Cryptography.X509Certificates.X509BasicConstraintsExtension]::new($false, $false, 0, $true))
            $leafRequest.CertificateExtensions.Add([Security.Cryptography.X509Certificates.X509KeyUsageExtension]::new('DigitalSignature, KeyEncipherment', $true))
            $usages = [Security.Cryptography.OidCollection]::new()
            [void]$usages.Add([Security.Cryptography.Oid]::new('1.3.6.1.5.5.7.3.1'))
            $leafRequest.CertificateExtensions.Add([Security.Cryptography.X509Certificates.X509EnhancedKeyUsageExtension]::new($usages, $false))
            $names = [Security.Cryptography.X509Certificates.SubjectAlternativeNameBuilder]::new()
            $names.AddIpAddress($ip)
            $leafRequest.CertificateExtensions.Add($names.Build())
            $rng.GetBytes($serial)
            $leafPublic = $leafRequest.Create($caName, $signer, $now.AddMinutes(-5), $now.AddDays(365), $serial)
            $leafWithKey = [Security.Cryptography.X509Certificates.RSACertificateExtensions]::CopyWithPrivateKey($leafPublic, $serverKey)

            $secretBytes = [byte[]]::new(32)
            $rng.GetBytes($secretBytes)
            $password = [Convert]::ToBase64String($secretBytes)
            [Array]::Clear($secretBytes, 0, $secretBytes.Length)
            $encoded = [Text.Encoding]::UTF8.GetBytes($password)
            try { $protected = [Security.Cryptography.ProtectedData]::Protect($encoded, $null, 'CurrentUser') }
            finally { [Array]::Clear($encoded, 0, $encoded.Length) }
            [void][IO.Directory]::CreateDirectory($stage)
            [IO.File]::WriteAllBytes((Join-Path $stage $publicName), $caPublic.RawData)
            [IO.File]::WriteAllBytes((Join-Path $stage $pfxName), $leafWithKey.Export('Pfx', $password))
            [IO.File]::WriteAllBytes((Join-Path $stage $passwordName), $protected)
            # Both paths are children of the per-IP directory and have generated names.
            if ([IO.Path]::GetDirectoryName([IO.Path]::GetFullPath($stage)) -ne $ipDirectory -or
                [IO.Path]::GetDirectoryName([IO.Path]::GetFullPath($generation)) -ne $ipDirectory) { throw 'Invalid certificate directory.' }
            [IO.Directory]::Move($stage, $generation)
        } finally {
            foreach ($cert in @($leafWithKey, $leafPublic, $caPublic)) { if ($cert) { $cert.Dispose() } }
            $serverKey.Dispose()
            $caKey.Dispose()
            $rng.Dispose()
            if ([IO.Directory]::Exists($stage)) {
                foreach ($name in @($pfxName, $passwordName, $publicName)) { [IO.File]::Delete((Join-Path $stage $name)) }
                [IO.Directory]::Delete($stage)
            }
        }
        return (Read-CertificateBundle $generation)
    } finally { $lock.Dispose() }
}
