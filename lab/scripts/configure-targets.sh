#!/usr/bin/env bash
# Configure the Switch2 target containers of the MANGO Phase 2 GNS3 lab
# (see docs/adr/0004-phase2-gns3-lab-architecture.md, section 3).
#
#   web   -> Private-Target (Zone 4 Customer Branch A, 10.10.20.10/24, gateway
#            10.10.20.1): nginx answers on BOTH :80 and :8080 and serves the
#            offline demo site theme/demo-sites/customer-a/index.html (SC-ERP v4.2).
#            Keeps JSON on /health and /api/info, so a User Device can prove it
#            reaches :80 while the VPN Policy blocks :8080.
#   corp  -> Corp-Target (Zone 3 Mango HQ, 10.10.10.10/24, gateway 10.10.10.1):
#            nginx answers on :80 only and serves theme/demo-sites/mango-hq/index.html
#            (Mango Service Desk) so an Admin Device can prove access while a User
#            Device cannot. Keeps JSON on /health and /api/info.
#   custb -> CustB-Target (Zone 5 Customer Branch B, 10.10.30.10/24, gateway
#            10.10.30.1): nginx answers on BOTH :80 and :8080 and serves
#            theme/demo-sites/customer-b/index.html (WMS-SKL). Keeps JSON on
#            /health and /api/info.
#
# Demo sites are single-file, offline HTML pages owned by Track A. The source
# directory defaults to <repo-root>/theme/demo-sites and can be overridden with
# --demo-sites-dir <dir>.
#
# Usage:
#   lab/scripts/configure-targets.sh --web-container <id> --corp-container <id> --custb-container <id>
#   lab/scripts/configure-targets.sh --web-container <id> --demo-sites-dir <dir>
#   lab/scripts/configure-targets.sh --role web     # run inside a target container
#   lab/scripts/configure-targets.sh --role corp
#   lab/scripts/configure-targets.sh --role custb
#
# Requires a NET_ADMIN-capable nginx:1.27-alpine container (network config).
#
# Security: local lab addressing + static JSON responses and offline HTML only;
# no secrets, no external URLs or CDNs.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEFAULT_DEMO_SITES_DIR="$(cd "${SCRIPT_DIR}/../.." && pwd)/theme/demo-sites"

usage() {
  cat <<'EOF'
Usage: configure-targets.sh [--web-container <id>] [--corp-container <id>] [--custb-container <id>] [--role <web|corp|custb>] [--demo-sites-dir <dir>]

Configures the Switch2 target containers.

  --web-container <id>     Configure the given container as Private-Target (web, 10.10.20.10, :80 + :8080, customer-a demo site).
  --corp-container <id>    Configure the given container as Corp-Target (corp, 10.10.10.10, :80, mango-hq demo site).
  --custb-container <id>   Configure the given container as CustB-Target (custb, 10.10.30.10, :80 + :8080, customer-b demo site).
  --role <web|corp|custb>  Configure the LOCAL container (run inside a target).
  --demo-sites-dir <dir>   Directory holding the demo sites (default: <repo-root>/theme/demo-sites).
  -h, --help               Show this help and exit.

At least one of --web-container / --corp-container / --custb-container / --role is required.
The containers must be nginx:1.27-alpine started with NET_ADMIN so the script
can assign the Switch2 address and default route.
EOF
}

ROLE=""
WEB_CONTAINER=""
CORP_CONTAINER=""
CUSTB_CONTAINER=""
DEMO_SITES_DIR="${DEFAULT_DEMO_SITES_DIR}"

while [[ $# -gt 0 ]]; do
  case "$1" in
    -h|--help)
      usage
      exit 0
      ;;
    --role)
      if [[ -z "${2:-}" ]]; then
        echo "ERROR: --role requires 'web', 'corp', or 'custb'." >&2
        exit 1
      fi
      ROLE="$2"
      shift 2
      ;;
    --web-container)
      if [[ -z "${2:-}" ]]; then
        echo "ERROR: --web-container requires a container id or name." >&2
        exit 1
      fi
      WEB_CONTAINER="$2"
      shift 2
      ;;
    --corp-container)
      if [[ -z "${2:-}" ]]; then
        echo "ERROR: --corp-container requires a container id or name." >&2
        exit 1
      fi
      CORP_CONTAINER="$2"
      shift 2
      ;;
    --custb-container)
      if [[ -z "${2:-}" ]]; then
        echo "ERROR: --custb-container requires a container id or name." >&2
        exit 1
      fi
      CUSTB_CONTAINER="$2"
      shift 2
      ;;
    --demo-sites-dir)
      if [[ -z "${2:-}" ]]; then
        echo "ERROR: --demo-sites-dir requires a directory path." >&2
        exit 1
      fi
      DEMO_SITES_DIR="$2"
      shift 2
      ;;
    *)
      echo "ERROR: unknown argument: $1" >&2
      usage >&2
      exit 1
      ;;
  esac
