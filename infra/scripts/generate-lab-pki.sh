#!/usr/bin/env bash
# Idempotently generates an internal Root CA and SAN server TLS certificate
# in untracked infra/.certs/ for Phase 2 GNS3 Lab HTTPS testing.
#
# Usage:
#   ./infra/scripts/generate-lab-pki.sh [--force]
#
# Optional environment variables (from infra/.env or shell):
#   MANGO_ADMIN_HOST   (default: admin.mango.local)
#   MANGO_PORTAL_HOST  (default: portal.mango.local)
#   MANGO_SERVER_IP    (default: 192.168.50.10)
#   MANGO_CERTS_DIR    (default: infra/.certs)
#
# Security: Never commit generated .key or .crt files. Private keys are chmod 600.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
INFRA_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
ENV_FILE="${INFRA_DIR}/.env"

load_env_defaults() {
  local env_file="$1"
  [[ -f "${env_file}" ]] || return 0
  local -A caller_set=()
  local k
  while IFS= read -r k; do
    [[ -n "${k}" ]] && caller_set["${k}"]=1
  done < <(compgen -e)
  while IFS= read -r line || [[ -n "${line}" ]]; do
    line="${line#"${line%%[![:space:]]*}"}"
    [[ -z "${line}" || "${line}" == \#* || "${line}" != *=* ]] && continue
    local key="${line%%=*}"
    local val="${line#*=}"
    key="${key%"${key##*[![:space:]]}"}"
    if [[ "${key}" =~ ^[A-Za-z_][A-Za-z0-9_]*$ && -z "${caller_set[${key}]+x}" ]]; then
      val="${val#\"}" && val="${val%\"}"
      val="${val#\'}" && val="${val%\'}"
      export "${key}=${val}"
    fi
  done < "${env_file}"
}

load_env_defaults "${ENV_FILE}"

FORCE_REGEN=0
if [[ "${1:-}" == "--force" ]]; then
  FORCE_REGEN=1
elif [[ -n "${1:-}" ]]; then
  echo "Usage: $0 [--force]" >&2
  exit 1
fi

ADMIN_HOST_NAME="${MANGO_ADMIN_HOST:-admin.mango.local}"
PORTAL_HOST_NAME="${MANGO_PORTAL_HOST:-portal.mango.local}"
SERVER_IP="${MANGO_SERVER_IP:-192.168.50.10}"
CERTS_DIR="${MANGO_CERTS_DIR:-${INFRA_DIR}/.certs}"
DOWNLOADS_DIR="${MANGO_DOWNLOADS_DIR:-${INFRA_DIR}/downloads}"

mkdir -p "${CERTS_DIR}" "${DOWNLOADS_DIR}"
chmod 700 "${CERTS_DIR}"

CA_KEY="${CERTS_DIR}/ca.key"
CA_CRT="${CERTS_DIR}/ca.crt"
TLS_KEY="${CERTS_DIR}/tls.key"
TLS_CSR="${CERTS_DIR}/tls.csr"
TLS_CRT="${CERTS_DIR}/tls.crt"

write_custom_netbird_tls_cfg() {
  [[ "${ADMIN_HOST_NAME}" != "admin.mango.local" ]] || return 0
  local custom_nb_cfg="${CERTS_DIR}/netbird-tls.yaml"
  cat > "${custom_nb_cfg}" <<EOF
server:
  listenAddress: ":80"
  exposedAddress: "https://${ADMIN_HOST_NAME}:443"
  stunPorts:
    - 3478
  metricsPort: 9090
  healthcheckAddress: ":9000"
  logLevel: "info"
  logFile: "console"
  dataDir: "/var/lib/netbird"
  store:
    engine: "sqlite"
  auth:
    issuer: "https://${ADMIN_HOST_NAME}/oauth2"
    signKeyRefreshEnabled: true
    dashboardRedirectURIs:
      - "https://${ADMIN_HOST_NAME}/nb-auth"
      - "https://${ADMIN_HOST_NAME}/nb-silent-auth"
    cliRedirectURIs:
      - "http://localhost:53000/"
EOF
  chmod 644 "${custom_nb_cfg}"
  echo "Rendered custom NetBird TLS config: ${custom_nb_cfg} (set NETBIRD_TLS_CONFIG=./.certs/netbird-tls.yaml)"
}

if [[ "${FORCE_REGEN}" -eq 0 && -f "${CA_CRT}" && -f "${TLS_CRT}" && -f "${TLS_KEY}" ]]; then
  if openssl verify -CAfile "${CA_CRT}" -verify_hostname "${ADMIN_HOST_NAME}" "${TLS_CRT}" >/dev/null 2>&1 \
    && openssl verify -CAfile "${CA_CRT}" -verify_hostname "${PORTAL_HOST_NAME}" "${TLS_CRT}" >/dev/null 2>&1 \
    && openssl verify -CAfile "${CA_CRT}" -verify_ip "${SERVER_IP}" "${TLS_CRT}" >/dev/null 2>&1; then
    echo "OK (exists): Valid internal PKI already present in ${CERTS_DIR}"
    cp -f "${CA_CRT}" "${DOWNLOADS_DIR}/mango-root-ca.crt"
    chmod 644 "${CA_CRT}" "${TLS_CRT}" "${DOWNLOADS_DIR}/mango-root-ca.crt"
    chmod 600 "${TLS_KEY}"
    [[ -f "${CA_KEY}" ]] && chmod 600 "${CA_KEY}"
    write_custom_netbird_tls_cfg
    exit 0
  fi
  echo "Existing certificate failed CA/SAN verification; regenerating..."
fi

TMP_OPENSSL_CFG="$(mktemp)"
trap 'rm -f "${TMP_OPENSSL_CFG}" "${TLS_CSR}" "${CERTS_DIR}/ca.srl"' EXIT

cat > "${TMP_OPENSSL_CFG}" <<EOF
[req]
default_bits       = 2048
prompt             = no
default_md         = sha256
distinguished_name = dn

[dn]
C  = TH
O  = Mango Consultant Lab
CN = ${ADMIN_HOST_NAME}

[ca_ext]
subjectKeyIdentifier   = hash
authorityKeyIdentifier = keyid:always,issuer
basicConstraints       = critical, CA:true
keyUsage               = critical, digitalSignature, cRLSign, keyCertSign

[server_ext]
subjectKeyIdentifier   = hash
authorityKeyIdentifier = keyid,issuer
basicConstraints       = critical, CA:false
keyUsage               = critical, digitalSignature, keyEncipherment
extendedKeyUsage       = serverAuth
subjectAltName         = @alt_names

[alt_names]
DNS.1 = ${ADMIN_HOST_NAME}
DNS.2 = ${PORTAL_HOST_NAME}
DNS.3 = localhost
IP.1  = ${SERVER_IP}
IP.2  = 127.0.0.1
EOF

if [[ "${FORCE_REGEN}" -eq 1 || ! -f "${CA_KEY}" || ! -f "${CA_CRT}" ]]; then
  echo "==> Generating MANGO VPN Internal Lab Root CA..."
  (umask 077 && openssl genrsa -out "${CA_KEY}" 4096 >/dev/null 2>&1)
  chmod 600 "${CA_KEY}"
  openssl req -x509 -new -nodes \
    -key "${CA_KEY}" \
    -sha256 -days 3650 \
    -subj "/C=TH/O=Mango Consultant Lab/CN=MANGO VPN Lab Root CA" \
    -config "${TMP_OPENSSL_CFG}" \
    -extensions ca_ext \
    -out "${CA_CRT}"
  chmod 644 "${CA_CRT}"
fi

echo "==> Generating SAN server certificate for ${ADMIN_HOST_NAME}, ${PORTAL_HOST_NAME}, ${SERVER_IP}..."
(umask 077 && openssl genrsa -out "${TLS_KEY}" 2048 >/dev/null 2>&1)
chmod 600 "${TLS_KEY}"

openssl req -new \
  -key "${TLS_KEY}" \
  -config "${TMP_OPENSSL_CFG}" \
  -out "${TLS_CSR}"

# 825-day max validity satisfies Windows CryptoAPI & modern Chromium/Edge leaf limits
openssl x509 -req \
  -in "${TLS_CSR}" \
  -CA "${CA_CRT}" \
  -CAkey "${CA_KEY}" \
  -CAcreateserial \
  -out "${TLS_CRT}" \
  -days 825 \
  -sha256 \
  -extfile "${TMP_OPENSSL_CFG}" \
  -extensions server_ext >/dev/null 2>&1
chmod 644 "${TLS_CRT}"

# Stage public Root CA (never private keys) in downloads/ for easy Windows VM import
cp -f "${CA_CRT}" "${DOWNLOADS_DIR}/mango-root-ca.crt"
chmod 644 "${DOWNLOADS_DIR}/mango-root-ca.crt"

write_custom_netbird_tls_cfg

openssl verify -CAfile "${CA_CRT}" "${TLS_CRT}" >/dev/null
echo "OK: Generated internal PKI in ${CERTS_DIR} (public Root CA copied to ${DOWNLOADS_DIR}/mango-root-ca.crt)."
