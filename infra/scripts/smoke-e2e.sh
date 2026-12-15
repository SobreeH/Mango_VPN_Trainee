#!/usr/bin/env bash
# Non-destructive smoke checks for the MANGO VPN HTTP/HTTPS stack.
# Response bodies, authorization headers, and secret values are never printed.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
INFRA_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
ENV_FILE="${INFRA_DIR}/.env"
MODE="${MANGO_MODE:-}"
DRY_RUN=0
TIMEOUT="${MANGO_SMOKE_TIMEOUT_SECONDS:-15}"
TMP_DIR=""
declare -a RESULTS=()
FAILURES=0
ALLOW_NO_ROUTER=0
PROXY_CONNECT_HOST=""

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
Usage: smoke-e2e.sh [options]

Checks Companion health, Admin Dashboard theme/CSP/security headers, AGPLv3
Section 13 source offer (/downloads/mango-dashboard-source.tar.gz), OIDC
discovery, the unauthenticated NetBird API boundary, and optional authenticated
VPN Policy, Posture Check, Audit Event, and Routing Peer invariants.

Options:
  --mode MODE        http, internal-pki, or public-https
  --dry-run          Show checks without contacting the running stack
  --allow-no-router  Do not fail the Routing Peer check when zero peers are in
                     the MANGO-Routers group (single-node/dev stacks).
  --help             Show this help

Environment: ADMIN_PUBLIC_URL, APP_PUBLIC_URL, MANGO_CA_CERT,
MANGO_PROXY_CONNECT_HOST, NETBIRD_API_TOKEN, and NETBIRD_SEED_API_URL.
Tokens and secrets are never printed.
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --mode) MODE="${2:-}"; [[ -n "${MODE}" ]] || { echo "ERROR: --mode requires a value." >&2; exit 2; }; shift 2 ;;
    --dry-run) DRY_RUN=1; shift ;;
    --allow-no-router) ALLOW_NO_ROUTER=1; shift ;;
    --help|-h) usage; exit 0 ;;
    *) echo "ERROR: unknown option: $1" >&2; usage >&2; exit 2 ;;
  esac
done
case "${MODE}" in
  ""|http|internal-pki|public-https) ;;
  *) echo "ERROR: --mode must be http, internal-pki, or public-https." >&2; exit 2 ;;
esac

