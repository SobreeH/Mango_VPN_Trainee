#!/usr/bin/env bash
# Idempotently seeds baseline MANGO VPN groups (including MANGO-Routers),
# private CIDR network resources, MANGO-Private-Network router binding,
# nb_version_check posture check, and VPN Policy rules via NetBird's REST API.
# Additive multi-branch extension: also seeds the Customer-B group,
# MANGO-CustomerB-Network group, MANGO-CustB-CIDR (10.10.30.0/24) network
# resource, and the 'MANGO Customer B Web Access' VPN Policy (Customer-B ->
# MANGO-CustB-CIDR TCP 80/443) without altering any pre-existing group,
# resource, router binding, posture check, or policy.
#
# Usage:
#   ./infra/scripts/seed-policies.sh [--write-router-setup-key <file>] [--rotate-router-setup-key]
#
# Reads NETBIRD_API_TOKEN (and optional ADMIN_PUBLIC_URL, NGINX_HTTP_PORT,
# NGINX_HTTPS_PORT, NETBIRD_SEED_API_URL, MIN_WINDOWS_CLIENT_VERSION)
# from infra/.env or environment variables.
# Security: Never logs NETBIRD_API_TOKEN or raw Setup Keys.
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

ROUTER_SETUP_KEY_FILE=""
ROTATE_ROUTER_KEY=0
while [[ $# -gt 0 ]]; do
  case "$1" in
    --write-router-setup-key)
      ROUTER_SETUP_KEY_FILE="${2:-}"
      if [[ -z "${ROUTER_SETUP_KEY_FILE}" ]]; then
        echo "ERROR: --write-router-setup-key requires a target file path." >&2
        exit 1
      fi
      shift 2
      ;;
    --rotate-router-setup-key)
      ROTATE_ROUTER_KEY=1
      shift
      ;;
    *)
      echo "Usage: $0 [--write-router-setup-key <file>] [--rotate-router-setup-key]" >&2
      exit 1
      ;;
  esac
done

if [[ "${ROTATE_ROUTER_KEY}" -eq 1 && -z "${ROUTER_SETUP_KEY_FILE}" ]]; then
  echo "ERROR: --rotate-router-setup-key requires --write-router-setup-key <file>." >&2
  exit 1
fi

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
ROUTER_SETUP_KEY_FILE="${ROUTER_SETUP_KEY_FILE}" \
ROTATE_ROUTER_KEY="${ROTATE_ROUTER_KEY}" \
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
ROUTER_KEY_FILE = os.environ.get("ROUTER_SETUP_KEY_FILE", "").strip()
ROTATE_ROUTER_KEY = os.environ.get("ROTATE_ROUTER_KEY", "0") == "1"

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

# Connect directly to local reverse proxy (or MANGO_PROXY_CONNECT_HOST inside infra-tools)
# when NETBIRD_SEED_API_URL is not overridden, preserving TLS SNI & SAN verification.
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


def api_request(method: str, path: str, payload=None):
    full_path = f"{BASE_API_PATH}{path}"
    body = json.dumps(payload).encode("utf-8") if payload is not None else None
    headers = {
        "Authorization": f"Token {TOKEN}",
        "Accept": "application/json",
        "Host": ADMIN_HOST_HEADER,
    }
    if body is not None:
        headers["Content-Type"] = "application/json"

    if SCHEME == "https":
        conn = LocalSNIHTTPSConnection(CONNECT_HOST, CONNECT_PORT, ADMIN_HOSTNAME, build_ssl_context())
    else:
        conn = http.client.HTTPConnection(CONNECT_HOST, CONNECT_PORT, timeout=15)

    try:
        conn.request(method, full_path, body=body, headers=headers)
        resp = conn.getresponse()
        raw = resp.read().decode("utf-8", errors="replace")
        if resp.status < 200 or resp.status >= 300:
            print(f"ERROR: {method} {path} failed with HTTP {resp.status}: {raw}", file=sys.stderr)
            sys.exit(1)
        return json.loads(raw) if raw else None
    except (OSError, ssl.SSLError, http.client.HTTPException, json.JSONDecodeError) as exc:
        print(f"ERROR: {method} {path} connection/TLS error against {CONNECT_HOST}:{CONNECT_PORT}: {exc}", file=sys.stderr)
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


