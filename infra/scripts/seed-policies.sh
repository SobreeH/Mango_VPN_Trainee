#!/usr/bin/env bash
# Idempotently seeds baseline MANGO VPN groups, private CIDR network resources,
# nb_version_check posture check, and VPN Policy rules via NetBird's REST API.
#
# Usage:
#   ./infra/scripts/seed-policies.sh
#
# Reads NETBIRD_API_TOKEN (and optional NGINX_HTTP_PORT, NETBIRD_SEED_API_URL,
# MIN_WINDOWS_CLIENT_VERSION) from infra/.env or environment variables.
# Never logs NETBIRD_API_TOKEN.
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


def api_request(method: str, path: str, payload=None):
    url = f"{BASE_URL}{path}"
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    headers = {
        "Authorization": f"Token {TOKEN}",
        "Accept": "application/json",
        "Host": ADMIN_HOST,
    }
    if data is not None:
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            body = resp.read().decode("utf-8")
            return json.loads(body) if body else None
    except urllib.error.HTTPError as exc:
        err_body = exc.read().decode("utf-8", errors="replace")
        print(f"ERROR: {method} {path} failed with HTTP {exc.code}: {err_body}", file=sys.stderr)
        sys.exit(1)


def ensure_group(name: str, existing_by_name: dict) -> str:
    if name in existing_by_name:
        gid = existing_by_name[name]["id"]
        print(f"OK (exists): Group '{name}' ({gid})")
        return gid
    created = api_request("POST", "/groups", {"name": name, "peers": []})
    gid = created["id"]
    existing_by_name[name] = created
    print(f"CREATED: Group '{name}' ({gid})")
    return gid


def ensure_network(name: str, description: str) -> str:
    networks = api_request("GET", "/networks") or []
    for net in networks:
        if net.get("name") == name:
            print(f"OK (exists): Network '{name}' ({net['id']})")
            return net["id"]
    created = api_request("POST", "/networks", {"name": name, "description": description})
    print(f"CREATED: Network '{name}' ({created['id']})")
    return created["id"]


def ensure_network_resource(network_id: str, name: str, address: str, group_ids: list, description: str) -> str:
    resources = api_request("GET", f"/networks/{network_id}/resources") or []
    payload = {
        "name": name,
        "description": description,
        "address": address,
        "enabled": True,
        "groups": group_ids,
    }
    for res in resources:
        if res.get("name") == name:
            updated = api_request("PUT", f"/networks/{network_id}/resources/{res['id']}", payload)
            rid = (updated or res)["id"]
            print(f"UPDATED: Network resource '{name}' -> {address} ({rid})")
            return rid
    created = api_request("POST", f"/networks/{network_id}/resources", payload)
    print(f"CREATED: Network resource '{name}' -> {address} ({created['id']})")
    return created["id"]


def ensure_posture_check(name: str, description: str, min_version: str) -> str:
    checks = api_request("GET", "/posture-checks") or []
    payload = {
        "name": name,
        "description": description,
        "checks": {
            "nb_version_check": {
                "min_version": min_version,
            }
        },
    }
    for chk in checks:
        if chk.get("name") == name:
            updated = api_request("PUT", f"/posture-checks/{chk['id']}", payload)
            cid = (updated or chk)["id"]
            print(f"UPDATED: Posture check '{name}' (min_version={min_version}, {cid})")
            return cid
    created = api_request("POST", "/posture-checks", payload)
    print(f"CREATED: Posture check '{name}' (min_version={min_version}, {created['id']})")
    return created["id"]


def ensure_policy(name: str, payload: dict) -> str:
    policies = api_request("GET", "/policies") or []
    for pol in policies:
        if pol.get("name") == name:
            updated = api_request("PUT", f"/policies/{pol['id']}", payload)
            pid = (updated or pol)["id"]
            print(f"UPDATED: VPN Policy '{name}' ({pid})")
            return pid
    created = api_request("POST", "/policies", payload)
    print(f"CREATED: VPN Policy '{name}' ({created['id']})")
    return created["id"]


print("==> Seeding baseline groups...")
groups_list = api_request("GET", "/groups") or []
groups_by_name = {g["name"]: g for g in groups_list}

admin_group_id = ensure_group("Admin", groups_by_name)
user_group_id = ensure_group("User", groups_by_name)
corp_net_group_id = ensure_group("MANGO-Corp-Network", groups_by_name)
web_net_group_id = ensure_group("MANGO-Internal-Web", groups_by_name)

print("==> Seeding private CIDR network resources...")
network_id = ensure_network(
    "MANGO-Private-Network",
    "Phase 1 baseline private network CIDRs for MANGO VPN Policies",
)
ensure_network_resource(
    network_id,
    "MANGO-Corp-CIDR",
    "10.10.0.0/16",
    [corp_net_group_id],
    "Corporate private CIDR reachable by Admin Devices",
)
ensure_network_resource(
    network_id,
    "MANGO-Web-CIDR",
    "10.10.20.0/24",
    [web_net_group_id],
    "Internal web subnet reachable by User Devices over TCP 80/443",
)

print("==> Seeding nb_version_check posture check...")
posture_check_id = ensure_posture_check(
    "MANGO Minimum Windows Client Version",
    f"Enforces minimum NetBird Windows VPN Client version ({MIN_VERSION})",
    MIN_VERSION,
)

print("==> Seeding baseline VPN Policies...")
ensure_policy(
    "MANGO Admin Full Corporate Access",
    {
        "name": "MANGO Admin Full Corporate Access",
        "description": "Allows Admin group Devices to reach corporate CIDR 10.10.0.0/16 (any protocol/port)",
        "enabled": True,
        "source_posture_checks": [posture_check_id],
        "rules": [
            {
                "name": "Admin -> 10.10.0.0/16 (All)",
                "description": "Full corporate network access for Admin role",
                "enabled": True,
                "action": "accept",
                "bidirectional": False,
                "protocol": "all",
                "sources": [admin_group_id],
                "destinations": [corp_net_group_id],
            }
        ],
    },
)

ensure_policy(
    "MANGO User Internal Web Access",
    {
        "name": "MANGO User Internal Web Access",
        "description": "Allows User group Devices to reach internal web CIDR 10.10.20.0/24 over TCP 80 and 443",
        "enabled": True,
        "source_posture_checks": [posture_check_id],
        "rules": [
            {
                "name": "User -> 10.10.20.0/24 (TCP 80, 443)",
                "description": "HTTP/HTTPS access to internal web subnet for User role",
                "enabled": True,
                "action": "accept",
                "bidirectional": False,
                "protocol": "tcp",
                "ports": ["80", "443"],
                "sources": [user_group_id],
                "destinations": [web_net_group_id],
            }
        ],
    },
)

print("DONE: Baseline MANGO VPN Policies and nb_version_check posture check seeded.")
PY
