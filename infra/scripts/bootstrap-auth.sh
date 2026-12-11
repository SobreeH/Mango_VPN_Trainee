#!/usr/bin/env bash
# Repeatable Phase 1 (HTTP) & Phase 2/3 (HTTPS) authentication bootstrap
# for MANGO VPN (NetBird embedded Dex).
#
# Covers:
#   1. Verifying initial Admin account setup (/api/instance)
#   2. Enabling RFC 6238 TOTP MFA (admin mfa enable / status)
#   3. Registering confidential OIDC client 'mango-companion' (+ PKCE)
#   4. Verifying NETBIRD_API_TOKEN (GET /api/peers -> HTTP 200)
#   5. Configuring 8-hour Peer Session Expiration (28800s) via NetBird REST API
#
# Usage:
#   ./infra/scripts/bootstrap-auth.sh
#   ./infra/scripts/bootstrap-auth.sh --reset-mfa user@company.local
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
INFRA_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
COMPOSE_FILE="${INFRA_DIR}/docker-compose.yml"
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

NGINX_HTTP_PORT="${NGINX_HTTP_PORT:-8080}"
NGINX_HTTPS_PORT="${NGINX_HTTPS_PORT:-443}"
ADMIN_PUBLIC_URL="${ADMIN_PUBLIC_URL:-http://admin.mango.localhost:${NGINX_HTTP_PORT}}"
ADMIN_PUBLIC_URL="${ADMIN_PUBLIC_URL%/}"
APP_PUBLIC_URL="${APP_PUBLIC_URL:-http://portal.mango.localhost:${NGINX_HTTP_PORT}}"
OIDC_CLIENT_ID="${OIDC_CLIENT_ID:-mango-companion}"
PEER_SESSION_TTL_SECONDS="${PEER_SESSION_TTL_SECONDS:-28800}" # 8 hours
CA_CERT_FILE="${MANGO_CA_CERT:-${INFRA_DIR}/.certs/ca.crt}"

# Parse scheme, host, and port from ADMIN_PUBLIC_URL for local loopback curl checks
ADMIN_SCHEME="${ADMIN_PUBLIC_URL%%://*}"
ADMIN_AUTHORITY="${ADMIN_PUBLIC_URL#*://}"
ADMIN_AUTHORITY="${ADMIN_AUTHORITY%%/*}"
if [[ "${ADMIN_AUTHORITY}" == *:* ]]; then
  ADMIN_HOSTNAME="${ADMIN_AUTHORITY%%:*}"
  ADMIN_PORT="${ADMIN_AUTHORITY##*:}"
else
  ADMIN_HOSTNAME="${ADMIN_AUTHORITY}"
  if [[ "${ADMIN_SCHEME}" == "https" ]]; then
    ADMIN_PORT="${NGINX_HTTPS_PORT}"
  else
    ADMIN_PORT="${NGINX_HTTP_PORT}"
  fi
fi

PROXY_CONNECT_HOST="${MANGO_PROXY_CONNECT_HOST:-127.0.0.1}"
CURL_COMMON_ARGS=(-s)
if [[ "${ADMIN_SCHEME}" == "https" ]]; then
  PROXY_CONNECT_IP="$(python3 -c 'import socket, sys; print(socket.gethostbyname(sys.argv[1]))' "${PROXY_CONNECT_HOST}")"
  CURL_COMMON_ARGS+=(--resolve "${ADMIN_HOSTNAME}:${ADMIN_PORT}:${PROXY_CONNECT_IP}")
  if [[ -f "${CA_CERT_FILE}" ]]; then
    CURL_COMMON_ARGS+=(--cacert "${CA_CERT_FILE}")
  fi
  if [[ "${ADMIN_PORT}" == "443" ]]; then
    TARGET_ORIGIN="https://${ADMIN_HOSTNAME}"
  else
    TARGET_ORIGIN="https://${ADMIN_HOSTNAME}:${ADMIN_PORT}"
  fi
else
  CURL_COMMON_ARGS+=(-H "Host: ${ADMIN_AUTHORITY}")
  TARGET_ORIGIN="http://${PROXY_CONNECT_HOST}:${ADMIN_PORT}"
fi

# Optional Admin MFA reset helper
if [[ "${1:-}" == "--reset-mfa" ]]; then
  TARGET_EMAIL="${2:-}"
  if [[ -z "${TARGET_EMAIL}" ]]; then
    echo "Usage: $0 --reset-mfa <user-email>" >&2
    exit 1
  fi
  echo "Resetting TOTP MFA enrollment for ${TARGET_EMAIL}..."
  docker compose -f "${COMPOSE_FILE}" exec -T netbird-server \
    /go/bin/netbird-server admin user reset-mfa --config /etc/netbird/config.yaml --email "${TARGET_EMAIL}"
  exit 0
fi

echo "==> 1. Checking NetBird OIDC discovery (${ADMIN_PUBLIC_URL}) and instance setup status..."
OIDC_HTTP="$(curl "${CURL_COMMON_ARGS[@]}" -o /dev/null -w "%{http_code}" "${TARGET_ORIGIN}/oauth2/.well-known/openid-configuration")"
if [[ "${OIDC_HTTP}" != "200" ]]; then
  echo "ERROR: OIDC discovery returned HTTP ${OIDC_HTTP} at ${ADMIN_PUBLIC_URL}. Is the infra stack running?" >&2
  exit 1
fi