done

if [[ -n "${ROLE}" && "${ROLE}" != "web" && "${ROLE}" != "corp" && "${ROLE}" != "custb" ]]; then
  echo "ERROR: --role must be 'web', 'corp', or 'custb'." >&2
  exit 1
fi

if [[ -z "${ROLE}" && -z "${WEB_CONTAINER}" && -z "${CORP_CONTAINER}" && -z "${CUSTB_CONTAINER}" ]]; then
  echo "ERROR: nothing to do; pass --role, --web-container, --corp-container, and/or --custb-container." >&2
  usage >&2
  exit 1
fi

# Maps a target role to its demo site directory name under DEMO_SITES_DIR.
demo_site_name() {
  case "$1" in
    web) echo "customer-a" ;;
    corp) echo "mango-hq" ;;
    custb) echo "customer-b" ;;
    *) echo "ERROR: unsupported role '$1'." >&2; exit 1 ;;
  esac
}

# Prints the absolute-or-relative path of the demo site index.html for a role.
demo_site_html() {
  echo "${DEMO_SITES_DIR}/$(demo_site_name "$1")/index.html"
}

# Verifies the demo site file for a host-mode role exists. Called for every
# requested container before any container is modified.
require_demo_site() {
  local html
  html="$(demo_site_html "$1")"
  if [[ ! -f "${html}" ]]; then
    echo "ERROR: demo site for role '$1' not found: ${html} (check --demo-sites-dir)." >&2
    exit 1
  fi
}

# Local container mode: copy the demo site into the local nginx web root. If the
# demo site is not available inside this container, fall back to the existing
# index.html, and fail when neither exists.
install_local_demo_site() {
  local html
  html="$(demo_site_html "${ROLE}")"
  if [[ -f "${html}" ]]; then
    mkdir -p /usr/share/nginx/html
    cp "${html}" /usr/share/nginx/html/index.html
    chmod 0644 /usr/share/nginx/html/index.html
    echo "==> Installed demo site ${html} as /usr/share/nginx/html/index.html"
  elif [[ ! -f /usr/share/nginx/html/index.html ]]; then
    echo "ERROR: demo site ${html} not found and /usr/share/nginx/html/index.html does not exist." >&2
    exit 1
  else
    echo "WARN: demo site ${html} not found; keeping existing /usr/share/nginx/html/index.html." >&2
  fi
}

inner_script() {
  cat <<'INNER_SCRIPT'
set -eu

ROLE="${ROLE:?ROLE is required}"
TARGET_IP="${TARGET_IP:?TARGET_IP is required}"
TARGET_GW="${TARGET_GW:?TARGET_GW is required}"
TARGET_NAME="${TARGET_NAME:-target}"

echo "==> [${TARGET_NAME}] configuring eth0 ${TARGET_IP}/24 via ${TARGET_GW}"
if command -v ip >/dev/null 2>&1; then
  ip link set eth0 up
  ip addr replace "${TARGET_IP}/24" dev eth0
  ip route replace default via "${TARGET_GW}" dev eth0
else
  echo "ERROR: 'ip' is required to configure networking." >&2
  exit 1
fi

reload_nginx() {
  if ! command -v nginx >/dev/null 2>&1; then
    echo "WARN: nginx not found; skipping reload." >&2
    return 0
  fi
  i=0
  while [ "${i}" -lt 20 ]; do
    if [ -s /run/nginx.pid ] || [ -s /var/run/nginx.pid ]; then
      break
    fi
    sleep 0.25
    i=$((i + 1))
  done
  if ! nginx -t >/dev/null 2>&1; then
    echo "ERROR: nginx configuration test failed." >&2
    nginx -t >&2 || true
    exit 1
  fi
  if [ -s /run/nginx.pid ] || [ -s /var/run/nginx.pid ]; then
    nginx -s reload >/dev/null 2>&1
    sleep 0.3
  else
    nginx >/dev/null 2>&1 || true
  fi
}

# Wait briefly if nginx:alpine entrypoint is still initializing /etc/nginx/conf.d/default.conf
w=0
while [ "${w}" -lt 20 ]; do
  if [ -s /run/nginx.pid ] || [ -s /var/run/nginx.pid ]; then
    break
  fi
  sleep 0.25
  w=$((w + 1))
done

case "${ROLE}" in
  web)
    cat > /etc/nginx/conf.d/default.conf <<'NGINX'
server {
    listen 80 default_server;
    listen 8080 default_server;
    server_name _;
    charset utf-8;
    root /usr/share/nginx/html;
    index index.html;
    location = /health {
        default_type application/json;
        return 200 '{"target":"MANGO-Internal-Web","ip":"10.10.20.10","port":"$server_port"}';
    }
    location = /api/info {
        default_type application/json;
        return 200 '{"target":"MANGO-Internal-Web","ip":"10.10.20.10","port":"$server_port"}';
    }
    location / {
        try_files $uri $uri/ /index.html;
    }
}
NGINX
    ;;
  corp)
    cat > /etc/nginx/conf.d/default.conf <<'NGINX'
