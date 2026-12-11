#!/usr/bin/env bash
# Verifies baseline MANGO VPN groups (including MANGO-Routers), CIDR network
# resources, MANGO-Private-Network router binding, nb_version_check posture check,
# and VPN Policy rules via NetBird's REST API.
#
# Usage:
#   ./infra/scripts/verify-policies.sh
#
# Supports both Phase 1 HTTP (ADMIN_PUBLIC_URL=http://admin.mango.localhost:8080)
# and Phase 2/3 HTTPS (ADMIN_PUBLIC_URL=https://admin.mango.local + infra/.certs/ca.crt).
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

NGINX_HTTP_PORT="${NGINX_HTTP_PORT:-8080}"
NGINX_HTTPS_PORT="${NGINX_HTTPS_PORT:-443}"
ADMIN_PUBLIC_URL="${ADMIN_PUBLIC_URL:-http://admin.mango.localhost:${NGINX_HTTP_PORT}}"
NETBIRD_SEED_API_URL="${NETBIRD_SEED_API_URL:-}"
NETBIRD_API_TOKEN="${NETBIRD_API_TOKEN:-}"
MIN_WINDOWS_CLIENT_VERSION="${MIN_WINDOWS_CLIENT_VERSION:-0.35.0}"
CA_CERT_FILE="${MANGO_CA_CERT:-${INFRA_DIR}/.certs/ca.crt}"

if [[ -z "${NETBIRD_API_TOKEN}" || "${NETBIRD_API_TOKEN}" == "replace-with-netbird-service-pat" ]]; then
  echo "ERROR: NETBIRD_API_TOKEN must be set to a valid NetBird PAT in infra/.env." >&2
  exit 1
fi

ADMIN_PUBLIC_URL="${ADMIN_PUBLIC_URL}" \
NGINX_HTTP_PORT="${NGINX_HTTP_PORT}" \
NGINX_HTTPS_PORT="${NGINX_HTTPS_PORT}" \
NETBIRD_SEED_API_URL="${NETBIRD_SEED_API_URL}" \
CA_CERT_FILE="${CA_CERT_FILE}" \
NETBIRD_API_TOKEN="${NETBIRD_API_TOKEN}" \
MIN_WINDOWS_CLIENT_VERSION="${MIN_WINDOWS_CLIENT_VERSION}" \
python3 - <<'PY'
import http.client
import json
import os
import socket
import ssl
import sys
import urllib.parse

ADMIN_PUBLIC_URL = os.environ["ADMIN_PUBLIC_URL"].rstrip("/")
EXPLICIT_API_URL = os.environ.get("NETBIRD_SEED_API_URL", "").strip().rstrip("/")
CA_CERT_FILE = os.environ.get("CA_CERT_FILE", "")
TOKEN = os.environ["NETBIRD_API_TOKEN"]
MIN_VERSION = os.environ["MIN_WINDOWS_CLIENT_VERSION"]

parsed_admin = urllib.parse.urlparse(EXPLICIT_API_URL or f"{ADMIN_PUBLIC_URL}/api")
SCHEME = parsed_admin.scheme or "http"
ADMIN_HOST_HEADER = parsed_admin.netloc
ADMIN_HOSTNAME = parsed_admin.hostname or "admin.mango.localhost"
BASE_API_PATH = parsed_admin.path.rstrip("/") or "/api"
if parsed_admin.port:
    CONNECT_PORT = parsed_admin.port
elif SCHEME == "https":
    CONNECT_PORT = int(os.environ.get("NGINX_HTTPS_PORT", "443"))
else:
    CONNECT_PORT = int(os.environ.get("NGINX_HTTP_PORT", "8080"))

CONNECT_HOST = parsed_admin.hostname if EXPLICIT_API_URL else os.environ.get("MANGO_PROXY_CONNECT_HOST", "127.0.0.1")


def build_ssl_context() -> ssl.SSLContext:
    if CA_CERT_FILE and os.path.isfile(CA_CERT_FILE):
        return ssl.create_default_context(cafile=CA_CERT_FILE)
    return ssl.create_default_context()


class LocalSNIHTTPSConnection(http.client.HTTPSConnection):
    def __init__(self, connect_host: str, port: int, server_hostname: str, context: ssl.SSLContext):
        super().__init__(connect_host, port=port, timeout=15, context=context)
        self._sni_hostname = server_hostname

    def connect(self):
        sock = socket.create_connection((self.host, self.port), self.timeout)
        self.sock = self._context.wrap_socket(sock, server_hostname=self._sni_hostname)


def api_get(path: str):
    full_path = f"{BASE_API_PATH}{path}"
    headers = {
        "Authorization": f"Token {TOKEN}",
        "Accept": "application/json",
        "Host": ADMIN_HOST_HEADER,
    }
    if SCHEME == "https":
        conn = LocalSNIHTTPSConnection(CONNECT_HOST, CONNECT_PORT, ADMIN_HOSTNAME, build_ssl_context())
    else:
        conn = http.client.HTTPConnection(CONNECT_HOST, CONNECT_PORT, timeout=15)

    try:
        conn.request("GET", full_path, headers=headers)
        resp = conn.getresponse()
        raw = resp.read().decode("utf-8", errors="replace")
        if resp.status < 200 or resp.status >= 300:
            print(f"ERROR: GET {path} failed with HTTP {resp.status}", file=sys.stderr)
            sys.exit(1)
        return json.loads(raw) if raw else None
    except (OSError, ssl.SSLError, http.client.HTTPException, json.JSONDecodeError) as exc:
        print(f"ERROR: GET {path} connection/TLS error against {CONNECT_HOST}:{CONNECT_PORT}: {exc}", file=sys.stderr)
        sys.exit(1)
    finally:
        conn.close()