INSTANCE_JSON="$(curl "${CURL_COMMON_ARGS[@]}" -S "${TARGET_ORIGIN}/api/instance")"
if grep -q '"setup_required":true' <<< "${INSTANCE_JSON}"; then
  echo "ACTION REQUIRED: NetBird initial Admin account has not been created yet."
  echo "  1. Open ${ADMIN_PUBLIC_URL}/ in your browser and create the initial Admin user."
  echo "  2. Re-run: ./infra/scripts/bootstrap-auth.sh"
  exit 2
fi
echo "OK: NetBird instance is initialized."

echo "==> 2. Enabling RFC 6238 TOTP MFA on embedded Dex IdP..."
if ! MFA_OUT="$(docker compose -f "${COMPOSE_FILE}" exec -T netbird-server \
  /go/bin/netbird-server admin mfa enable --config /etc/netbird/config.yaml 2>&1)"; then
  if grep -q "expected exactly one account, got 0" <<< "${MFA_OUT}"; then
    echo "ACTION REQUIRED: Admin user exists, but the NetBird account is not initialized yet."
    echo "  1. Sign in once at ${ADMIN_PUBLIC_URL}/ to initialize the NetBird account."
    echo "  2. Re-run: ./infra/scripts/bootstrap-auth.sh"
    exit 2
  fi
  echo "${MFA_OUT}" >&2
  exit 1
fi
echo "${MFA_OUT}"
docker compose -f "${COMPOSE_FILE}" exec -T netbird-server \
  /go/bin/netbird-server admin mfa status --config /etc/netbird/config.yaml

echo "==> 3. Registering confidential OIDC client '${OIDC_CLIENT_ID}' (Authorization Code + PKCE)..."
"${SCRIPT_DIR}/register-oidc-client.sh"

REDIRECT_URI="${APP_PUBLIC_URL%/}/api/auth/callback"
ENCODED_REDIRECT="$(python3 -c 'import urllib.parse, sys; print(urllib.parse.quote(sys.argv[1], safe=""))' "${REDIRECT_URI}")"
AUTH_HTTP="$(curl "${CURL_COMMON_ARGS[@]}" -o /dev/null -w "%{http_code}" \
  "${TARGET_ORIGIN}/oauth2/auth?client_id=${OIDC_CLIENT_ID}&redirect_uri=${ENCODED_REDIRECT}&response_type=code&scope=openid+profile+email&state=verify&code_challenge=E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM&code_challenge_method=S256")"
if [[ "${AUTH_HTTP}" != "302" && "${AUTH_HTTP}" != "303" ]]; then
  echo "ERROR: OIDC authorize check for '${OIDC_CLIENT_ID}' returned HTTP ${AUTH_HTTP} (expected 302/303)." >&2
  exit 1
fi
echo "OK: OIDC authorize endpoint accepted '${OIDC_CLIENT_ID}' (HTTP ${AUTH_HTTP})."

echo "==> 4. Verifying service PAT (NETBIRD_API_TOKEN) and configuring 8-hour Peer Session Expiration..."
if [[ -z "${NETBIRD_API_TOKEN:-}" || "${NETBIRD_API_TOKEN}" == "replace-with-netbird-service-pat" ]]; then
  echo "SKIPPED: NETBIRD_API_TOKEN is not set in infra/.env yet."
  echo "  Create a Service User PAT in Admin Dashboard (Team -> Users -> Service Users),"
  echo "  set NETBIRD_API_TOKEN in infra/.env, and re-run this script."
  exit 0
fi

PEERS_HTTP="$(curl "${CURL_COMMON_ARGS[@]}" -o /dev/null -w "%{http_code}" \
  -H "Authorization: Token ${NETBIRD_API_TOKEN}" \
  "${TARGET_ORIGIN}/api/peers")"
if [[ "${PEERS_HTTP}" != "200" ]]; then
  echo "ERROR: GET /api/peers returned HTTP ${PEERS_HTTP} (expected 200). Check NETBIRD_API_TOKEN." >&2
  exit 1
fi
echo "OK: GET /api/peers returned HTTP 200."

ACCOUNTS_JSON="$(curl "${CURL_COMMON_ARGS[@]}" -S -H "Authorization: Token ${NETBIRD_API_TOKEN}" "${TARGET_ORIGIN}/api/accounts")"
ACCOUNT_ID="$(echo "${ACCOUNTS_JSON}" | python3 -c 'import json, sys; data = json.load(sys.stdin); print(data[0]["id"])')"
UPDATED_PAYLOAD="$(echo "${ACCOUNTS_JSON}" | python3 -c '
import json, sys
ttl = int(sys.argv[1])
acct = json.load(sys.stdin)[0]
settings = acct.get("settings", {})
settings["peer_login_expiration_enabled"] = True
settings["peer_login_expiration"] = ttl
print(json.dumps({"settings": settings}))
' "${PEER_SESSION_TTL_SECONDS}")"

PUT_HTTP="$(curl "${CURL_COMMON_ARGS[@]}" -o /dev/null -w "%{http_code}" -X PUT \
  -H "Authorization: Token ${NETBIRD_API_TOKEN}" \
  -H "Content-Type: application/json" \
  -d "${UPDATED_PAYLOAD}" \
  "${TARGET_ORIGIN}/api/accounts/${ACCOUNT_ID}")"
if [[ "${PUT_HTTP}" != "200" ]]; then
  echo "ERROR: PUT /api/accounts/${ACCOUNT_ID} returned HTTP ${PUT_HTTP} (expected 200)." >&2
  exit 1
fi
echo "OK: Peer Session Expiration enabled (${PEER_SESSION_TTL_SECONDS}s = 8h) for account ${ACCOUNT_ID}."