server {
    listen 80 default_server;
    server_name _;
    charset utf-8;
    root /usr/share/nginx/html;
    index index.html;
    location = /health {
        default_type application/json;
        return 200 '{"target":"MANGO-Corp-Network","ip":"10.10.10.10","port":"80"}';
    }
    location = /api/info {
        default_type application/json;
        return 200 '{"target":"MANGO-Corp-Network","ip":"10.10.10.10","port":"80"}';
    }
    location / {
        try_files $uri $uri/ /index.html;
    }
}
NGINX
    ;;
  custb)
    cat > /etc/nginx/conf.d/default.conf <<'NGINX'
server {
    listen 80 default_server;
    listen 8080 default_server;
    server_name _;
    charset utf-8;
    root /usr/share/nginx/html;
    index index.html;
    location = /health {
        default_type application/json;
        return 200 '{"target":"MANGO-CustB-Web","ip":"10.10.30.10","port":"$server_port"}';
    }
    location = /api/info {
        default_type application/json;
        return 200 '{"target":"MANGO-CustB-Web","ip":"10.10.30.10","port":"$server_port"}';
    }
    location / {
        try_files $uri $uri/ /index.html;
    }
}
NGINX
    ;;
  *)
    echo "ERROR: unsupported role '${ROLE}'." >&2
    exit 1
    ;;
esac

reload_nginx
echo "OK: ${TARGET_NAME} configured (${TARGET_IP} on eth0, nginx reloaded)."
INNER_SCRIPT
}

run_target() {
  local container="$1" role="$2" ip gw name site_html
  case "${role}" in
    web) ip="10.10.20.10"; gw="10.10.20.1"; name="Private-Target" ;;
    corp) ip="10.10.10.10"; gw="10.10.10.1"; name="Corp-Target" ;;
    custb) ip="10.10.30.10"; gw="10.10.30.1"; name="CustB-Target" ;;
    *) echo "ERROR: unsupported role '${role}'." >&2; exit 1 ;;
  esac

  if [[ -n "${container}" ]]; then
    command -v docker >/dev/null 2>&1 || { echo "ERROR: docker not found on PATH." >&2; exit 1; }
    site_html="$(demo_site_html "${role}")"
    docker exec -i "${container}" sh -c 'mkdir -p /usr/share/nginx/html && cat > /usr/share/nginx/html/index.html && chmod 0644 /usr/share/nginx/html/index.html' < "${site_html}"
    echo "    demo site ${site_html} installed as /usr/share/nginx/html/index.html"

    docker exec -i \
      -e "ROLE=${role}" \
      -e "TARGET_IP=${ip}" \
      -e "TARGET_GW=${gw}" \
      -e "TARGET_NAME=${name}" \
      "${container}" sh -s
  else
    ROLE="${role}" \
    TARGET_IP="${ip}" \
    TARGET_GW="${gw}" \
    TARGET_NAME="${name}" \
    sh -s
  fi
}

# GNS3 Docker compute starts all topology Docker nodes with full network capabilities;
# when testing outside GNS3 with standalone `docker run`, pass `--cap-add=NET_ADMIN`.
if [[ -n "${ROLE}" && ! -f /.dockerenv ]]; then
  echo "ERROR: --role modifies local eth0 and may only run inside a target container; from the host use --web-container / --corp-container / --custb-container." >&2
  exit 1
fi

# Preflight: verify every requested host-mode demo site exists before any container is modified.
if [[ -n "${WEB_CONTAINER}" ]]; then
  require_demo_site web
fi
if [[ -n "${CORP_CONTAINER}" ]]; then
  require_demo_site corp
fi
if [[ -n "${CUSTB_CONTAINER}" ]]; then
  require_demo_site custb
fi

if [[ -n "${ROLE}" ]]; then
  echo "==> Configuring local target container (role=${ROLE})"
  install_local_demo_site
  inner_script | run_target "" "${ROLE}"
fi

if [[ -n "${WEB_CONTAINER}" ]]; then
  echo "==> Configuring web target container '${WEB_CONTAINER}'"
  inner_script | run_target "${WEB_CONTAINER}" web
fi

if [[ -n "${CORP_CONTAINER}" ]]; then
  echo "==> Configuring corp target container '${CORP_CONTAINER}'"
  inner_script | run_target "${CORP_CONTAINER}" corp
fi

if [[ -n "${CUSTB_CONTAINER}" ]]; then
  echo "==> Configuring custb target container '${CUSTB_CONTAINER}'"
  inner_script | run_target "${CUSTB_CONTAINER}" custb
fi