def ensure_network_router(network_id: str, router_group_id: str, metric: int = 100) -> str:
    routers = api_request("GET", f"/networks/{network_id}/routers") or []
    payload = {
        "peer_groups": [router_group_id],
        "metric": metric,
        "masquerade": True,
        "enabled": True,
    }
    for rtr in routers:
        rtr_groups = extract_group_ids(rtr.get("peer_groups"))
        if router_group_id in rtr_groups:
            updated = api_request("PUT", f"/networks/{network_id}/routers/{rtr['id']}", payload)
            rid = (updated or rtr)["id"]
            print(f"UPDATED: Network router for group '{router_group_id}' (masquerade=True, metric={metric}, {rid})")
            return rid
    created = api_request("POST", f"/networks/{network_id}/routers", payload)
    print(f"CREATED: Network router for group '{router_group_id}' (masquerade=True, metric={metric}, {created['id']})")
    return created["id"]


def ensure_router_setup_key(router_group_id: str, target_path: str, rotate: bool) -> None:
    key_name = "MANGO-Routing-Peer-Setup-Key"
    existing_keys = api_request("GET", "/setup-keys") or []
    valid_existing = [
        k for k in existing_keys
        if k.get("name") == key_name and k.get("valid") and not k.get("revoked")
    ]

    if valid_existing and not rotate and os.path.isfile(target_path) and os.path.getsize(target_path) > 0:
        print(f"OK (exists): Valid Setup Key '{key_name}' already present and {target_path} exists.")
        return

    if rotate:
        for old_key in valid_existing:
            api_request(
                "PUT",
                f"/setup-keys/{old_key['id']}",
                {"revoked": True, "auto_groups": extract_group_ids(old_key.get("auto_groups")) or [router_group_id]},
            )
            print(f"REVOKED: Previous Setup Key '{key_name}' ({old_key['id']})")

    created = api_request(
        "POST",
        "/setup-keys",
        {
            "name": key_name,
            "type": "reusable",
            "expires_in": 2592000,  # 30 days
            "auto_groups": [router_group_id],
            "usage_limit": 0,
            "ephemeral": False,
        },
    )
    raw_key = (created or {}).get("key", "")
    if not raw_key or "*" in raw_key:
        print("ERROR: NetBird POST /setup-keys did not return an unmasked setup key.", file=sys.stderr)
        sys.exit(1)

    parent_dir = os.path.dirname(os.path.abspath(target_path))
    if parent_dir:
        os.makedirs(parent_dir, exist_ok=True)
    fd = os.open(target_path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as fh:
        fh.write(f"{raw_key}\n")
    os.chmod(target_path, 0o600)
    print(f"CREATED: Setup Key '{key_name}' written securely (0600) to {target_path} (key value redacted).")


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
routers_group_id = ensure_group("MANGO-Routers", groups_by_name)
customer_b_group_id = ensure_group("Customer-B", groups_by_name)
custb_net_group_id = ensure_group("MANGO-CustomerB-Network", groups_by_name)

print("==> Seeding private CIDR network resources & Routing Peer router binding...")
network_id = ensure_network(
    "MANGO-Private-Network",
    "Baseline private network CIDRs routed by MANGO-Routers for MANGO VPN Policies",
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
ensure_network_resource(
    network_id,
    "MANGO-CustB-CIDR",
    "10.10.30.0/24",
    [custb_net_group_id],
    "Customer B subnet reachable by Customer-B Devices over TCP 80/443",
)
ensure_network_router(network_id, routers_group_id, metric=100)

if ROUTER_KEY_FILE:
    print("==> Provisioning MANGO-Routers Setup Key...")
    ensure_router_setup_key(routers_group_id, ROUTER_KEY_FILE, ROTATE_ROUTER_KEY)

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

ensure_policy(
    "MANGO Customer B Web Access",
    {
        "name": "MANGO Customer B Web Access",
        "description": "Allows Customer-B group Devices to reach Customer B CIDR 10.10.30.0/24 over TCP 80 and 443",
        "enabled": True,
        "source_posture_checks": [posture_check_id],
        "rules": [
            {
                "name": "Customer-B -> 10.10.30.0/24 (TCP 80, 443)",
                "description": "HTTP/HTTPS access to Customer B subnet for Customer-B role",
                "enabled": True,
                "action": "accept",
                "bidirectional": False,
                "protocol": "tcp",
                "ports": ["80", "443"],
                "sources": [customer_b_group_id],
                "destinations": [custb_net_group_id],
            }
        ],
    },
)

print("DONE: Baseline MANGO VPN Policies (incl. Customer B Web Access), MANGO-Routers network router, and nb_version_check seeded.")
PY
