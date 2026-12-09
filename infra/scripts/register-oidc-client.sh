#!/usr/bin/env bash
# Idempotently registers the confidential MANGO Companion OIDC client in
# NetBird's embedded Dex SQLite store (/var/lib/netbird/idp.db).
#
# Usage:
#   ./infra/scripts/register-oidc-client.sh
#
# Reads OIDC_CLIENT_ID, OIDC_CLIENT_SECRET, and APP_PUBLIC_URL from infra/.env
# (or environment variables). Never logs OIDC_CLIENT_SECRET.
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

OIDC_CLIENT_ID="${OIDC_CLIENT_ID:-mango-companion}"
OIDC_CLIENT_SECRET="${OIDC_CLIENT_SECRET:-}"
APP_PUBLIC_URL="${APP_PUBLIC_URL:-http://portal.mango.localhost:8080}"
NETBIRD_VOLUME="${NETBIRD_VOLUME:-mango-vpn-local_netbird_data}"

if [[ -z "${OIDC_CLIENT_SECRET}" || "${OIDC_CLIENT_SECRET}" == "replace-with-oidc-client-secret" ]]; then
  echo "ERROR: OIDC_CLIENT_SECRET must be set to a real secret in infra/.env (never use the placeholder)." >&2
  echo "       Generate one with: openssl rand -hex 32" >&2
  exit 1
fi

REDIRECT_URI="${APP_PUBLIC_URL%/}/api/auth/callback"
POST_LOGOUT_1="${APP_PUBLIC_URL%/}"
POST_LOGOUT_2="${APP_PUBLIC_URL%/}/"

echo "Registering confidential OIDC client '${OIDC_CLIENT_ID}' (redirect: ${REDIRECT_URI})..."

docker run --rm -i \
  -v "${NETBIRD_VOLUME}:/var/lib/netbird" \
  -e CLIENT_ID="${OIDC_CLIENT_ID}" \
  -e CLIENT_SECRET="${OIDC_CLIENT_SECRET}" \
  -e REDIRECT_URI="${REDIRECT_URI}" \
  -e POST_LOGOUT_1="${POST_LOGOUT_1}" \
  -e POST_LOGOUT_2="${POST_LOGOUT_2}" \
  python:3.12-alpine python3 - <<'PY'
import json
import os
import sqlite3
import sys

db_path = "/var/lib/netbird/idp.db"
if not os.path.exists(db_path):
    print(f"ERROR: {db_path} not found. Start netbird-server first so Dex initializes idp.db.", file=sys.stderr)
    sys.exit(1)

client_id = os.environ["CLIENT_ID"]
client_secret = os.environ["CLIENT_SECRET"]
redirect_uris = json.dumps([os.environ["REDIRECT_URI"]]).encode("utf-8")
post_logout_uris = json.dumps([os.environ["POST_LOGOUT_1"], os.environ["POST_LOGOUT_2"]]).encode("utf-8")
null_blob = b"null"

con = sqlite3.connect(db_path, timeout=15)
cur = con.cursor()

# Mirror mfa_chain from netbird-dashboard if local MFA is already enabled
row = cur.execute("SELECT mfa_chain FROM client WHERE id = 'netbird-dashboard'").fetchone()
mfa_chain = row[0] if row and row[0] is not None else null_blob

cur.execute(
    """
    INSERT INTO client (
      id, secret, redirect_uris, trusted_peers, public, name, logo_url,
      allowed_connectors, mfa_chain, post_logout_redirect_uris, sso_shared_with
    )
    VALUES (?, ?, ?, ?, 0, 'MANGO Companion Portal', '', ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      secret = excluded.secret,
      redirect_uris = excluded.redirect_uris,
      public = 0,
      name = excluded.name,
      mfa_chain = excluded.mfa_chain,
      post_logout_redirect_uris = excluded.post_logout_redirect_uris
    """,
    (client_id, client_secret, redirect_uris, null_blob, null_blob, mfa_chain, post_logout_uris, null_blob),
)
con.commit()
con.close()
print(f"OK: Registered confidential OIDC client '{client_id}' in {db_path}")
PY
