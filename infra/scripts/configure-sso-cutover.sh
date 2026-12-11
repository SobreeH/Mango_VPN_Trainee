#!/usr/bin/env bash
# Idempotent embedded Dex <-> external OIDC profile switch for MANGO VPN.
# Secrets are intentionally never printed. The rendered config is ignored and
# mode changes are recorded in the selected env file for Docker Compose.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
INFRA_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
ENV_FILE="${INFRA_DIR}/.env"
MODE="dex"
DRY_RUN=0
VERIFY=0
REGISTER_IDP=0
ALLOW_UNVERIFIED_IDP=0
RUNTIME_CONFIG="${INFRA_DIR}/netbird/config.generated.yaml"
COMPOSE_FILES=()

usage() {
  cat <<'EOF'
Usage: configure-sso-cutover.sh [options]

Switch the NetBird authentication profile and reload Compose.
  --mode dex|external    dex = embedded Dex + TOTP MFA (default, rollback).
                         external = external OIDC, such as Microsoft Entra ID.
                         The legacy alias external-oidc is accepted.
  --dry-run              Render and validate without changing files or restarting
  --env-file PATH        Environment file (default: infra/.env)
  --verify               Check OIDC discovery reachability without printing secrets
  --register-idp         POST the external IdP connector to NetBird via
                         /api/identity-providers before disabling local auth
  --allow-unverified-idp Proceed in external mode even when no NetBird IdP
                         connector can be verified (use with caution)
  --help                 Show this help

Lockout guard: in external mode, when NETBIRD_API_TOKEN is set the helper
verifies at least one IdP connector exists via GET /api/identity-providers and
fails unless --register-idp or --allow-unverified-idp is passed.
EOF
}

die() { echo "ERROR: $*" >&2; exit 1; }
info() { echo "[SSO] $*"; }

while [[ $# -gt 0 ]]; do
  case "$1" in
    --mode)
      [[ $# -ge 2 ]] || die "--mode requires dex or external"
      MODE="$2"
      shift 2
      ;;
    --dry-run) DRY_RUN=1; shift ;;
    --env-file)
      [[ $# -ge 2 ]] || die "--env-file requires a path"
      ENV_FILE="$2"
      shift 2
      ;;
    --verify) VERIFY=1; shift ;;
    --register-idp) REGISTER_IDP=1; shift ;;
    --allow-unverified-idp) ALLOW_UNVERIFIED_IDP=1; shift ;;
    --help|-h) usage; exit 0 ;;
    *) die "unknown option: $1 (use --help)" ;;
  esac
done

case "${MODE}" in
  dex) ;;
  external|external-oidc) MODE="external" ;;
  *) die "invalid mode '${MODE}'; expected dex or external" ;;
esac

