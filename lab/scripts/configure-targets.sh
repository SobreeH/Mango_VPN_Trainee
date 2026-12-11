#!/usr/bin/env bash
# Configure the Switch2 target containers of the MANGO Phase 2 GNS3 lab
# (see docs/adr/0004-phase2-gns3-lab-architecture.md, section 3).
#
#   web   -> Private-Target (Zone 4 Customer Branch A, 10.10.20.10/24, gateway
#            10.10.20.1): nginx answers on BOTH :80 and :8080 with a JSON body so
#            a User Device can prove it reaches :80 while the VPN Policy blocks :8080.
#   corp  -> Corp-Target (Zone 3 Mango HQ, 10.10.10.10/24, gateway 10.10.10.1):
#            nginx answers on :80 so an Admin Device can prove access while a User
#            Device cannot.
#   custb -> CustB-Target (Zone 5 Customer Branch B, 10.10.30.10/24, gateway
#            10.10.30.1): nginx answers on BOTH :80 and :8080 with a JSON body.
#
# Usage:
#   lab/scripts/configure-targets.sh --web-container <id> --corp-container <id> --custb-container <id>
#   lab/scripts/configure-targets.sh --role web     # run inside a target container
#   lab/scripts/configure-targets.sh --role corp
#   lab/scripts/configure-targets.sh --role custb
#
# Requires a NET_ADMIN-capable nginx:1.27-alpine container (network config).
#
# Security: local lab addressing + static JSON responses only; no secrets.
set -euo pipefail

usage() {
  cat <<'EOF'
Usage: configure-targets.sh [--web-container <id>] [--corp-container <id>] [--custb-container <id>] [--role <web|corp|custb>]

Configures the Switch2 target containers.

  --web-container <id>     Configure the given container as Private-Target (web, 10.10.20.10).
  --corp-container <id>    Configure the given container as Corp-Target (corp, 10.10.10.10).
  --custb-container <id>   Configure the given container as CustB-Target (custb, 10.10.30.10, :80 + :8080).
  --role <web|corp|custb>  Configure the LOCAL container (run inside a target).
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
    location / {
        default_type application/json;
        return 200 '{"target":"MANGO-Internal-Web","ip":"10.10.20.10","port":"$server_port"}';
    }
}
NGINX
    ;;
  corp)
    cat > /etc/nginx/conf.d/default.conf <<'NGINX'
server {
    listen 80 default_server;
    server_name _;
    location / {
        default_type application/json;
        return 200 '{"target":"MANGO-Corp-Network","ip":"10.10.10.10","port":"80"}';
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
    location / {
        default_type application/json;
        return 200 '{"target":"MANGO-CustB-Web","ip":"10.10.30.10","port":"$server_port"}';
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
  local container="$1" role="$2" ip gw name
  case "${role}" in
    web) ip="10.10.20.10"; gw="10.10.20.1"; name="Private-Target" ;;
    corp) ip="10.10.10.10"; gw="10.10.10.1"; name="Corp-Target" ;;
    custb) ip="10.10.30.10"; gw="10.10.30.1"; name="CustB-Target" ;;
    *) echo "ERROR: unsupported role '${role}'." >&2; exit 1 ;;
  esac

  if [[ -n "${container}" ]]; then
    command -v docker >/dev/null 2>&1 || { echo "ERROR: docker not found on PATH." >&2; exit 1; }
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

if [[ -n "${ROLE}" ]]; then
  echo "==> Configuring local target container (role=${ROLE})"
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
