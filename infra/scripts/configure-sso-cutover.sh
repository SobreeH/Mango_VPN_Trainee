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
RUNTIME_CONFIG="${INFRA_DIR}/netbird/config.generated.yaml"

usage() {
  cat <<'EOF'
Usage: configure-sso-cutover.sh [options]

Switch the NetBird authentication profile and reload Compose.
  --mode dex            Embedded Dex + TOTP MFA (default, rollback mode)
  --mode external-oidc External OIDC, such as Microsoft Entra ID
  --dry-run             Render and validate without changing files or restarting
  --env-file PATH       Environment file (default: infra/.env)
  --verify              Check OIDC discovery reachability without printing secrets
  --help                Show this help
EOF
}

die() { echo "ERROR: $*" >&2; exit 1; }
info() { echo "[SSO] $*"; }

while [[ $# -gt 0 ]]; do
  case "$1" in
    --mode)
      [[ $# -ge 2 ]] || die "--mode requires dex or external-oidc"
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
    --help|-h) usage; exit 0 ;;
    *) die "unknown option: $1 (use --help)" ;;
  esac
done

case "${MODE}" in
  dex|external-oidc) ;;
  *) die "invalid mode '${MODE}'; expected dex or external-oidc" ;;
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
TEMPLATE="${INFRA_DIR}/netbird/config.yaml.template"

if [[ "${MODE}" == "external-oidc" ]]; then
  [[ -n "${OIDC_ISSUER_URL}" ]] || die "OIDC_ISSUER_URL is required for external-oidc mode"
  [[ -n "${OIDC_CLIENT_ID}" ]] || die "OIDC_CLIENT_ID is required for external-oidc mode"
  [[ -n "${OIDC_CLIENT_SECRET}" ]] || die "OIDC_CLIENT_SECRET is required for external-oidc mode"
  [[ -n "${AUTH_PROVIDER_LABEL}" ]] || die "AUTH_PROVIDER_LABEL is required for external-oidc mode"
  TEMPLATE="${INFRA_DIR}/netbird/config.sso.yaml.template"
fi
[[ -f "${TEMPLATE}" ]] || die "config template not found: ${TEMPLATE}"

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
  if [[ "${MODE}" == "external-oidc" ]]; then
    verify_discovery "${OIDC_ISSUER_URL}"
  else
    verify_discovery "${OIDC_ISSUER_URL:-${ADMIN_PUBLIC_URL%/}/oauth2}"
  fi
fi

render_config() {
  local input="$1" output="$2" rendered
  rendered="$(<"${input}")"
  if [[ "${MODE}" == "external-oidc" ]]; then
    rendered="${rendered//\$\{NB_EXTERNAL_OIDC_EXPOSED_ADDRESS\}/${ADMIN_PUBLIC_URL}}"
    rendered="${rendered//\$\{NB_EXTERNAL_OIDC_ISSUER\}/${OIDC_ISSUER_URL}}"
    rendered="${rendered//\$\{NB_EXTERNAL_OIDC_CLIENT_ID\}/${OIDC_CLIENT_ID}}"
    rendered="${rendered//\$\{NB_EXTERNAL_OIDC_CLIENT_SECRET\}/${OIDC_CLIENT_SECRET}}"
    rendered="${rendered//\$\{NB_EXTERNAL_OIDC_ADMIN_REDIRECT_URI\}/${ADMIN_PUBLIC_URL%/}/nb-auth}"
    rendered="${rendered//\$\{NB_EXTERNAL_OIDC_ADMIN_SILENT_REDIRECT_URI\}/${ADMIN_PUBLIC_URL%/}/nb-silent-auth}"
    rendered="${rendered//\$\{NB_EXTERNAL_OIDC_PORTAL_REDIRECT_URI\}/${APP_PUBLIC_URL%/}/api/auth/callback}"
  fi
  [[ "${rendered}" != *'${NB_EXTERNAL_OIDC_'* ]] || die "template contains an unresolved external OIDC variable"
  if [[ "${DRY_RUN}" -eq 1 ]]; then
    info "Would render ${MODE} profile to ${output} (secret values redacted)"
    return 0
  fi
  install -m 600 /dev/null "${output}"
  printf '%s\n' "${rendered}" > "${output}"
}

render_config "${TEMPLATE}" "${RUNTIME_CONFIG}"

if [[ "${DRY_RUN}" -eq 1 ]]; then
  info "Would set NETBIRD_CONFIG_FILE=${RUNTIME_CONFIG} in ${ENV_FILE}"
  info "Would reload netbird-server, dashboard, companion, and companion-poller"
  exit 0
fi

touch "${ENV_FILE}"
if grep -q '^NETBIRD_CONFIG_FILE=' "${ENV_FILE}"; then
  sed -i "s|^NETBIRD_CONFIG_FILE=.*|NETBIRD_CONFIG_FILE=./netbird/config.generated.yaml|" "${ENV_FILE}"
else
  printf '\nNETBIRD_CONFIG_FILE=./netbird/config.generated.yaml\n' >> "${ENV_FILE}"
fi

info "Reloading Compose services for ${MODE} profile"
docker compose --env-file "${ENV_FILE}" -f "${INFRA_DIR}/docker-compose.yml" \
  --profile companion up -d --force-recreate netbird-server dashboard companion companion-poller
info "Cutover complete (${MODE}); credentials were not printed"