def extract_group_ids(items) -> list:
    out = []
    for item in items or []:
        if isinstance(item, dict) and "id" in item:
            out.append(item["id"])
        elif isinstance(item, str):
            out.append(item)
    return out


errors = []

# 1. Verify groups
groups = {g["name"]: g for g in (api_get("/groups") or [])}
for expected in ("Admin", "User", "MANGO-Corp-Network", "MANGO-Internal-Web", "MANGO-Routers"):
    if expected not in groups:
        errors.append(f"Missing group: {expected}")
    else:
        print(f"PASS: Group '{expected}' ({groups[expected]['id']})")

routers_group_id = groups.get("MANGO-Routers", {}).get("id")

# 2. Verify network resources & MANGO-Routers network router
networks = {n["name"]: n for n in (api_get("/networks") or [])}
if "MANGO-Private-Network" not in networks:
    errors.append("Missing network: MANGO-Private-Network")
else:
    net_id = networks["MANGO-Private-Network"]["id"]
    resources = {r["name"]: r for r in (api_get(f"/networks/{net_id}/resources") or [])}
    for rname, expected_cidr in (("MANGO-Corp-CIDR", "10.10.0.0/16"), ("MANGO-Web-CIDR", "10.10.20.0/24")):
        res = resources.get(rname)
        if not res:
            errors.append(f"Missing network resource: {rname}")
        elif res.get("address") != expected_cidr or not res.get("enabled"):
            errors.append(f"Network resource '{rname}' mismatch: got {res}")
        else:
            print(f"PASS: Network resource '{rname}' -> {expected_cidr}")

    routers = api_get(f"/networks/{net_id}/routers") or []
    matched_router = None
    for rtr in routers:
        if routers_group_id and routers_group_id in extract_group_ids(rtr.get("peer_groups")):
            matched_router = rtr
            break
    if not matched_router:
        errors.append("Missing Network Router bound to group 'MANGO-Routers' on MANGO-Private-Network")
    elif not matched_router.get("enabled") or not matched_router.get("masquerade") or matched_router.get("metric") != 100:
        errors.append(f"Network Router for 'MANGO-Routers' misconfigured: {matched_router}")
    else:
        print("PASS: Network Router for 'MANGO-Routers' (enabled=True, masquerade=True, metric=100)")

# 3. Verify posture check (nb_version_check)
posture_checks = {p["name"]: p for p in (api_get("/posture-checks") or [])}
pc_name = "MANGO Minimum Windows Client Version"
pc = posture_checks.get(pc_name)
pc_id = None
if not pc:
    errors.append(f"Missing posture check: {pc_name}")
else:
    actual_min = pc.get("checks", {}).get("nb_version_check", {}).get("min_version")
    if actual_min != MIN_VERSION:
        errors.append(f"Posture check '{pc_name}' min_version mismatch: expected {MIN_VERSION}, got {actual_min}")
    else:
        pc_id = pc["id"]
        print(f"PASS: Posture check '{pc_name}' (nb_version_check.min_version={actual_min})")

# 4. Verify VPN Policies
policies = {p["name"]: p for p in (api_get("/policies") or [])}

admin_pol = policies.get("MANGO Admin Full Corporate Access")
if not admin_pol:
    errors.append("Missing VPN Policy: MANGO Admin Full Corporate Access")
else:
    rule = (admin_pol.get("rules") or [{}])[0]
    if not admin_pol.get("enabled") or rule.get("protocol") != "all" or rule.get("action") != "accept":
        errors.append(f"Admin VPN Policy misconfigured: {admin_pol}")
    elif pc_id and pc_id not in (admin_pol.get("source_posture_checks") or []):
        errors.append("Admin VPN Policy missing nb_version_check posture check")
    else:
        print("PASS: VPN Policy 'MANGO Admin Full Corporate Access' (all, posture check attached)")

user_pol = policies.get("MANGO User Internal Web Access")
if not user_pol:
    errors.append("Missing VPN Policy: MANGO User Internal Web Access")
else:
    rule = (user_pol.get("rules") or [{}])[0]
    ports = sorted(rule.get("ports") or [])
    if not user_pol.get("enabled") or rule.get("protocol") != "tcp" or ports != ["443", "80"]:
        errors.append(f"User VPN Policy misconfigured: {user_pol}")
    elif pc_id and pc_id not in (user_pol.get("source_posture_checks") or []):
        errors.append("User VPN Policy missing nb_version_check posture check")
    else:
        print("PASS: VPN Policy 'MANGO User Internal Web Access' (tcp 80/443, posture check attached)")

if errors:
    print("\nVERIFICATION FAILED:", file=sys.stderr)
    for err in errors:
        print(f"  - {err}", file=sys.stderr)
    sys.exit(1)

print("\nALL CHECKS PASSED: Groups, MANGO-Routers network router, posture check, and VPN Policies verified.")
PY
