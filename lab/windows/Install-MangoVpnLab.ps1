#Requires -Version 5.1
<#
.SYNOPSIS
    Onboards a Windows 10/11 Device into the Phase 2 MANGO VPN GNS3 lab.

.DESCRIPTION
    Idempotently prepares a Windows 10/11 lab VM for the Phase 2 GNS3 topology
    (see docs/adr/0004-phase2-gns3-lab-architecture.md and
    docs/adr/0006-full-surface-mango-branding.md):

      1. Verifies the session is elevated (Administrator).
      2. Forces TLS 1.2 (plus TLS 1.3 when the host/.NET build supports it) so
         Windows PowerShell 5.1 can reach the internal HTTPS control plane.
      3. Adds hosts-file fallback entries for the Admin/Portal hostnames when
         -EnsureHostsFallback is supplied or DNS resolution fails.
      4. Imports the internal MANGO Root CA into Cert:\LocalMachine\Root,
         verifying the SHA256 of the downloaded certificate before importing.
      5. Verifies trusted HTTPS against the Admin Dashboard (/api/instance).
      6. Installs the Mango-branded Windows VPN Client (mango-vpn-setup.exe,
         falling back to legacy netbird-installer.exe) after strict SHA-256
         verification against SHA256SUMS.txt or -ExpectedInstallerSha256,
         allowing unsigned test-drive builds by default (equivalent to Windows
         SmartScreen "More info -> Run anyway") unless -RequireAuthenticode is
         set, then ensures the 'NetBird' Windows service is running.
      7. Launches the browser OIDC + TOTP MFA onboarding flow via 'netbird up'.

    This script MUST run from an elevated Windows PowerShell session.

.PARAMETER AdminHost
    Admin Dashboard / NetBird Management hostname (default: admin.mango.local).

.PARAMETER PortalHost
    Companion Portal hostname (default: portal.mango.local).

.PARAMETER ServerIp
    IP address of the NetBird-Server, used for hosts-file fallback entries.

.PARAMETER CaCertPath
    Local path to the internal Root CA (ca.crt) to import into the machine store.

.PARAMETER ExpectedCaSha256
    Expected SHA256 of the Root CA downloaded from
    https://<AdminHost>/downloads/mango-root-ca.crt. Verified BEFORE import.

.PARAMETER InstallerPath
    Local path to the MANGO VPN Windows installer (.exe or .msi).

.PARAMETER ExpectedInstallerSha256
    Optional expected 64-char hex SHA256 of the installer (otherwise verified
    against SHA256SUMS.txt matching the installer filename).

.PARAMETER RequireAuthenticode
    Require a valid trusted Authenticode code-signing signature on the installer
    (disables default unsigned test-drive mode).

.PARAMETER SkipAuthenticodeCheck
    Backward-compatible alias retained so legacy invocations continue working
    (unsigned test-drive mode with mandatory SHA-256 verification is now the
    default when -RequireAuthenticode is not set).

.PARAMETER TrustLabCodeSigning
    When an installer is signed by a certificate chaining to the imported MANGO
    internal Root CA, also add the signer certificate to
    Cert:\LocalMachine\TrustedPublisher before checking Authenticode.

.PARAMETER EnsureHostsFallback
    Always write AdminHost/PortalHost hosts-file entries, even if DNS resolves.

.PARAMETER SkipConnect
    Skip the interactive 'netbird up' MFA onboarding flow.

.EXAMPLE
    .\Install-MangoVpnLab.ps1 -ExpectedCaSha256 'a1b2...64-hex...'

.EXAMPLE
    .\Install-MangoVpnLab.ps1 -CaCertPath .\ca.crt -InstallerPath .\mango-vpn-setup.exe -SkipConnect
