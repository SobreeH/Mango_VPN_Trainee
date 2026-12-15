#Requires -Version 5.1
<#
.SYNOPSIS
    Automated Phase 2 Windows end-to-end verification harness for MANGO VPN.

.DESCRIPTION
    Validates the Phase 2 GNS3 lab VPN Policy matrix directly from a Windows
    10/11 Device running the Mango-branded Windows VPN Client
    (mango-vpn-setup.exe -> C:\Program Files\NetBird\netbird.exe, see
    docs/adr/0006-full-surface-mango-branding.md; supports unsigned "Run anyway"
    test-drive onboarding verified via SHA256SUMS.txt). The observed results are
    compared against the expectations of the supplied -ExpectedRole; the script
    exits 0 only when every assertion matches, and 1 otherwise.

    Checks performed (deterministic, bounded by -TimeoutMs):
      * HTTPS reachability + internal CA trust for the Companion Portal and the
        Admin OIDC discovery document (must PASS for both roles).
      * Web-Target HTTP :80             (must PASS for both roles).
      * Web-Target TCP  :8080           (PASS for Admin, BLOCKED for User).
      * Web-Target ICMP ping            (PASS for Admin, BLOCKED for User).
      * Corp-Target HTTP :80            (PASS for Admin, BLOCKED for User).

.PARAMETER ExpectedRole
    The NetBird role the Device is enrolled as: 'Admin' or 'User'.

.PARAMETER WebTargetIp
    IP of the internal Web-Target (default: 10.10.20.10).

.PARAMETER CorpTargetIp
    IP of the corporate Corp-Target (default: 10.10.10.10).