# Read dotenv values without executing the file. Caller-provided variables win.
load_env() {
  local file="$1" line key val
  [[ -f "${file}" ]] || return 0
  local -A caller_set=()
  while IFS= read -r key; do
    [[ -n "${key}" ]] && caller_set["${key}"]=1
  done < <(compgen -e)
  while IFS= read -r line || [[ -n "${line}" ]]; do
    line="${line#"${line%%[![:space:]]*}"}"
    [[ -z "${line}" || "${line}" == \#* || "${line}" != *=* ]] && continue
    key="${line%%=*}"
    val="${line#*=}"
    key="${key%"${key##*[![:space:]]}"}"
    if [[ "${key}" =~ ^[A-Za-z_][A-Za-z0-9_]*$ && -z "${caller_set[${key}]+x}" ]]; then
      val="${val#\"}"; val="${val%\"}"
      val="${val#\'}"; val="${val%\'}"
      export "${key}=${val}"
    fi
  done < "${file}"
}

load_env "${ENV_FILE}"

ADMIN_PUBLIC_URL="${ADMIN_PUBLIC_URL:-http://admin.mango.localhost:8080}"
APP_PUBLIC_URL="${APP_PUBLIC_URL:-http://portal.mango.localhost:8080}"
OIDC_ISSUER_URL="${OIDC_ISSUER_URL:-}"
OIDC_CLIENT_ID="${OIDC_CLIENT_ID:-}"
OIDC_CLIENT_SECRET="${OIDC_CLIENT_SECRET:-}"
AUTH_PROVIDER_LABEL="${AUTH_PROVIDER_LABEL:-}"
NETBIRD_API_TOKEN="${NETBIRD_API_TOKEN:-}"
TEMPLATE="${INFRA_DIR}/netbird/config.yaml.template"

if [[ "${MODE}" == "external" ]]; then
  [[ -n "${OIDC_ISSUER_URL}" ]] || die "OIDC_ISSUER_URL is required for external mode"
  [[ -n "${OIDC_CLIENT_ID}" ]] || die "OIDC_CLIENT_ID is required for external mode"
  [[ -n "${OIDC_CLIENT_SECRET}" ]] || die "OIDC_CLIENT_SECRET is required for external mode"
  [[ -n "${AUTH_PROVIDER_LABEL}" ]] || die "AUTH_PROVIDER_LABEL is required for external mode"
  TEMPLATE="${INFRA_DIR}/netbird/config.sso.yaml.template"
fi
[[ -f "${TEMPLATE}" ]] || die "config template not found: ${TEMPLATE}"

# ---------------------------------------------------------------------------
# Compose file auto-detection: preserve the active stack and never swap the
# production NetBird data volume for the empty local one.
# ---------------------------------------------------------------------------
prod_overlay_active() {
  [[ "${COMPOSE_FILE:-}" == *docker-compose.prod.yml* ]] && return 0
  [[ -n "${NETBIRD_VOLUME_NAME:-}" ]] && return 0
  [[ -n "${MANGO_PUBLIC_DOMAIN:-}" ]] && return 0
  [[ -n "${MANGO_DATA_ROOT:-}" ]] && return 0
  [[ "${MANGO_DATABASE_EXTERNAL:-0}" == 1 ]] && return 0
  if command -v docker >/dev/null 2>&1 && docker volume inspect mango-vpn-netbird_data >/dev/null 2>&1; then
    return 0
  fi
  return 1
}

resolve_compose_path() {
  local f="$1"
  [[ "${f}" == /* ]] && { printf '%s' "${f}"; return 0; }
  if [[ -f "${f}" ]]; then printf '%s' "${PWD}/${f}"; return 0; fi
  printf '%s' "${INFRA_DIR}/${f}"
}

if [[ -n "${COMPOSE_FILE:-}" ]]; then
  IFS=':' read -r -a _cf <<< "${COMPOSE_FILE}"
  for _f in "${_cf[@]}"; do
    [[ -n "${_f}" ]] && COMPOSE_FILES+=(-f "$(resolve_compose_path "${_f}")")
  done
  # Explicit -f flags below define the file set; drop the variable so Compose
  # cannot apply COMPOSE_FILE a second time.
  unset COMPOSE_FILE
else
  COMPOSE_FILES=(-f "${INFRA_DIR}/docker-compose.yml")
  if prod_overlay_active; then
    COMPOSE_FILES+=(-f "${INFRA_DIR}/docker-compose.prod.yml")
  fi
fi

compose_includes_prod() {
  local f
  for f in "${COMPOSE_FILES[@]}"; do
    [[ "${f}" == *docker-compose.prod.yml* ]] && return 0
  done
  return 1
}

info "Using Compose files: ${COMPOSE_FILES[*]}"

# ---------------------------------------------------------------------------
# OIDC discovery reachability check (never prints secrets)
# ---------------------------------------------------------------------------
verify_discovery() {
  local issuer="$1" code
  issuer="${issuer%/}"
  info "Checking OIDC discovery reachability at ${issuer}/.well-known/openid-configuration"
  code="$(curl --fail --silent --show-error --output /dev/null --write-out '%{http_code}' \
    --connect-timeout 10 --max-time 20 "${issuer}/.well-known/openid-configuration")" \
    || die "OIDC discovery request failed"
  [[ "${code}" == "200" ]] || die "OIDC discovery returned HTTP ${code}"
  info "OIDC discovery returned HTTP 200"
}

if [[ "${VERIFY}" -eq 1 ]]; then
  if [[ "${MODE}" == "external" ]]; then
    verify_discovery "${OIDC_ISSUER_URL}"
  else
    verify_discovery "${OIDC_ISSUER_URL:-${ADMIN_PUBLIC_URL%/}/oauth2}"
  fi
fi

# ---------------------------------------------------------------------------
# NetBird Management API origin resolution (mirrors bootstrap-auth.sh so the
# same helper works on the Docker host and inside the infra-tools container).
# ---------------------------------------------------------------------------
ADMIN_SCHEME="${ADMIN_PUBLIC_URL%%://*}"
ADMIN_AUTHORITY="${ADMIN_PUBLIC_URL#*://}"
ADMIN_AUTHORITY="${ADMIN_AUTHORITY%%/*}"
if [[ "${ADMIN_AUTHORITY}" == *:* ]]; then
  ADMIN_HOSTNAME="${ADMIN_AUTHORITY%%:*}"
  ADMIN_PORT="${ADMIN_AUTHORITY##*:}"
else
  ADMIN_HOSTNAME="${ADMIN_AUTHORITY}"
  if [[ "${ADMIN_SCHEME}" == "https" ]]; then
    ADMIN_PORT="${NGINX_HTTPS_PORT:-443}"
  else
    ADMIN_PORT="${NGINX_HTTP_PORT:-8080}"
  fi
fi
PROXY_CONNECT_HOST="${MANGO_PROXY_CONNECT_HOST:-127.0.0.1}"
CURL_COMMON_ARGS=(-s -S)
if [[ "${ADMIN_SCHEME}" == "https" ]]; then
  if command -v python3 >/dev/null 2>&1; then
    PROXY_CONNECT_IP="$(python3 -c 'import socket, sys; print(socket.gethostbyname(sys.argv[1]))' "${PROXY_CONNECT_HOST}" 2>/dev/null || true)"
  fi
  [[ -n "${PROXY_CONNECT_IP:-}" ]] && CURL_COMMON_ARGS+=(--resolve "${ADMIN_HOSTNAME}:${ADMIN_PORT}:${PROXY_CONNECT_IP}")
  CA_CERT_FILE="${MANGO_CA_CERT:-${INFRA_DIR}/.certs/ca.crt}"
  [[ -f "${CA_CERT_FILE}" ]] && CURL_COMMON_ARGS+=(--cacert "${CA_CERT_FILE}")
  if [[ "${ADMIN_PORT}" == "443" ]]; then
    TARGET_ORIGIN="https://${ADMIN_HOSTNAME}"
  else
    TARGET_ORIGIN="https://${ADMIN_HOSTNAME}:${ADMIN_PORT}"
  fi
else
  CURL_COMMON_ARGS+=(-H "Host: ${ADMIN_AUTHORITY}")
  TARGET_ORIGIN="http://${PROXY_CONNECT_HOST}:${ADMIN_PORT}"
fi

# ---------------------------------------------------------------------------
# External IdP lockout guard (NetBird v0.84.1 /api/identity-providers)
# ---------------------------------------------------------------------------
idp_count() {
  local body count
  if ! body="$(curl "${CURL_COMMON_ARGS[@]}" -H "Authorization: Token ${NETBIRD_API_TOKEN}" \
      "${TARGET_ORIGIN}/api/identity-providers" 2>/dev/null)"; then
    printf '%s' "-1"
    return 0
  fi
  if command -v python3 >/dev/null 2>&1; then
    count="$(printf '%s' "${body}" | python3 -c 'import json, sys
try:
    print(len(json.load(sys.stdin)))
except Exception:
    print(-1)' 2>/dev/null)" || count="-1"
  else
    count="$(printf '%s' "${body}" | grep -o '"id"' | wc -l | tr -d ' ')"
  fi
  printf '%s' "${count}"
}

register_external_idp() {
  command -v python3 >/dev/null 2>&1 \
    || die "--register-idp requires python3 to build the JSON request body safely"
  local payload http_code tmp_body
  payload="$(OIDC_ISSUER_URL="${OIDC_ISSUER_URL}" OIDC_CLIENT_ID="${OIDC_CLIENT_ID}" \
    OIDC_CLIENT_SECRET="${OIDC_CLIENT_SECRET}" AUTH_PROVIDER_LABEL="${AUTH_PROVIDER_LABEL}" \
    python3 - <<'PY'
import json
import os
print(json.dumps({
    "type": "oidc",
    "name": os.environ["AUTH_PROVIDER_LABEL"],
    "issuer": os.environ["OIDC_ISSUER_URL"],
    "client_id": os.environ["OIDC_CLIENT_ID"],
    "client_secret": os.environ["OIDC_CLIENT_SECRET"],
}))
PY
)" || die "failed to build identity provider request body"
  info "Registering external OIDC identity provider '${AUTH_PROVIDER_LABEL}' via POST /api/identity-providers"
  tmp_body="$(mktemp)"
  http_code="$(printf '%s' "${payload}" | curl "${CURL_COMMON_ARGS[@]}" -o "${tmp_body}" -w '%{http_code}' \
    -X POST -H "Authorization: Token ${NETBIRD_API_TOKEN}" -H "Content-Type: application/json" \
    --data-binary @- "${TARGET_ORIGIN}/api/identity-providers")" \
    || { rm -f "${tmp_body}"; die "POST /api/identity-providers failed"; }
  rm -f "${tmp_body}"
  if [[ "${http_code}" != "200" && "${http_code}" != "201" ]]; then
    die "POST /api/identity-providers returned HTTP ${http_code} (expected 200/201); secrets were not printed"
  fi
  info "OK: identity provider registered (HTTP ${http_code}); credentials were not printed"
}

guard_external_idp() {
  if [[ -z "${NETBIRD_API_TOKEN}" || "${NETBIRD_API_TOKEN}" == "replace-with-netbird-service-pat" ]]; then
    if (( REGISTER_IDP )); then
      die "--register-idp requires NETBIRD_API_TOKEN to be set in ${ENV_FILE}"
    fi
    if (( ALLOW_UNVERIFIED_IDP )); then
      info "WARNING: NETBIRD_API_TOKEN not set; skipping IdP verification (--allow-unverified-idp)"
    else
      info "WARNING: NETBIRD_API_TOKEN not set; cannot verify a NetBird IdP connector exists. Disabling local auth may lock out admins. Set NETBIRD_API_TOKEN or pass --allow-unverified-idp."
    fi
    return 0
  fi

  local count
  count="$(idp_count)"
  if [[ "${count}" =~ ^[0-9]+$ ]] && (( count > 0 )); then
    info "OK: ${count} NetBird identity provider connector(s) already configured"
    return 0
  fi

  if (( REGISTER_IDP )); then
    register_external_idp
    count="$(idp_count)"
    if [[ "${count}" =~ ^[0-9]+$ ]] && (( count > 0 )); then
      info "OK: identity provider connector registered (${count} configured)"
      return 0
    fi
    die "identity provider registration did not produce a connector; refusing to disable local auth"
  fi

  if (( ALLOW_UNVERIFIED_IDP )); then
    info "WARNING: no NetBird identity provider connector verified; proceeding due to --allow-unverified-idp"
    return 0
  fi

  die "external mode sets localAuthDisabled=true but no NetBird identity provider connector was found (GET /api/identity-providers). To avoid locking out every admin:
  1. Create the SSO provider in the Admin Dashboard, or
  2. Re-run with --register-idp (uses OIDC_ISSUER_URL / OIDC_CLIENT_ID / OIDC_CLIENT_SECRET / AUTH_PROVIDER_LABEL), or
  3. Re-run with --allow-unverified-idp to acknowledge the risk."
}

if [[ "${MODE}" == "external" ]]; then
  [[ "${DRY_RUN}" -eq 1 ]] || guard_external_idp
fi

render_config() {
  local input="$1" output="$2" rendered
  rendered="$(<"${input}")"
  if [[ "${MODE}" == "external" ]]; then
    rendered="${rendered//\$\{NB_EXTERNAL_OIDC_EXPOSED_ADDRESS\}/${ADMIN_PUBLIC_URL}}"
    rendered="${rendered//\$\{ADMIN_PUBLIC_URL\}/${ADMIN_PUBLIC_URL}}"
    rendered="${rendered//\$\{NB_EXTERNAL_OIDC_ADMIN_REDIRECT_URI\}/${ADMIN_PUBLIC_URL%/}/nb-auth}"
    rendered="${rendered//\$\{NB_EXTERNAL_OIDC_ADMIN_SILENT_REDIRECT_URI\}/${ADMIN_PUBLIC_URL%/}/nb-silent-auth}"
  fi
  if [[ "${rendered}" == *"\${NB_EXTERNAL_OIDC_"* || "${rendered}" == *"\${ADMIN_PUBLIC_URL}"* ]]; then
    die "template contains an unresolved variable"
  fi
  if [[ "${DRY_RUN}" -eq 1 ]]; then
    info "Would render ${MODE} profile to ${output} (secret values redacted)"
    return 0
  fi
  install -m 600 /dev/null "${output}"
  printf '%s\n' "${rendered}" > "${output}"
}

render_config "${TEMPLATE}" "${RUNTIME_CONFIG}"

set_env_var() {
  local key="$1" value="$2"
  touch "${ENV_FILE}"
  if grep -q "^${key}=" "${ENV_FILE}"; then
    sed -i "s|^${key}=.*|${key}=${value}|" "${ENV_FILE}"
  else
    printf '\n%s=%s\n' "${key}" "${value}" >> "${ENV_FILE}"
  fi
}

if [[ "${DRY_RUN}" -eq 1 ]]; then
  info "Would set NETBIRD_CONFIG_FILE=./netbird/config.generated.yaml in ${ENV_FILE}"
  if compose_includes_prod; then
    info "Would set NETBIRD_TLS_CONFIG=./netbird/config.generated.yaml in ${ENV_FILE} (production overlay)"
  fi
  info "Would reload netbird-server, dashboard, companion, and companion-poller"
  exit 0
fi

set_env_var NETBIRD_CONFIG_FILE ./netbird/config.generated.yaml
if compose_includes_prod; then
  set_env_var NETBIRD_TLS_CONFIG ./netbird/config.generated.yaml
fi

info "Reloading Compose services for ${MODE} profile"
# NETBIRD_TLS_CONFIG / NETBIRD_CONFIG_FILE are pinned to the generated config so
# the production overlay (which mounts NETBIRD_TLS_CONFIG) cannot fall back to a
# stale config.tls.yaml and the base service uses the same generated file.
NETBIRD_TLS_CONFIG=./netbird/config.generated.yaml \
NETBIRD_CONFIG_FILE=./netbird/config.generated.yaml \
docker compose --env-file "${ENV_FILE}" "${COMPOSE_FILES[@]}" \
  --profile companion up -d --force-recreate netbird-server dashboard companion companion-poller
info "Cutover complete (${MODE}); credentials were not printed"
