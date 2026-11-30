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
(cd "$ROOT/Sobree/agent-windows" && GOOS=windows GOARCH=amd64 go build -o "$SETUP_DIR/mango-agent-windows-amd64.exe" .)
(cd "$ROOT/Sobree/agent-windows" && GOOS=linux GOARCH=amd64 go build -o "$SETUP_DIR/mango-agent-linux-amd64" .)
chmod 755 "$SETUP_DIR"/mango-agent-*
cat > "$SETUP_DIR/setup-windows.ps1" <<'EOF'
#Requires -RunAsAdministrator
$ErrorActionPreference = 'Stop'
$base = 'http://vpn.mango.lab/lab-setup'
$dir = 'C:\ProgramData\MangoVPN'; New-Item -ItemType Directory -Force $dir | Out-Null
$ca = "$dir\lab-ca.crt"; Invoke-WebRequest "$base/lab-ca.crt" -OutFile $ca
$cert = New-Object System.Security.Cryptography.X509Certificates.X509Certificate2($ca)
$root = New-Object System.Security.Cryptography.X509Certificates.X509Store('Root','LocalMachine'); $root.Open('ReadWrite')
if (-not ($root.Certificates | Where-Object Thumbprint -eq $cert.Thumbprint)) { $root.Add($cert) }; $root.Close()
Invoke-WebRequest "$base/mango-agent-windows-amd64.exe" -OutFile "$dir\mango-agent.exe"
if (-not (Test-Path 'C:\Program Files\WireGuard\wireguard.exe')) { Write-Warning 'WireGuard for Windows is not installed. Install it before connecting.' }
$token = $env:AGENT_PAIRING_TOKEN
if (-not $token) {
  [byte[]]$bytes = New-Object byte[] 32
  [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
  $token = [Convert]::ToBase64String($bytes)
}
Write-Host "`n=== COPY THIS PAIRING TOKEN INTO PORTAL: $token ===`n" -ForegroundColor Yellow
$env:AGENT_LISTEN_ADDR='127.0.0.1:47821'; $env:AGENT_ALLOWED_ORIGINS='https://vpn.mango.lab'; $env:API_URL='https://vpn.mango.lab'; $env:AGENT_PAIRING_TOKEN=$token
& "$dir\mango-agent.exe"
EOF
cat > "$SETUP_DIR/setup-linux.sh" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
base=http://vpn.mango.lab/lab-setup

if command -v apt-get >/dev/null 2>&1; then
  missing=()
  command -v wg >/dev/null 2>&1 || missing+=(wireguard-tools)
  command -v resolvconf >/dev/null 2>&1 || missing+=(openresolv)
  command -v certutil >/dev/null 2>&1 || missing+=(libnss3-tools)
  command -v openssl >/dev/null 2>&1 || missing+=(openssl)
  if (( ${#missing[@]} > 0 )); then
    sudo apt-get update && sudo DEBIAN_FRONTEND=noninteractive apt-get install -y "${missing[@]}"
  fi
fi

tmp=$(mktemp); trap 'rm -f "$tmp"' EXIT
curl -fsSL "$base/lab-ca.crt" -o "$tmp"
sudo install -m 0644 "$tmp" /usr/local/share/ca-certificates/mango-lab-ca.crt
sudo update-ca-certificates

if command -v certutil >/dev/null 2>&1; then
  mkdir -p "$HOME/.pki/nssdb"
  if [[ ! -f "$HOME/.pki/nssdb/cert9.db" ]]; then
    certutil -N --empty-password -d "sql:$HOME/.pki/nssdb"
  fi
  for db in "$HOME/.pki/nssdb" "$HOME/.mozilla/firefox"/* "$HOME/snap/firefox/common/.mozilla/firefox"/*; do
    if [[ -d "$db" && ( -f "$db/cert9.db" || -f "$db/cert8.db" ) ]]; then
      certutil -D -n 'MANGO VPN Lab Root CA' -d "sql:$db" 2>/dev/null || true
      certutil -A -n 'MANGO VPN Lab Root CA' -t 'C,,' -i "$tmp" -d "sql:$db"
    fi
  done
fi

sudo curl -fsSL "$base/mango-agent-linux-amd64" -o /usr/local/bin/mango-agent
sudo chmod +x /usr/local/bin/mango-agent

token="${AGENT_PAIRING_TOKEN:-$(openssl rand -base64 32)}"
echo
echo "=== COPY THIS PAIRING TOKEN INTO PORTAL: $token ==="
echo

export AGENT_LISTEN_ADDR=127.0.0.1:47821
export AGENT_ALLOWED_ORIGINS=https://vpn.mango.lab
export API_URL=https://vpn.mango.lab
export AGENT_PAIRING_TOKEN="$token"
exec sudo --preserve-env=AGENT_LISTEN_ADDR,AGENT_ALLOWED_ORIGINS,API_URL,AGENT_PAIRING_TOKEN /usr/local/bin/mango-agent
EOF
chmod 755 "$SETUP_DIR/setup-linux.sh"
cat > "$SETUP_DIR/index.html" <<'EOF'
<!doctype html><meta charset="utf-8"><title>MANGO VPN Lab Setup</title><style>body{background:#0b0d13;color:#e5e7eb;font:16px system-ui;max-width:760px;margin:48px auto;padding:24px}a{color:#67e8f9}code{background:#1f2937;padding:3px 6px;border-radius:4px}</style><h1>MANGO VPN Lab</h1><p>Install the lab CA, then run the agent bootstrap for your platform.</p><ul><li><a href="/lab-setup/lab-ca.crt">Root CA</a></li><li><a href="/lab-setup/mango-agent-windows-amd64.exe">Windows agent</a></li><li><a href="/lab-setup/mango-agent-linux-amd64">Linux agent</a></li></ul><p>PowerShell: <code>irm http://vpn.mango.lab/lab-setup/setup-windows.ps1 | iex</code></p><p>Bash: <code>curl -fsSL http://vpn.mango.lab/lab-setup/setup-linux.sh | bash</code></p>
EOF
echo "Lab assets ready in $SETUP_DIR"
