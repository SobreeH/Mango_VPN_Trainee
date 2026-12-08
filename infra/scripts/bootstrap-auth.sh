#!/usr/bin/env bash
# Repeatable Phase 1 authentication bootstrap for MANGO VPN (NetBird embedded Dex).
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

if [[ -f "${ENV_FILE}" ]]; then
  set -a
  # shellcheck disable=SC1090
  source "${ENV_FILE}"
  set +a
fi

NGINX_HTTP_PORT="${NGINX_HTTP_PORT:-8080}"
ADMIN_HOST="admin.mango.localhost:${NGINX_HTTP_PORT}"
BASE_URL="http://127.0.0.1:${NGINX_HTTP_PORT}"
OIDC_CLIENT_ID="${OIDC_CLIENT_ID:-mango-companion}"
APP_PUBLIC_URL="${APP_PUBLIC_URL:-http://portal.mango.localhost:${NGINX_HTTP_PORT}}"
PEER_SESSION_TTL_SECONDS="${PEER_SESSION_TTL_SECONDS:-28800}" # 8 hours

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

echo "==> 1. Checking NetBird OIDC discovery and instance setup status..."
OIDC_HTTP="$(curl -s -o /dev/null -w "%{http_code}" -H "Host: ${ADMIN_HOST}" "${BASE_URL}/oauth2/.well-known/openid-configuration")"
if [[ "${OIDC_HTTP}" != "200" ]]; then
  echo "ERROR: OIDC discovery returned HTTP ${OIDC_HTTP}. Is the infra stack running?" >&2
  exit 1
fi

INSTANCE_JSON="$(curl -sS -H "Host: ${ADMIN_HOST}" "${BASE_URL}/api/instance")"
if echo "${INSTANCE_JSON}" | grep -q '"setup_required":true'; then
  echo "ACTION REQUIRED: NetBird initial Admin account has not been created yet."
  echo "  1. Open http://${ADMIN_HOST}/ in your browser and create the initial Admin user."
  echo "  2. Re-run: ./infra/scripts/bootstrap-auth.sh"
  exit 2
fi
echo "OK: NetBird instance is initialized."

echo "==> 2. Enabling RFC 6238 TOTP MFA on embedded Dex IdP..."
if ! MFA_OUT="$(docker compose -f "${COMPOSE_FILE}" exec -T netbird-server \
  /go/bin/netbird-server admin mfa enable --config /etc/netbird/config.yaml 2>&1)"; then
  if echo "${MFA_OUT}" | grep -q "expected exactly one account, got 0"; then
    echo "ACTION REQUIRED: Admin user exists, but the NetBird account is not initialized yet."
    echo "  1. Sign in once at http://${ADMIN_HOST}/ to initialize the NetBird account."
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
AUTH_HTTP="$(curl -s -o /dev/null -w "%{http_code}" -H "Host: ${ADMIN_HOST}" \
  "${BASE_URL}/oauth2/auth?client_id=${OIDC_CLIENT_ID}&redirect_uri=${ENCODED_REDIRECT}&response_type=code&scope=openid+profile+email&state=verify&code_challenge=E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM&code_challenge_method=S256")"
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

PEERS_HTTP="$(curl -s -o /dev/null -w "%{http_code}" \
  -H "Host: ${ADMIN_HOST}" \
  -H "Authorization: Token ${NETBIRD_API_TOKEN}" \
  "${BASE_URL}/api/peers")"
if [[ "${PEERS_HTTP}" != "200" ]]; then
  echo "ERROR: GET /api/peers returned HTTP ${PEERS_HTTP} (expected 200). Check NETBIRD_API_TOKEN." >&2
  exit 1
fi
echo "OK: GET /api/peers returned HTTP 200."

ACCOUNTS_JSON="$(curl -sS -H "Host: ${ADMIN_HOST}" -H "Authorization: Token ${NETBIRD_API_TOKEN}" "${BASE_URL}/api/accounts")"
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

PUT_HTTP="$(curl -s -o /dev/null -w "%{http_code}" -X PUT \
  -H "Host: ${ADMIN_HOST}" \
  -H "Authorization: Token ${NETBIRD_API_TOKEN}" \
  -H "Content-Type: application/json" \
  -d "${UPDATED_PAYLOAD}" \
  "${BASE_URL}/api/accounts/${ACCOUNT_ID}")"
if [[ "${PUT_HTTP}" != "200" ]]; then
  echo "ERROR: PUT /api/accounts/${ACCOUNT_ID} returned HTTP ${PUT_HTTP} (expected 200)." >&2
  exit 1
fi
echo "OK: Peer Session Expiration enabled (${PEER_SESSION_TTL_SECONDS}s = 8h) for account ${ACCOUNT_ID}."