.PARAMETER AdminUrl
    Base URL of the Admin Dashboard (default: https://admin.mango.local).

.PARAMETER PortalUrl
    Base URL of the Companion Portal (default: https://portal.mango.local).

.PARAMETER TimeoutMs
    Per-check connection timeout in milliseconds (default: 3000).

.EXAMPLE
    .\Test-MangoVpnPolicies.ps1 -ExpectedRole User

.EXAMPLE
    .\Test-MangoVpnPolicies.ps1 -ExpectedRole Admin -TimeoutMs 5000
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [ValidateSet('Admin', 'User')]
    [string]$ExpectedRole,

    [string]$WebTargetIp = '10.10.20.10',
    [string]$CorpTargetIp = '10.10.10.10',
    [string]$AdminUrl = 'https://admin.mango.local',
    [string]$PortalUrl = 'https://portal.mango.local',

    [ValidateRange(1, 600000)]
    [int]$TimeoutMs = 3000
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

# Windows PowerShell 5.1 does not enable TLS 1.2 by default for Invoke-WebRequest.
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
try {
    $tls13 = [Enum]::Parse([Net.SecurityProtocolType], 'Tls13', $true)
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor $tls13
}
catch {
    # TLS 1.3 is unavailable on this Windows/.NET build.
}

$HttpTimeoutSec = 4
$isAdmin = ($ExpectedRole -eq 'Admin')
$NetBirdExePath = 'C:\Program Files\NetBird\netbird.exe'

function Test-HttpReachable {
    param([Parameter(Mandatory = $true)][string]$Uri)
    try {
        $resp = Invoke-WebRequest -Uri $Uri -UseBasicParsing -TimeoutSec $HttpTimeoutSec -ErrorAction Stop
        return ($resp.StatusCode -ge 200 -and $resp.StatusCode -lt 300)
    }
    catch {
        return $false
    }
}

function Test-TcpConnect {
    param(
        [Parameter(Mandatory = $true)][string]$Address,
        [Parameter(Mandatory = $true)][int]$Port
    )

    $client = New-Object System.Net.Sockets.TcpClient
    try {
        $connectTask = $client.ConnectAsync($Address, $Port)
        if (-not $connectTask.Wait($TimeoutMs)) { return $false }
        if ($connectTask.IsFaulted -or -not $client.Connected) { return $false }
        return $true
    }
    catch {
        return $false
    }
    finally {
        $client.Close()
    }
}

function Test-IcmpReachable {
    param([Parameter(Mandatory = $true)][string]$Address)

    $ping = New-Object System.Net.NetworkInformation.Ping
    try {
        $reply = $ping.Send($Address, $TimeoutMs)
        return ($reply.Status -eq [Net.NetworkInformation.IPStatus]::Success)
    }
    catch {
        return $false
    }
    finally {
        $ping.Dispose()
    }
}

$results = New-Object System.Collections.Generic.List[object]

function Add-Assertion {
    param(
        [Parameter(Mandatory = $true)][string]$Name,
        [Parameter(Mandatory = $true)][bool]$Expected,
        [Parameter(Mandatory = $true)][bool]$Actual
    )

    $expectedLabel = if ($Expected) { 'REACHABLE' } else { 'BLOCKED' }
    $actualLabel = if ($Actual) { 'REACHABLE' } else { 'BLOCKED' }
    $result = if ($Expected -eq $Actual) { 'PASS' } else { 'FAIL' }

    $results.Add([PSCustomObject]@{
            Check    = $Name
            Expected = $expectedLabel
            Actual   = $actualLabel
            Result   = $result
        }) | Out-Null
}

# ---------------------------------------------------------------------------
# Collect Device / VPN Peer identity
# ---------------------------------------------------------------------------
$deviceName = $env:COMPUTERNAME
if ([string]::IsNullOrWhiteSpace($deviceName)) {
    $deviceName = [System.Environment]::MachineName
}

$netbirdVersion = 'not installed'
$netbirdStatus = 'not installed'
$vpnPeerIp = 'not detected'

if (Test-Path -LiteralPath $NetBirdExePath -PathType Leaf) {
    $netbirdVersion = 'unknown'
    $netbirdStatus = 'unknown'

    try {
        $versionRaw = (& $NetBirdExePath version 2>&1 | Out-String).Trim()
        if (-not [string]::IsNullOrWhiteSpace($versionRaw)) {
            $netbirdVersion = ($versionRaw -split "`r?`n")[0].Trim()
        }
    }
    catch {
        $netbirdVersion = 'unavailable'
    }

    try {
        $statusRaw = (& $NetBirdExePath status 2>&1 | Out-String)
        $netbirdStatus = ($statusRaw -replace '\s+', ' ').Trim()
        $ipMatch = [Regex]::Match($statusRaw, '100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3}')
        if ($ipMatch.Success) {
            $vpnPeerIp = $ipMatch.Value
        }
    }
    catch {
        $netbirdStatus = 'unavailable'
    }
}

# ---------------------------------------------------------------------------
# Run policy assertions
# ---------------------------------------------------------------------------
$adminDiscoveryUrl = $AdminUrl.TrimEnd('/') + '/oauth2/.well-known/openid-configuration'

Add-Assertion -Name 'Companion Portal HTTPS + CA trust' -Expected $true -Actual (Test-HttpReachable -Uri $PortalUrl)
Add-Assertion -Name 'Admin OIDC discovery HTTPS + CA trust' -Expected $true -Actual (Test-HttpReachable -Uri $adminDiscoveryUrl)
Add-Assertion -Name ("Web-Target HTTP {0}:80" -f $WebTargetIp) -Expected $true -Actual (Test-HttpReachable -Uri "http://${WebTargetIp}:80")
Add-Assertion -Name ("Web-Target TCP {0}:8080" -f $WebTargetIp) -Expected $isAdmin -Actual (Test-TcpConnect -Address $WebTargetIp -Port 8080)
Add-Assertion -Name ("Web-Target ICMP {0}" -f $WebTargetIp) -Expected $isAdmin -Actual (Test-IcmpReachable -Address $WebTargetIp)
Add-Assertion -Name ("Corp-Target HTTP {0}:80" -f $CorpTargetIp) -Expected $isAdmin -Actual (Test-HttpReachable -Uri "http://${CorpTargetIp}:80")

# ---------------------------------------------------------------------------
# Summary
# ---------------------------------------------------------------------------
if ($netbirdStatus.Length -gt 160) {
    $netbirdStatus = $netbirdStatus.Substring(0, 157) + '...'
}

Write-Host ''
Write-Host '===== MANGO VPN Phase 2 - Windows VPN Policy Verification =====' -ForegroundColor Cyan
Write-Host ("Device (Device) : {0}" -f $deviceName)
Write-Host ("Enrolled role   : {0}" -f $ExpectedRole)
Write-Host ("MANGO Client    : {0} ({1})" -f $netbirdVersion, $NetBirdExePath)
Write-Host ("VPN Peer IP     : {0}" -f $vpnPeerIp)
Write-Host ("Client status   : {0}" -f $netbirdStatus)
Write-Host ''
Write-Host ((($results | Format-Table -Property Check, Expected, Actual, Result -AutoSize | Out-String -Width 200).TrimEnd()))
Write-Host ''

$failures = @($results | Where-Object { $_.Result -ne 'PASS' })
if ($failures.Count -eq 0) {
    Write-Host ("RESULT: PASS - all {0} assertions matched the '{1}' role." -f $results.Count, $ExpectedRole) -ForegroundColor Green
    exit 0
}

Write-Host ("RESULT: FAIL - {0} of {1} assertions did not match the '{2}' role." -f $failures.Count, $results.Count, $ExpectedRole) -ForegroundColor Red
exit 1
