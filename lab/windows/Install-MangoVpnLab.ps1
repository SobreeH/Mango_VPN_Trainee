#Requires -Version 5.1
<#
.SYNOPSIS
    Onboards a Windows 10/11 Device into the Phase 2 MANGO VPN GNS3 lab.

.DESCRIPTION
    Idempotently prepares a Windows 10/11 lab VM for the Phase 2 GNS3 topology
    (see docs/adr/0004-phase2-gns3-lab-architecture.md):

      1. Verifies the session is elevated (Administrator).
      2. Forces TLS 1.2 (plus TLS 1.3 when the host/.NET build supports it) so
         Windows PowerShell 5.1 can reach the internal HTTPS control plane.
      3. Adds hosts-file fallback entries for the Admin/Portal hostnames when
         -EnsureHostsFallback is supplied or DNS resolution fails.
      4. Imports the internal MANGO Root CA into Cert:\LocalMachine\Root,
         verifying the SHA256 of the downloaded certificate before importing.
      5. Verifies trusted HTTPS against the Admin Dashboard (/api/instance).
      6. Installs the official BSD-3-Clause NetBird Windows VPN Client if it is
         missing, then ensures the 'NetBird' Windows service is running.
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
    Local path to the NetBird Windows installer (.exe or .msi).

.PARAMETER EnsureHostsFallback
    Always write AdminHost/PortalHost hosts-file entries, even if DNS resolves.

.PARAMETER SkipConnect
    Skip the interactive 'netbird up' MFA onboarding flow.

.EXAMPLE
    .\Install-MangoVpnLab.ps1 -ExpectedCaSha256 'a1b2...64-hex...'

.EXAMPLE
    .\Install-MangoVpnLab.ps1 -CaCertPath .\ca.crt -InstallerPath .\netbird-installer.exe -SkipConnect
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
    [switch]$SkipAuthenticodeCheck,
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

function Install-NetBirdClient {
    param([Parameter(Mandatory = $true)][string]$Installer)

    if (-not (Test-Path -LiteralPath $Installer -PathType Leaf)) {
        throw "NetBird installer not found: $Installer"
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
        Write-Host "    Running silent install (/S)"
        $process = Start-Process -FilePath $resolvedInstaller -ArgumentList '/S' -Wait -PassThru
        if ($process.ExitCode -notin @(0, 3010, 1641)) {
            Write-Warn "Silent '/S' install returned $($process.ExitCode); retrying via msiexec /qn."
            $process = Start-Process -FilePath 'msiexec.exe' `
                -ArgumentList @('/i', ('"' + $resolvedInstaller + '"'), '/qn', '/norestart') `
                -Wait -PassThru
        }
    }
    else {
        throw "NetBird installer must be an .exe or .msi file: $resolvedInstaller"
    }

    if ($process.ExitCode -notin @(0, 3010, 1641)) {
        throw "NetBird installation failed with exit code $($process.ExitCode)."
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

        Import-Certificate -FilePath $caPathToImport -CertStoreLocation 'Cert:\LocalMachine\Root' | Out-Null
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

    Write-Step 'Checking NetBird Windows VPN Client'
    if (Test-Path -LiteralPath $NetBirdExePath -PathType Leaf) {
        Write-Ok "NetBird already installed: $NetBirdExePath"
    }
    else {
        $installerToRun = $InstallerPath
        $downloadedInstaller = $false
        if ([string]::IsNullOrWhiteSpace($installerToRun)) {
            $installerToRun = Join-Path $env:TEMP ('netbird-installer-' + [Guid]::NewGuid().ToString('N') + '.exe')
            Write-Host "    Downloading https://$AdminHost/downloads/netbird-installer.exe"
            Invoke-WebRequest -Uri "https://$AdminHost/downloads/netbird-installer.exe" `
                -OutFile $installerToRun -UseBasicParsing -ErrorAction Stop
            $downloadedInstaller = $true
        }

        try {
            if (-not (Test-Path -LiteralPath $installerToRun -PathType Leaf)) {
                throw "NetBird installer not found: $installerToRun"
            }

            $expectedHash = $ExpectedInstallerSha256.Trim()
            if ([string]::IsNullOrWhiteSpace($expectedHash) -and $downloadedInstaller) {
                $sumsResponse = Invoke-WebRequest -Uri "https://$AdminHost/downloads/SHA256SUMS.txt" -UseBasicParsing -ErrorAction Stop
                $sumsText = [string]$sumsResponse.Content
                $sumMatch = [Regex]::Match($sumsText, '(?im)^([A-Fa-f0-9]{64})\s+\*?netbird-installer\.exe\s*$')
                if (-not $sumMatch.Success) {
                    throw 'SHA256SUMS.txt did not contain a valid SHA-256 entry for netbird-installer.exe.'
                }
                $expectedHash = $sumMatch.Groups[1].Value
            }
            if (-not [string]::IsNullOrWhiteSpace($expectedHash)) {
                if ($expectedHash -notmatch '^[A-Fa-f0-9]{64}$') {
                    throw '-ExpectedInstallerSha256 must be exactly 64 hexadecimal characters.'
                }
                $installerHash = (Get-FileHash -LiteralPath $installerToRun -Algorithm SHA256).Hash
                if (-not [string]::Equals($installerHash, $expectedHash, [StringComparison]::OrdinalIgnoreCase)) {
                    throw "NetBird installer SHA256 mismatch (expected $expectedHash; got $installerHash)."
                }
                Write-Ok "Installer SHA256 verified: $installerHash"
            }

            if ($SkipAuthenticodeCheck) {
                if ([string]::IsNullOrWhiteSpace($expectedHash)) {
                    throw '-SkipAuthenticodeCheck requires -ExpectedInstallerSha256 (or a verified SHA256SUMS.txt download) so installer integrity is still verified.'
                }
                Write-Warn 'Skipping Authenticode check (-SkipAuthenticodeCheck); SHA256 hash was verified.'
            }
            else {
                $sig = Get-AuthenticodeSignature -LiteralPath $installerToRun
                if ($sig.Status -ne [Management.Automation.SignatureStatus]::Valid) {
                    throw "NetBird installer Authenticode signature is not valid ($($sig.Status))."
                }
                Write-Ok "Installer Authenticode signature verified ($($sig.SignerCertificate.Subject))."
            }

            Install-NetBirdClient -Installer $installerToRun
        }
        finally {
            if ($downloadedInstaller -and (Test-Path -LiteralPath $installerToRun)) {
                Remove-Item -LiteralPath $installerToRun -Force
            }
        }

        if (-not (Test-Path -LiteralPath $NetBirdExePath -PathType Leaf)) {
            throw "NetBird installation did not create the expected client: $NetBirdExePath"
        }
        Write-Ok "NetBird installed: $NetBirdExePath"
    }

    Write-Step "Ensuring the 'NetBird' Windows service is running"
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
    Write-Ok "NetBird service status: $($netbirdService.Status)"

    if (-not $SkipConnect) {
        Write-Step 'Starting NetBird onboarding (browser OIDC + TOTP MFA)'
        & $NetBirdExePath up --management-url "https://${AdminHost}:443"
        if ($LASTEXITCODE -ne 0) {
            throw "netbird up failed with exit code $LASTEXITCODE."
        }
        Write-Ok 'NetBird connect requested.'
    }
    else {
        Write-Step 'Skipping NetBird connect (-SkipConnect).'
    }

    Write-Host ''
    Write-Host "Companion Portal: https://$PortalHost" -ForegroundColor Green
}
catch {
    Write-Host ''
    Write-Host "ERROR: $($_.Exception.Message)" -ForegroundColor Red
    exit 1
}