load_env_defaults "${ENV_FILE}"
case "${MODE}" in
  http)
    ADMIN_PUBLIC_URL="http://admin.mango.localhost:${NGINX_HTTP_PORT:-8080}"
    APP_PUBLIC_URL="http://portal.mango.localhost:${NGINX_HTTP_PORT:-8080}"
    ;;
  internal-pki)
    ADMIN_PUBLIC_URL="https://${MANGO_ADMIN_HOST:-admin.mango.local}"
    APP_PUBLIC_URL="https://${MANGO_PORTAL_HOST:-portal.mango.local}"
    ;;
  public-https)
    if [[ "${ADMIN_PUBLIC_URL:-}" != https://* || "${APP_PUBLIC_URL:-}" != https://* ]]; then
      echo "ERROR: public-https mode requires HTTPS ADMIN_PUBLIC_URL and APP_PUBLIC_URL." >&2
      exit 2
    fi
    ;;
esac
ADMIN_URL="${ADMIN_PUBLIC_URL:-http://admin.mango.localhost:${NGINX_HTTP_PORT:-8080}}"
PORTAL_URL="${APP_PUBLIC_URL:-http://portal.mango.localhost:${NGINX_HTTP_PORT:-8080}}"
CA_CERT="${MANGO_CA_CERT:-${INFRA_DIR}/.certs/ca.crt}"
if [[ "${MODE}" == "public-https" && -z "${MANGO_CA_CERT:-}" ]]; then
  CA_CERT=""
fi

# Normalize MANGO_PROXY_CONNECT_HOST: strip any :port suffix before handing a
# bare host to `curl --connect-to` (the destination port is derived from the URL).
if [[ -n "${MANGO_PROXY_CONNECT_HOST:-}" ]]; then
  PROXY_CONNECT_HOST="${MANGO_PROXY_CONNECT_HOST}"
  if [[ "${PROXY_CONNECT_HOST}" == \[*\]:* ]]; then
    PROXY_CONNECT_HOST="${PROXY_CONNECT_HOST%:*}"
  elif [[ "${PROXY_CONNECT_HOST}" =~ ^([^:]+):[0-9]+$ ]]; then
    PROXY_CONNECT_HOST="${BASH_REMATCH[1]}"
  fi
  if [[ -z "${PROXY_CONNECT_HOST}" ]]; then
    echo "ERROR: MANGO_PROXY_CONNECT_HOST does not contain a usable hostname." >&2
    exit 2
  fi
fi

if [[ "${DRY_RUN}" -eq 1 ]]; then
  echo "MANGO end-to-end smoke dry run"
  echo "Mode: ${MODE:-from environment/defaults}"
  echo "Checks: Companion health; theme overlay/AGPLv3 source offer/CSP/security headers; OIDC discovery; unauthenticated API boundary."
  echo "Optional checks: VPN Policies, Posture Check, Audit Event, and Device/Routing Peer filtering when a token is configured."
  exit 0
fi

TMP_DIR="$(mktemp -d)"
trap 'rm -rf "${TMP_DIR}"' EXIT

record() {
  local name="$1" status="$2" detail="$3"
  RESULTS+=("| ${name} | ${status} | ${detail} |")
  [[ "${status}" == "PASS" || "${status}" == "SKIP" ]] || FAILURES=$((FAILURES + 1))
}

url_host_port() {
  python3 - "$1" <<'PY'
import sys
from urllib.parse import urlparse
p = urlparse(sys.argv[1])
print(f"{p.hostname}:{p.port or (443 if p.scheme == 'https' else 80)}")
PY
}

curl_request() {
  local url="$1" body_file="$2" headers_file="$3" token_mode="${4:-none}" expected="${5:-200}"
  local -a args=(--silent --show-error --max-time "${TIMEOUT}" --output "${body_file}" --dump-header "${headers_file}" --write-out '%{http_code}')
  local host_port connect_host status
  [[ "${url}" == https://* && -f "${CA_CERT}" ]] && args+=(--cacert "${CA_CERT}")
  if [[ -n "${PROXY_CONNECT_HOST}" ]]; then
    host_port="$(url_host_port "${url}")"
    connect_host="${PROXY_CONNECT_HOST}:$(printf '%s' "${host_port}" | cut -d: -f2)"
    args+=(--connect-to "${host_port}:${connect_host}")
  fi
  [[ "${token_mode}" == token ]] && args+=(--header "Authorization: Token ${NETBIRD_API_TOKEN}")
  status="$(curl "${args[@]}" "${url}" 2>"${TMP_DIR}/curl-error")" || status="000"
  [[ "${status}" == "${expected}" ]]
}

json_status_ok() {
  python3 - "$1" <<'PY'
import json, sys
try:
    with open(sys.argv[1], encoding="utf-8") as f: data = json.load(f)
    raise SystemExit(0 if data.get("status") == "ok" else 1)
except (OSError, ValueError, AttributeError): raise SystemExit(1)
PY
}

check_health() {
  local body="${TMP_DIR}/health" headers="${TMP_DIR}/health.headers"
  if curl_request "${PORTAL_URL}/api/companion/health" "${body}" "${headers}" none 200 && json_status_ok "${body}"; then
    record "Companion Portal health" PASS "HTTP 200 and JSON status=ok"
  else record "Companion Portal health" FAIL "endpoint unavailable or status was not ok"; fi
}

check_dashboard() {
  local body="${TMP_DIR}/dashboard" headers="${TMP_DIR}/dashboard.headers" theme_body="${TMP_DIR}/theme" theme_headers="${TMP_DIR}/theme.headers"
  local src_body="${TMP_DIR}/dashboard-source.tar.gz" src_headers="${TMP_DIR}/dashboard-source.headers"
  if ! curl_request "${ADMIN_URL}/" "${body}" "${headers}" none 200; then
    record "Admin Dashboard readiness" FAIL "dashboard did not return HTTP 200"; return
  fi
  if grep -Fq '/mango-theme/theme.css' "${body}"; then record "Admin theme injection" PASS "stylesheet overlay link present"; else record "Admin theme injection" FAIL "stylesheet overlay link missing"; fi
  if curl_request "${ADMIN_URL}/mango-theme/theme.css" "${theme_body}" "${theme_headers}" none 200 && [[ -s "${theme_body}" ]]; then record "Admin theme asset" PASS "theme.css served over proxy"; else record "Admin theme asset" FAIL "theme.css was not served"; fi
  if curl_request "${ADMIN_URL}/downloads/mango-dashboard-source.tar.gz" "${src_body}" "${src_headers}" none 200 && [[ -s "${src_body}" ]]; then record "AGPLv3 source offer" PASS "/downloads/mango-dashboard-source.tar.gz returned HTTP 200"; else record "AGPLv3 source offer" FAIL "/downloads/mango-dashboard-source.tar.gz was not served"; fi
  if grep -qi '^content-security-policy:' "${headers}" && grep -qi '^x-content-type-options:' "${headers}"; then record "CSP/security headers" PASS "CSP and X-Content-Type-Options present"; else record "CSP/security headers" FAIL "CSP or X-Content-Type-Options missing"; fi
}

check_oidc() {
  local body="${TMP_DIR}/oidc" headers="${TMP_DIR}/oidc.headers"
  if curl_request "${ADMIN_URL}/oauth2/.well-known/openid-configuration" "${body}" "${headers}" none 200 && python3 - "${body}" <<'PY'
import json, sys
try:
    with open(sys.argv[1], encoding="utf-8") as f: data = json.load(f)
    raise SystemExit(0 if data.get("issuer") and data.get("jwks_uri") else 1)
except (OSError, ValueError, AttributeError): raise SystemExit(1)
PY
  then record "OIDC discovery" PASS "issuer and jwks_uri published"; else record "OIDC discovery" FAIL "discovery endpoint unavailable or incomplete"; fi
}

check_api_boundary() {
  local body="${TMP_DIR}/unauth" headers="${TMP_DIR}/unauth.headers"
  if curl_request "${ADMIN_URL}/api/users" "${body}" "${headers}" none 401; then record "NetBird API auth boundary" PASS "unauthenticated /api/users returned HTTP 401"; else record "NetBird API auth boundary" FAIL "unauthenticated /api/users was not HTTP 401"; fi
}

check_authenticated() {
  local body headers
  if [[ -z "${NETBIRD_API_TOKEN:-}" || "${NETBIRD_API_TOKEN}" == "replace-with-netbird-service-pat" ]]; then record "Authenticated NetBird checks" SKIP "NETBIRD_API_TOKEN is not configured"; return; fi
  if bash "${SCRIPT_DIR}/verify-policies.sh" >"${TMP_DIR}/verify.log" 2>&1; then
    record "VPN Policy baseline" PASS "verify-policies.sh passed"
  else
    record "VPN Policy baseline" FAIL "verify-policies.sh failed (diagnostics below)"
    echo "--- verify-policies.sh diagnostics (${TMP_DIR}/verify.log) ---" >&2
    cat "${TMP_DIR}/verify.log" >&2 || true
    echo "--- end verify-policies.sh diagnostics ---" >&2
  fi
  body="${TMP_DIR}/posture"; headers="${TMP_DIR}/posture.headers"
  if curl_request "${ADMIN_URL}/api/posture-checks" "${body}" "${headers}" token 200 && grep -Fq 'nb_version_check' "${body}"; then record "Posture Check API" PASS "nb_version_check returned"; else record "Posture Check API" FAIL "Posture Check response incomplete"; fi
  body="${TMP_DIR}/audit"; headers="${TMP_DIR}/audit.headers"
  if curl_request "${ADMIN_URL}/api/events/audit" "${body}" "${headers}" token 200 && python3 - "${body}" <<'PY'
import json, sys
try:
    with open(sys.argv[1], encoding="utf-8") as f: events = json.load(f)
except (OSError, ValueError):
    raise SystemExit(1)
if not isinstance(events, list) or not events: raise SystemExit(1)
for event in events:
    if not isinstance(event, dict): raise SystemExit(1)
    for field in ("id", "activity", "timestamp"):
        if field not in event or event[field] in (None, ""): raise SystemExit(1)
raise SystemExit(0)
PY
  then record "Audit Event API" PASS "authenticated audit endpoint returned a non-empty list of Audit Events"; else record "Audit Event API" FAIL "authenticated audit endpoint returned no valid Audit Events"; fi
  body="${TMP_DIR}/peers"; headers="${TMP_DIR}/peers.headers"
  if curl_request "${ADMIN_URL}/api/peers" "${body}" "${headers}" token 200 && python3 - "${body}" "${ALLOW_NO_ROUTER}" <<'PY'
import json, sys
try:
    with open(sys.argv[1], encoding="utf-8") as f: peers = json.load(f)
except (OSError, ValueError):
    raise SystemExit(1)
allow_no_router = sys.argv[2] == "1"
router_count = 0
for peer in peers if isinstance(peers, list) else []:
    groups = peer.get("groups") or []
    is_router = any((g.get("name") if isinstance(g, dict) else "") == "MANGO-Routers" for g in groups)
    if is_router:
        router_count += 1
        if str(peer.get("user_id") or "").strip(): raise SystemExit(1)
if router_count == 0 and not allow_no_router: raise SystemExit(1)
raise SystemExit(0)
PY
  then record "Routing Peer exclusion" PASS "MANGO-Routers peers are not user Devices"; else record "Routing Peer exclusion" FAIL "no MANGO-Routers Routing Peers found (or a router was misclassified as a user Device)"; fi
}

check_health
check_dashboard
check_oidc
check_api_boundary
check_authenticated

echo ""
echo "| MANGO VPN smoke check | Result | Evidence |"
echo "| --- | --- | --- |"
printf '%s\n' "${RESULTS[@]}"
if [[ "${FAILURES}" -gt 0 ]]; then echo ""; echo "Smoke checks failed: ${FAILURES}. Response bodies are intentionally suppressed."; exit 1; fi
echo ""; echo "All required smoke checks passed (optional authenticated checks may be skipped)."
