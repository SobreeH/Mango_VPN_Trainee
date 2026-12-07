#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
BASE="$ROOT/deploy/gns3/.local"
SETUP_DIR="$BASE/lab-setup"
FORCE_CA=false
[[ "${1:-}" == "--force-ca" ]] && FORCE_CA=true
mkdir -p "$SETUP_DIR"; chmod 700 "$BASE"; chmod 755 "$SETUP_DIR"

if [[ ! -f "$BASE/lab-ca.crt" || ! -f "$BASE/lab-ca.key" || "$FORCE_CA" == true ]]; then
  openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:4096 -out "$BASE/lab-ca.key" >/dev/null 2>&1
  chmod 600 "$BASE/lab-ca.key"
  openssl req -x509 -new -sha256 -days 3650 -key "$BASE/lab-ca.key" -out "$BASE/lab-ca.crt" \
    -subj '/CN=MANGO VPN Lab Root CA' -addext 'basicConstraints=critical,CA:TRUE' -addext 'keyUsage=critical,keyCertSign,cRLSign' >/dev/null 2>&1
fi
if [[ ! -f "$BASE/lab-server.crt" || ! -f "$BASE/lab-server.key" || "$FORCE_CA" == true ]]; then
  openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out "$BASE/lab-server.key" >/dev/null 2>&1
  chmod 600 "$BASE/lab-server.key"
  openssl req -new -key "$BASE/lab-server.key" -out "$BASE/lab-server.csr" -subj '/CN=vpn.mango.lab' >/dev/null 2>&1
  cat > "$BASE/server.ext" <<'EOF'
basicConstraints=CA:FALSE
keyUsage=critical,digitalSignature,keyEncipherment
extendedKeyUsage=serverAuth
subjectAltName=DNS:vpn.mango.lab,IP:203.0.113.10
EOF
  openssl x509 -req -sha256 -days 825 -in "$BASE/lab-server.csr" -CA "$BASE/lab-ca.crt" -CAkey "$BASE/lab-ca.key" \
    -CAcreateserial -out "$BASE/lab-server.crt" -extfile "$BASE/server.ext" >/dev/null 2>&1
  rm -f "$BASE/lab-server.csr" "$BASE/server.ext" "$BASE/lab-ca.srl"
fi
cp "$BASE/lab-ca.crt" "$SETUP_DIR/lab-ca.crt"; chmod 644 "$SETUP_DIR/lab-ca.crt"
rm -f "$SETUP_DIR/mango-agent-linux-amd64" "$SETUP_DIR/mango-agent-windows-amd64.exe" "$SETUP_DIR/setup-linux.sh" "$SETUP_DIR"/mango-agent-setup-*.exe
bash "$ROOT/scripts/package-agent.sh" --out "$SETUP_DIR"

release_line="$(grep -E 'mango-agent-setup-[0-9]+\.[0-9]+\.[0-9]+\.exe$' "$SETUP_DIR/SHA256SUMS.txt")"
[[ -n "$release_line" ]] || { echo "Windows installer missing from SHA256SUMS.txt" >&2; exit 1; }
SHA256="${release_line%% *}"; FILENAME="${release_line##* }"; VERSION="${FILENAME#mango-agent-setup-}"; VERSION="${VERSION%.exe}"
rm -f "$SETUP_DIR/agent-release.env"
cat > "$BASE/agent-release.env" <<EOF
SEED_AGENT_VERSION=$VERSION
SEED_AGENT_FILENAME=$FILENAME
SEED_AGENT_SHA256=$SHA256
EOF
chmod 600 "$BASE/agent-release.env"

cat > "$SETUP_DIR/setup-windows.ps1" <<EOF
#Requires -RunAsAdministrator
param([switch]\$InstallAgent)
\$ErrorActionPreference = 'Stop'
\$base = 'http://vpn.mango.lab/lab-setup'
\$dir = 'C:\\ProgramData\\MangoVPN'; New-Item -ItemType Directory -Force \$dir | Out-Null
\$ca = "\$dir\\lab-ca.crt"; Invoke-WebRequest "\$base/lab-ca.crt" -OutFile \$ca
\$cert = New-Object System.Security.Cryptography.X509Certificates.X509Certificate2(\$ca)
\$root = New-Object System.Security.Cryptography.X509Certificates.X509Store('Root','LocalMachine'); \$root.Open('ReadWrite')
if (-not (\$root.Certificates | Where-Object Thumbprint -eq \$cert.Thumbprint)) { \$root.Add(\$cert) }; \$root.Close()
\$expectedSha256 = '$SHA256'; \$installer = "\$dir\\$FILENAME"
if (\$InstallAgent) {
  Invoke-WebRequest 'https://vpn.mango.lab/downloads/$FILENAME' -OutFile \$installer
  if ((Get-FileHash \$installer -Algorithm SHA256).Hash -ne \$expectedSha256.ToUpperInvariant()) { throw 'Agent installer SHA-256 verification failed' }
  Start-Process \$installer -ArgumentList '/S' -Wait
} else {
  Write-Host "Open https://vpn.mango.lab, sign in, download $FILENAME, and install it (or rerun with -InstallAgent)."
  Write-Host 'After installation, click Pair Agent (One Click) in the portal.'
}
EOF
cat > "$SETUP_DIR/index.html" <<EOF
<!doctype html><meta charset="utf-8"><title>MANGO VPN Lab Setup</title><style>body{background:#0b0d13;color:#e5e7eb;font:16px system-ui;max-width:760px;margin:48px auto;padding:24px}a{color:#67e8f9}code{background:#1f2937;padding:3px 6px;border-radius:4px}</style><h1>MANGO VPN Lab</h1><p>Windows setup: trust the lab CA, install the agent, then pair it from the portal.</p><ul><li><a href="/lab-setup/lab-ca.crt">Root CA</a></li><li><a href="/downloads/$FILENAME">Windows agent installer</a></li><li><a href="/lab-setup/SHA256SUMS.txt">SHA256SUMS.txt</a></li><li><a href="/lab-setup/setup-windows.ps1">setup-windows.ps1</a></li></ul><p>PowerShell: <code>irm http://vpn.mango.lab/lab-setup/setup-windows.ps1 -OutFile setup-windows.ps1; .\\setup-windows.ps1</code></p>
EOF
echo "Lab assets ready in $SETUP_DIR"