#>
[CmdletBinding()]
param(
    [string]$AdminHost = 'admin.mango.local',
    [string]$PortalHost = 'portal.mango.local',
    [string]$ServerIp = '192.168.50.10',
    [string]$CaCertPath = '',
    [string]$ExpectedCaSha256 = '',
    [string]$InstallerPath = '',
    [string]$ExpectedInstallerSha256 = '',
    [switch]$RequireAuthenticode,
    [switch]$SkipAuthenticodeCheck,
    [switch]$TrustLabCodeSigning,
    [switch]$EnsureHostsFallback,
    [switch]$SkipConnect
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$NetBirdExePath = 'C:\Program Files\NetBird\netbird.exe'
$HostsPath = '{0}\System32\drivers\etc\hosts' -f $env:SystemRoot

function Write-Step {
    param([Parameter(Mandatory = $true)][string]$Message)
    Write-Host "==> $Message" -ForegroundColor Cyan
}

function Write-Ok {
    param([Parameter(Mandatory = $true)][string]$Message)
    Write-Host "    [OK] $Message" -ForegroundColor Green
}

function Write-Warn {
    param([Parameter(Mandatory = $true)][string]$Message)
    Write-Host "    [WARN] $Message" -ForegroundColor Yellow
}

function Test-IsAdministrator {
    $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
    $principal = New-Object Security.Principal.WindowsPrincipal($identity)
    return $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

function Enable-ModernTlsProtocol {
    # TLS 1.2 is always present on Windows PowerShell 5.1 (.NET Framework 4.5+).
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    # TLS 1.3 exists only on Windows 11 / newer .NET builds; resolve it by name
    # so older frameworks do not fail to parse the enum member.
    try {
        $tls13 = [Enum]::Parse([Net.SecurityProtocolType], 'Tls13', $true)
        [Net.ServicePointManager]::SecurityProtocol =
            [Net.ServicePointManager]::SecurityProtocol -bor $tls13
    }
    catch {
        # TLS 1.3 is unavailable on this Windows/.NET build; Tls12 is sufficient.
    }
}

function Test-DnsResolution {
    param([Parameter(Mandatory = $true)][string]$Name)
    try {
        Resolve-DnsName -Name $Name -ErrorAction Stop | Out-Null
        return $true
    }
    catch {
        return $false
    }
}

function Set-HostsEntry {
    param(
        [Parameter(Mandatory = $true)][string]$Path,
        [Parameter(Mandatory = $true)][string]$Address,
        [Parameter(Mandatory = $true)][string[]]$Names
    )

    $existing = @()
    if (Test-Path -LiteralPath $Path -PathType Leaf) {
        $existing = @(Get-Content -LiteralPath $Path)
    }

    $kept = New-Object System.Collections.Generic.List[string]
    foreach ($line in $existing) {
        $trimmed = $line.Trim()
        $isManaged = $false
        if ($trimmed -ne '' -and -not $trimmed.StartsWith('#')) {
            $tokens = $trimmed -split '\s+'
            if ($tokens.Count -ge 2) {
                foreach ($token in $tokens[1..($tokens.Count - 1)]) {
                    if ($Names -contains $token) { $isManaged = $true; break }
                }
            }
        }
        if (-not $isManaged) { $kept.Add($line) }
    }

    foreach ($name in $Names) {
        $kept.Add("$Address`t$name`t# MANGO VPN lab fallback")
    }

    Set-Content -LiteralPath $Path -Value $kept -Encoding ASCII
    Write-Ok "Hosts fallback: $($Names -join ', ') -> $Address"
}

function Get-Sha256EntryFromSumsText {
    param(
        [Parameter(Mandatory = $true)][string]$SumsText,
        [Parameter(Mandatory = $true)][string]$FileName
    )

    $escapedName = [Regex]::Escape($FileName)
    $sumMatch = [Regex]::Match($SumsText, "(?im)^([A-Fa-f0-9]{64})\s+\*?${escapedName}\s*$")
    if ($sumMatch.Success) {
        return $sumMatch.Groups[1].Value
    }
    return ''
}

function Install-MangoVpnClient {
    param([Parameter(Mandatory = $true)][string]$Installer)

    if (-not (Test-Path -LiteralPath $Installer -PathType Leaf)) {
        throw "MANGO VPN installer not found: $Installer"
    }

    $resolvedInstaller = (Resolve-Path -LiteralPath $Installer).Path
    $extension = [IO.Path]::GetExtension($resolvedInstaller).ToLowerInvariant()

    if ($extension -eq '.msi') {
        Write-Host "    Running msiexec /i /qn"
        $process = Start-Process -FilePath 'msiexec.exe' `
            -ArgumentList @('/i', ('"' + $resolvedInstaller + '"'), '/qn', '/norestart') `
            -Wait -PassThru
    }
    elseif ($extension -eq '.exe') {
        Write-Host "    Running silent MANGO VPN Client install (/S)"
        $process = Start-Process -FilePath $resolvedInstaller -ArgumentList '/S' -Wait -PassThru
        if ($process.ExitCode -notin @(0, 3010, 1641)) {
            Write-Warn "Silent '/S' install returned $($process.ExitCode); retrying via msiexec /qn."
            $process = Start-Process -FilePath 'msiexec.exe' `
                -ArgumentList @('/i', ('"' + $resolvedInstaller + '"'), '/qn', '/norestart') `
                -Wait -PassThru
        }
    }
    else {
        throw "MANGO VPN installer must be an .exe or .msi file: $resolvedInstaller"
    }

    if ($process.ExitCode -notin @(0, 3010, 1641)) {
        throw "MANGO VPN Client installation failed with exit code $($process.ExitCode)."
    }
}

# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------
Write-Step 'Checking Administrator elevation'
if (-not (Test-IsAdministrator)) {
    Write-Host 'ERROR: This script must run from an elevated (Administrator) Windows PowerShell session.' -ForegroundColor Red
    Write-Host '       Right-click PowerShell, choose "Run as administrator", then re-run this script.' -ForegroundColor Red
    exit 1
}
Write-Ok 'Running elevated.'

if ($RequireAuthenticode -and $SkipAuthenticodeCheck) {
    Write-Host 'ERROR: Cannot combine -RequireAuthenticode and -SkipAuthenticodeCheck.' -ForegroundColor Red
    exit 1
}

try {
    Write-Step 'Enabling TLS 1.2 (and TLS 1.3 when supported)'
    Enable-ModernTlsProtocol
    Write-Ok "SecurityProtocol = $([Net.ServicePointManager]::SecurityProtocol)"

    Write-Step 'Ensuring hostname resolution'
    $dnsOk = $true
    foreach ($name in @($AdminHost, $PortalHost)) {
        if (Test-DnsResolution -Name $name) {
            Write-Ok "DNS resolved: $name"
        }
        else {
            Write-Warn "DNS resolution failed: $name"
            $dnsOk = $false
        }
    }
    if ($EnsureHostsFallback -or -not $dnsOk) {
        Set-HostsEntry -Path $HostsPath -Address $ServerIp -Names @($AdminHost, $PortalHost)
    }

    Write-Step 'Importing MANGO internal Root CA into Cert:\LocalMachine\Root'
    $caPathToImport = ''
    $temporaryCaPath = ''
    try {
        if (-not [string]::IsNullOrWhiteSpace($CaCertPath)) {
            if (-not (Test-Path -LiteralPath $CaCertPath -PathType Leaf)) {
                throw "CA certificate file not found: $CaCertPath"
            }
            $caPathToImport = (Resolve-Path -LiteralPath $CaCertPath).Path
            Write-Ok "Using local CA certificate: $caPathToImport"
        }
        elseif (-not [string]::IsNullOrWhiteSpace($ExpectedCaSha256)) {
            if ($ExpectedCaSha256 -notmatch '^[A-Fa-f0-9]{64}$') {
                throw '-ExpectedCaSha256 must be exactly 64 hexadecimal characters.'
            }

            $caUrl = "https://$AdminHost/downloads/mango-root-ca.crt"
            $temporaryCaPath = Join-Path $env:TEMP 'mango-root-ca.crt'
            Write-Host "    Downloading $caUrl"

            # The Root CA is not trusted yet, so allow only this specific
            # host/path download; the SHA256 below is the real integrity gate.
            $previousCallback = [Net.ServicePointManager]::ServerCertificateValidationCallback
            try {
                $scopedCallback = [Net.Security.RemoteCertificateValidationCallback] {
                    param($webRequest, $certificate, $chain, $sslPolicyErrors)
                    if ($webRequest -is [Net.HttpWebRequest]) {
                        return ($webRequest.RequestUri.Host -eq $AdminHost) -and
                            ($webRequest.RequestUri.AbsolutePath -eq '/downloads/mango-root-ca.crt') -and
                            ($webRequest.Method -eq 'GET')
                    }
                    return $false
                }
                [Net.ServicePointManager]::ServerCertificateValidationCallback = $scopedCallback
                Invoke-WebRequest -Uri $caUrl -OutFile $temporaryCaPath -UseBasicParsing -ErrorAction Stop
            }
            finally {
                [Net.ServicePointManager]::ServerCertificateValidationCallback = $previousCallback
            }

            $actualHash = (Get-FileHash -LiteralPath $temporaryCaPath -Algorithm SHA256).Hash
            if (-not [string]::Equals($actualHash, $ExpectedCaSha256, [StringComparison]::OrdinalIgnoreCase)) {
                throw "Downloaded Root CA SHA256 mismatch (expected $ExpectedCaSha256; got $actualHash). Aborting before import."
            }
            Write-Ok "SHA256 verified: $actualHash"
            $caPathToImport = $temporaryCaPath
        }
        else {
            throw 'Provide -CaCertPath or -ExpectedCaSha256 to establish trust for the lab Root CA.'
        }

        $importedCaCert = Import-Certificate -FilePath $caPathToImport -CertStoreLocation 'Cert:\LocalMachine\Root'
        Write-Ok 'Root CA imported into Cert:\LocalMachine\Root.'
    }
    finally {
        if (-not [string]::IsNullOrWhiteSpace($temporaryCaPath) -and (Test-Path -LiteralPath $temporaryCaPath)) {
            Remove-Item -LiteralPath $temporaryCaPath -Force
        }
    }

    Write-Step 'Verifying trusted HTTPS against the Admin Dashboard'
    $instanceUrl = "https://$AdminHost/api/instance"
    Invoke-WebRequest -Uri $instanceUrl -UseBasicParsing -ErrorAction Stop | Out-Null
    Write-Ok "Trusted HTTPS verified: $instanceUrl"

    Write-Step 'Checking MANGO VPN Client'
    if (Test-Path -LiteralPath $NetBirdExePath -PathType Leaf) {
        Write-Ok "MANGO VPN Client already installed: $NetBirdExePath"
    }
    else {
        $installerToRun = $InstallerPath
        $downloadedInstaller = $false
        $installerFileName = ''
        if ([string]::IsNullOrWhiteSpace($installerToRun)) {
            $primaryUrl = "https://$AdminHost/downloads/mango-vpn-setup.exe"
            $fallbackUrl = "https://$AdminHost/downloads/netbird-installer.exe"
            $tempGuid = [Guid]::NewGuid().ToString('N')
            $primaryTemp = Join-Path $env:TEMP ("mango-vpn-setup-$tempGuid.exe")

            try {
                Write-Host "    Downloading $primaryUrl"
                Invoke-WebRequest -Uri $primaryUrl -OutFile $primaryTemp -UseBasicParsing -ErrorAction Stop
                $installerToRun = $primaryTemp
                $installerFileName = 'mango-vpn-setup.exe'
                $downloadedInstaller = $true
            }
            catch {
                if (Test-Path -LiteralPath $primaryTemp) {
                    Remove-Item -LiteralPath $primaryTemp -Force
                }
                Write-Warn "mango-vpn-setup.exe not staged on $AdminHost; falling back to $fallbackUrl"
                $fallbackTemp = Join-Path $env:TEMP ("netbird-installer-$tempGuid.exe")
                Write-Host "    Downloading $fallbackUrl"
                Invoke-WebRequest -Uri $fallbackUrl -OutFile $fallbackTemp -UseBasicParsing -ErrorAction Stop
                $installerToRun = $fallbackTemp
                $installerFileName = 'netbird-installer.exe'
                $downloadedInstaller = $true
            }
        }
        else {
            if (-not (Test-Path -LiteralPath $installerToRun -PathType Leaf)) {
                throw "MANGO VPN installer not found: $installerToRun"
            }
            $installerFileName = [IO.Path]::GetFileName((Resolve-Path -LiteralPath $installerToRun).Path)
        }

        try {
            if (-not (Test-Path -LiteralPath $installerToRun -PathType Leaf)) {
                throw "MANGO VPN installer not found: $installerToRun"
            }

            $expectedHash = $ExpectedInstallerSha256.Trim()
            if ([string]::IsNullOrWhiteSpace($expectedHash) -and -not $downloadedInstaller) {
                $localSumsPath = Join-Path (Split-Path -Parent (Resolve-Path -LiteralPath $installerToRun).Path) 'SHA256SUMS.txt'
                if (Test-Path -LiteralPath $localSumsPath -PathType Leaf) {
                    $localSumsText = Get-Content -LiteralPath $localSumsPath -Raw
                    $expectedHash = Get-Sha256EntryFromSumsText -SumsText $localSumsText -FileName $installerFileName
                }
            }
            if ([string]::IsNullOrWhiteSpace($expectedHash)) {
                try {
                    $sumsResponse = Invoke-WebRequest -Uri "https://$AdminHost/downloads/SHA256SUMS.txt" -UseBasicParsing -ErrorAction Stop
                    if ($sumsResponse.Content -is [byte[]]) {
                        $sumsText = [System.Text.Encoding]::UTF8.GetString($sumsResponse.Content)
                    }
                    else {
                        $sumsText = [string]$sumsResponse.Content
                    }
                    $expectedHash = Get-Sha256EntryFromSumsText -SumsText $sumsText -FileName $installerFileName
                }
                catch {
                    if ($downloadedInstaller) {
                        throw
                    }
                }
            }
            if ([string]::IsNullOrWhiteSpace($expectedHash)) {
                throw "SHA-256 verification required before running $installerFileName. Provide -ExpectedInstallerSha256 or ensure SHA256SUMS.txt contains an entry for $installerFileName."
            }
            if ($expectedHash -notmatch '^[A-Fa-f0-9]{64}$') {
                throw '-ExpectedInstallerSha256 must be exactly 64 hexadecimal characters.'
            }

            $installerHash = (Get-FileHash -LiteralPath $installerToRun -Algorithm SHA256).Hash
            if (-not [string]::Equals($installerHash, $expectedHash, [StringComparison]::OrdinalIgnoreCase)) {
                throw "MANGO VPN installer SHA256 mismatch for $installerFileName (expected $expectedHash; got $installerHash)."
            }
            Write-Ok "Installer SHA256 verified ($installerFileName): $installerHash"

            $sig = Get-AuthenticodeSignature -LiteralPath $installerToRun
            if ($TrustLabCodeSigning -and $sig.Status -ne [Management.Automation.SignatureStatus]::Valid -and $null -ne $sig.SignerCertificate -and $null -ne $importedCaCert) {
                $chain = New-Object System.Security.Cryptography.X509Certificates.X509Chain
                try {
                    $chain.ChainPolicy.RevocationMode = [System.Security.Cryptography.X509Certificates.X509RevocationMode]::NoCheck
                    [void]$chain.Build($sig.SignerCertificate)
                    if ($chain.ChainElements.Count -gt 0) {
                        $rootCert = $chain.ChainElements[$chain.ChainElements.Count - 1].Certificate
                        if ([string]::Equals($rootCert.Thumbprint, $importedCaCert.Thumbprint, [StringComparison]::OrdinalIgnoreCase)) {
                            $pubStore = New-Object System.Security.Cryptography.X509Certificates.X509Store('TrustedPublisher', 'LocalMachine')
                            $pubStore.Open([System.Security.Cryptography.X509Certificates.OpenFlags]::ReadWrite)
                            try {
                                $pubStore.Add($sig.SignerCertificate)
                            }
                            finally {
                                $pubStore.Close()
                            }
                            Write-Ok "Trusted lab code-signing certificate in Cert:\LocalMachine\TrustedPublisher ($($sig.SignerCertificate.Subject))."
                            $sig = Get-AuthenticodeSignature -LiteralPath $installerToRun
                        }
                    }
                }
                finally {
                    $chain.Dispose()
                }
            }

            if ($sig.Status -eq [Management.Automation.SignatureStatus]::Valid) {
                Write-Ok "Installer Authenticode signature verified ($($sig.SignerCertificate.Subject))."
            }
            elseif ($sig.Status -eq [Management.Automation.SignatureStatus]::HashMismatch) {
                throw "MANGO VPN installer has a corrupted Authenticode signature ($($sig.Status)). Aborting."
            }
            elseif ($RequireAuthenticode) {
                throw "MANGO VPN installer Authenticode signature is not valid ($($sig.Status)) and -RequireAuthenticode was specified."
            }
            else {
                Write-Warn 'Unsigned test-drive installer allowed (SHA-256 verified; equivalent to Windows SmartScreen "More info -> Run anyway"). Pass -RequireAuthenticode to enforce commercial/CA code signing.'
            }

            Install-MangoVpnClient -Installer $installerToRun
        }
        finally {
            if ($downloadedInstaller -and (Test-Path -LiteralPath $installerToRun)) {
                Remove-Item -LiteralPath $installerToRun -Force
            }
        }

        if (-not (Test-Path -LiteralPath $NetBirdExePath -PathType Leaf)) {
            throw "MANGO VPN Client installation did not create the expected binary: $NetBirdExePath"
        }
        Write-Ok "MANGO VPN Client installed: $NetBirdExePath"
    }

    Write-Step "Ensuring the MANGO VPN ('NetBird') Windows service is running"
    $netbirdService = Get-Service -Name 'NetBird' -ErrorAction SilentlyContinue
    if ($null -eq $netbirdService) {
        & $NetBirdExePath service install
        if ($LASTEXITCODE -ne 0) {
            throw "netbird service install failed with exit code $LASTEXITCODE."
        }
        $netbirdService = Get-Service -Name 'NetBird' -ErrorAction Stop
    }
    if ($netbirdService.Status -ne [ServiceProcess.ServiceControllerStatus]::Running) {
        Start-Service -Name 'NetBird' -ErrorAction Stop
        $netbirdService = Get-Service -Name 'NetBird' -ErrorAction Stop
        $netbirdService.WaitForStatus([ServiceProcess.ServiceControllerStatus]::Running, [TimeSpan]::FromSeconds(30))
    }
    Write-Ok "MANGO VPN ('NetBird') service status: $($netbirdService.Status)"

    if (-not $SkipConnect) {
        Write-Step 'Starting MANGO VPN Client onboarding (browser OIDC + TOTP MFA)'
        & $NetBirdExePath up --management-url "https://${AdminHost}:443"
        if ($LASTEXITCODE -ne 0) {
            throw "netbird up failed with exit code $LASTEXITCODE."
        }
        Write-Ok 'MANGO VPN Client connect requested.'
    }
    else {
        Write-Step 'Skipping MANGO VPN Client connect (-SkipConnect).'
    }

    Write-Host ''
    Write-Host "Companion Portal : https://$PortalHost" -ForegroundColor Green
    Write-Host "Windows Installer: https://$AdminHost/downloads/mango-vpn-setup.exe" -ForegroundColor Cyan
    Write-Host 'Tip (manual browser download): Verify SHA256SUMS.txt, then if Windows SmartScreen prompts on an unsigned test-drive build choose "More info" -> "Run anyway".' -ForegroundColor DarkGray
}
catch {
    Write-Host ''
    Write-Host "ERROR: $($_.Exception.Message)" -ForegroundColor Red
    exit 1
}
