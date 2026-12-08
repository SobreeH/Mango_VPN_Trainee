#!/usr/bin/env bash
# Verifies baseline MANGO VPN groups, CIDR network resources, nb_version_check
# posture check, and VPN Policy rules via NetBird's REST API.
#
# Usage:
#   ./infra/scripts/verify-policies.sh
#
# Reads NETBIRD_API_TOKEN (and optional NGINX_HTTP_PORT, NETBIRD_SEED_API_URL,
# MIN_WINDOWS_CLIENT_VERSION) from infra/.env or environment variables.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
INFRA_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
ENV_FILE="${INFRA_DIR}/.env"

if [[ -f "${ENV_FILE}" ]]; then
  set -a
  # shellcheck disable=SC1090
  source "${ENV_FILE}"
  set +a
fi

NGINX_HTTP_PORT="${NGINX_HTTP_PORT:-8080}"
NETBIRD_SEED_API_URL="${NETBIRD_SEED_API_URL:-http://127.0.0.1:${NGINX_HTTP_PORT}/api}"
ADMIN_HOST="${ADMIN_HOST:-admin.mango.localhost:${NGINX_HTTP_PORT}}"
NETBIRD_API_TOKEN="${NETBIRD_API_TOKEN:-}"
MIN_WINDOWS_CLIENT_VERSION="${MIN_WINDOWS_CLIENT_VERSION:-0.35.0}"

if [[ -z "${NETBIRD_API_TOKEN}" || "${NETBIRD_API_TOKEN}" == "replace-with-netbird-service-pat" ]]; then
  echo "ERROR: NETBIRD_API_TOKEN must be set to a valid NetBird PAT in infra/.env." >&2
  exit 1
fi

NETBIRD_SEED_API_URL="${NETBIRD_SEED_API_URL}" \
ADMIN_HOST="${ADMIN_HOST}" \
NETBIRD_API_TOKEN="${NETBIRD_API_TOKEN}" \
MIN_WINDOWS_CLIENT_VERSION="${MIN_WINDOWS_CLIENT_VERSION}" \
python3 - <<'PY'
import json
import os
import sys
import urllib.error
import urllib.request

BASE_URL = os.environ["NETBIRD_SEED_API_URL"].rstrip("/")
ADMIN_HOST = os.environ["ADMIN_HOST"]
TOKEN = os.environ["NETBIRD_API_TOKEN"]
MIN_VERSION = os.environ["MIN_WINDOWS_CLIENT_VERSION"]


def api_get(path: str):
    req = urllib.request.Request(
        f"{BASE_URL}{path}",
        headers={
            "Authorization": f"Token {TOKEN}",
            "Accept": "application/json",
            "Host": ADMIN_HOST,
        },
        method="GET",
    )
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        print(f"ERROR: GET {path} failed with HTTP {exc.code}", file=sys.stderr)
        sys.exit(1)


errors = []

# 1. Verify groups
groups = {g["name"]: g for g in (api_get("/groups") or [])}
for expected in ("Admin", "User", "MANGO-Corp-Network", "MANGO-Internal-Web"):
    if expected not in groups:
        errors.append(f"Missing group: {expected}")
    else:
        print(f"PASS: Group '{expected}' ({groups[expected]['id']})")

# 2. Verify network resources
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

print("\nALL CHECKS PASSED: GET /api/policies and GET /api/posture-checks match baseline definitions.")
PY
