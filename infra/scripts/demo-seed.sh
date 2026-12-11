#!/usr/bin/env bash
# Seed and verify the repeatable MANGO VPN demonstration data set.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
INFRA_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
ENV_FILE="${INFRA_DIR}/.env"
MODE="${MANGO_MODE:-}"
DRY_RUN=0
WRITE_ROUTER_SETUP_KEY=""

load_env_defaults() {
  local env_file="$1" line key val
  [[ -f "${env_file}" ]] || return 0
  while IFS= read -r line || [[ -n "${line}" ]]; do
    line="${line#"${line%%[![:space:]]*}"}"
    [[ -z "${line}" || "${line}" == \#* || "${line}" != *=* ]] && continue
    key="${line%%=*}"; val="${line#*=}"
    key="${key%"${key##*[![:space:]]}"}"
    if [[ "${key}" =~ ^[A-Za-z_][A-Za-z0-9_]*$ && -z "${!key+x}" ]]; then
      val="${val#\"}"; val="${val%\"}"; val="${val#\'}"; val="${val%\'}"
      export "${key}=${val}"
    fi
  done < "${env_file}"
}

usage() {
  cat <<'EOF'
Usage: demo-seed.sh [options]

Idempotently seeds and verifies groups, private CIDRs, the MANGO-Routers
Network Router, the nb_version_check Posture Check, and baseline VPN Policies.

Options:
  --mode MODE                      http, internal-pki, or public-https
  --dry-run                        Show the plan without contacting NetBird or
                                   requiring a token
  --write-router-setup-key FILE    Pass through to seed-policies.sh: create a
                                   MANGO-Routers Setup Key and write it (0600) to
                                   FILE (value redacted from logs).
  --help                           Show this help

NETBIRD_API_TOKEN, MANGO_PROXY_CONNECT_HOST, TLS, and other environment
variables are passed through to seed-policies.sh and verify-policies.sh.
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --mode)
      MODE="${2:-}"
      [[ -n "${MODE}" ]] || { echo "ERROR: --mode requires a value." >&2; exit 2; }
      shift 2
      ;;
    --dry-run) DRY_RUN=1; shift ;;
    --write-router-setup-key)
      WRITE_ROUTER_SETUP_KEY="${2:-}"
      [[ -n "${WRITE_ROUTER_SETUP_KEY}" ]] || { echo "ERROR: --write-router-setup-key requires a target file path." >&2; exit 2; }
      shift 2
      ;;
    --help|-h) usage; exit 0 ;;
    *) echo "ERROR: unknown option: $1" >&2; usage >&2; exit 2 ;;
  esac
done

case "${MODE}" in
  ""|http|internal-pki|public-https) ;;
  *) echo "ERROR: --mode must be http, internal-pki, or public-https." >&2; exit 2 ;;
esac
[[ -n "${MODE}" ]] && export MANGO_MODE="${MODE}"
load_env_defaults "${ENV_FILE}"
case "${MODE}" in
  http)
    export ADMIN_PUBLIC_URL="http://admin.mango.localhost:${NGINX_HTTP_PORT:-8080}"
    export APP_PUBLIC_URL="http://portal.mango.localhost:${NGINX_HTTP_PORT:-8080}"
    ;;
  internal-pki)
    export ADMIN_PUBLIC_URL="https://${MANGO_ADMIN_HOST:-admin.mango.local}"
    export APP_PUBLIC_URL="https://${MANGO_PORTAL_HOST:-portal.mango.local}"
    ;;
  public-https)
    if [[ "${ADMIN_PUBLIC_URL:-}" != https://* || "${APP_PUBLIC_URL:-}" != https://* ]]; then
      echo "ERROR: public-https mode requires HTTPS ADMIN_PUBLIC_URL and APP_PUBLIC_URL." >&2
      exit 2
    fi
    # seed-policies.sh defaults to the Phase 2 CA when this variable is unset;
    # public HTTPS must use the system trust store unless a CA was requested.
    [[ -n "${MANGO_CA_CERT:-}" ]] || export MANGO_CA_CERT="/nonexistent"
    ;;
esac

if [[ "${DRY_RUN}" -eq 1 ]]; then
  echo "MANGO demo seed dry run"
  echo "Mode: ${MODE:-from environment/defaults}"
  echo "Plan: ensure groups Admin, User, MANGO-Corp-Network, MANGO-Internal-Web, and MANGO-Routers."
  echo "Plan: ensure MANGO-Private-Network resources 10.10.0.0/16 and 10.10.20.0/24."
  echo "Plan: ensure nb_version_check Posture Check and baseline VPN Policies."
  [[ -n "${WRITE_ROUTER_SETUP_KEY}" ]] && echo "Plan: write MANGO-Routers Setup Key to ${WRITE_ROUTER_SETUP_KEY} (value redacted)."
  echo "Plan: run verify-policies.sh after seeding."
  exit 0
fi

# Keep all fragile NetBird API and TLS behavior in the established scripts.
declare -a SEED_ARGS=()
[[ -n "${WRITE_ROUTER_SETUP_KEY}" ]] && SEED_ARGS+=(--write-router-setup-key "${WRITE_ROUTER_SETUP_KEY}")
bash "${SCRIPT_DIR}/seed-policies.sh" "${SEED_ARGS[@]}"
bash "${SCRIPT_DIR}/verify-policies.sh"
echo "DONE: MANGO demonstration data seeded and verified."
