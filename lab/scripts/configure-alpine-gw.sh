#!/usr/bin/env bash
# Configure an Alpine router for the MANGO Phase 2 5-zone 'Mango-VPN-Lab'.
#
# Zones: Cloud, Remote WFH, Mango HQ, Customer Branch A, Customer Branch B.
#
# Roles (--role):
#   wan-core    WAN-Core-GW: 6-NIC WAN/Cloud/HQ/ISP/CustA/CustB router (default)
#   remote-nat  Remote-NAT-GW: 2-NIC remote-user NAT gateway
#
# See docs/adr/0004-phase2-gns3-lab-architecture.md and lab/README.md.
#
# wan-core (default) covers:
#   * eth0 WAN DHCP toward NAT1
#   * eth1 CLOUD_GW_IP/24           (default 192.168.50.1) -> Cloud-Switch / Mango-Server
#   * eth2 HQ_TRANSIT_GW_IP/24      (default 192.168.60.1) -> HQ-Routing-Peer (Mango HQ)
#   * eth3 ISP_TRANSIT_GW_IP/24     (default 198.51.100.1) -> Remote-NAT-GW (Remote WFH)
#   * eth4 CUSTA_TRANSIT_GW_IP/24   (default 192.168.61.1) -> CustA-Routing-Peer
#   * eth5 CUSTB_TRANSIT_GW_IP/24   (default 192.168.62.1) -> CustB-Routing-Peer
#   * persistent net.ipv4.ip_forward=1 + NAT MASQUERADE on eth0
#   * dnsmasq on eth1..eth5 resolving MANGO_ADMIN_HOST & MANGO_PORTAL_HOST to
#     NETBIRD_SERVER_IP, with NO route to 10.10.0.0/16 (Routing Peers own those)
#
# remote-nat covers:
#   * eth0 REMOTE_NAT_WAN_IP/24     (default 198.51.100.2) via ISP_TRANSIT_GW_IP
#   * eth1 REMOTE_LAN_GW_IP/24      (default 172.16.10.1)
#   * writes 'nameserver ISP_TRANSIT_GW_IP' to /etc/resolv.conf BEFORE any
#     'apk add' so a freshly started Alpine container can resolve DNS
#   * persistent net.ipv4.ip_forward=1 + NAT MASQUERADE on eth0
#   * dnsmasq serving DHCP 172.16.10.100-200 on eth1 and forwarding DNS to
#     ISP_TRANSIT_GW_IP
#
# Usage:
#   lab/scripts/configure-alpine-gw.sh [--role wan-core|remote-nat] \
#     [--container <docker_container_id_or_name>]
#
# Run it directly inside the Alpine node, or from the Linux host against a Docker
# container with --container <id|name> (equivalent to 'docker exec -i <id> sh -s').
#
# Environment overrides (wan-core):
#   CLOUD_GW_IP         Cloud gateway address         (default 192.168.50.1)
#   HQ_TRANSIT_GW_IP    HQ transit gateway address    (default 192.168.60.1)
#   ISP_TRANSIT_GW_IP   ISP transit gateway address   (default 198.51.100.1)
#   CUSTA_TRANSIT_GW_IP CustA transit gateway address (default 192.168.61.1)
#   CUSTB_TRANSIT_GW_IP CustB transit gateway address (default 192.168.62.1)
#   NETBIRD_SERVER_IP   Mango-Server address          (default 192.168.50.10)
#   MANGO_ADMIN_HOST    Admin Dashboard hostname      (default admin.mango.local)
#   MANGO_PORTAL_HOST   Companion Portal hostname     (default portal.mango.local)
#   WAN_IF / CLOUD_IF / HQ_TRANSIT_IF / ISP_TRANSIT_IF / CUSTA_TRANSIT_IF / CUSTB_TRANSIT_IF
#                                                     (default eth0/eth1/eth2/eth3/eth4/eth5)
#   CORP_TRANSIT_GW_IP  Legacy alias for HQ_TRANSIT_GW_IP
#   CORP_TRANSIT_IF     Legacy alias for HQ_TRANSIT_IF
#
# Environment overrides (remote-nat):
#   REMOTE_NAT_WAN_IP   Remote-NAT WAN address        (default 198.51.100.2)
#   ISP_TRANSIT_GW_IP   Upstream gateway / DNS server (default 198.51.100.1)
#   REMOTE_LAN_GW_IP    Remote LAN gateway address    (default 172.16.10.1)
#   WAN_IF / LAN_IF                                   (default eth0 / eth1)
#
# Security: purely local lab networking; never writes secrets.
set -euo pipefail

usage() {
  cat <<'EOF'
Usage: configure-alpine-gw.sh [--role wan-core|remote-nat] [--container <docker_container_id_or_name>]

Configures an Alpine router for the MANGO Phase 2 5-zone Mango-VPN-Lab.

Zones: Cloud, Remote WFH, Mango HQ, Customer Branch A, Customer Branch B.

Roles:
  --role wan-core    (default) WAN-Core-GW (6 NIC):
                       * eth0 WAN DHCP toward NAT1
                       * eth1 CLOUD_GW_IP/24 (192.168.50.1) -> Cloud-Switch / Mango-Server
                       * eth2 HQ_TRANSIT_GW_IP/24 (192.168.60.1) -> HQ-Routing-Peer
                       * eth3 ISP_TRANSIT_GW_IP/24 (198.51.100.1) -> Remote-NAT-GW
                       * eth4 CUSTA_TRANSIT_GW_IP/24 (192.168.61.1) -> CustA-Routing-Peer
                       * eth5 CUSTB_TRANSIT_GW_IP/24 (192.168.62.1) -> CustB-Routing-Peer
                       * net.ipv4.ip_forward=1 + MASQUERADE on eth0
                       * dnsmasq on eth1..eth5 resolving *.mango.local to
                         NETBIRD_SERVER_IP, with NO route to 10.10.0.0/16
  --role remote-nat  Remote-NAT-GW (2 NIC):
                       * eth0 REMOTE_NAT_WAN_IP/24 (198.51.100.2) via ISP_TRANSIT_GW_IP
                       * eth1 REMOTE_LAN_GW_IP/24 (172.16.10.1)
                       * writes 'nameserver ISP_TRANSIT_GW_IP' to /etc/resolv.conf
                         BEFORE apk add (fresh-container DNS for package installs)
                       * net.ipv4.ip_forward=1 + MASQUERADE on eth0
                       * dnsmasq DHCP 172.16.10.100-200 on eth1, DNS -> ISP_TRANSIT_GW_IP

Run directly inside the Alpine node, or on the Linux host with
--container <docker_container_id_or_name> to drive a Docker container.

Environment overrides (wan-core):
  CLOUD_GW_IP         Cloud gateway address         (default 192.168.50.1)
  HQ_TRANSIT_GW_IP    HQ transit gateway address    (default 192.168.60.1)
  ISP_TRANSIT_GW_IP   ISP transit gateway address   (default 198.51.100.1)
  CUSTA_TRANSIT_GW_IP CustA transit gateway address (default 192.168.61.1)
  CUSTB_TRANSIT_GW_IP CustB transit gateway address (default 192.168.62.1)
  NETBIRD_SERVER_IP   Mango-Server address          (default 192.168.50.10)
  MANGO_ADMIN_HOST    Admin Dashboard hostname      (default admin.mango.local)
  MANGO_PORTAL_HOST   Companion Portal hostname     (default portal.mango.local)
  WAN_IF / CLOUD_IF / HQ_TRANSIT_IF / ISP_TRANSIT_IF / CUSTA_TRANSIT_IF / CUSTB_TRANSIT_IF
                                                    (default eth0/eth1/eth2/eth3/eth4/eth5)

Environment overrides (remote-nat):
  REMOTE_NAT_WAN_IP   Remote-NAT WAN address        (default 198.51.100.2)
  ISP_TRANSIT_GW_IP   Upstream gateway / DNS server (default 198.51.100.1)
  REMOTE_LAN_GW_IP    Remote LAN gateway address    (default 172.16.10.1)
  WAN_IF / LAN_IF                                   (default eth0 / eth1)

Options:
  -h, --help     Show this help and exit.
EOF
}

ROLE="wan-core"
CONTAINER=""
IN_GUEST=0
while [[ $# -gt 0 ]]; do
  case "$1" in
    -h|--help)
      usage
      exit 0
      ;;
    --role)
      if [[ -z "${2:-}" ]]; then
        echo "ERROR: --role requires 'wan-core' or 'remote-nat'." >&2
        exit 1
      fi
      ROLE="$2"
      shift 2
      ;;
    --in-guest)
      IN_GUEST=1
      shift
      ;;
    --container)
      if [[ -z "${2:-}" ]]; then
        echo "ERROR: --container requires a docker container id or name." >&2
        exit 1
      fi
      CONTAINER="$2"
      shift 2
      ;;
    *)
      echo "ERROR: unknown argument: $1" >&2
      usage >&2
      exit 1
      ;;
  esac
done

if [[ "${ROLE}" != "wan-core" && "${ROLE}" != "remote-nat" ]]; then
  echo "ERROR: --role must be 'wan-core' or 'remote-nat' (got '${ROLE}')." >&2
  usage >&2
  exit 1
fi

if [[ -z "${CONTAINER}" && "${IN_GUEST}" -ne 1 && ! -f /.dockerenv ]]; then
  echo "ERROR: refusing to modify host network interfaces; pass --container <alpine-container> from the host (or --in-guest inside the node)." >&2
  exit 1
fi

# Resolve every override (role-relevant ones are consumed by the in-guest script;
# the rest are harmless defaults). ALPINE_GW_IP is honoured as a legacy alias.
WAN_IF="${WAN_IF:-eth0}"
CLOUD_GW_IP="${CLOUD_GW_IP:-${ALPINE_GW_IP:-192.168.50.1}}"
HQ_TRANSIT_GW_IP="${HQ_TRANSIT_GW_IP:-${CORP_TRANSIT_GW_IP:-192.168.60.1}}"
ISP_TRANSIT_GW_IP="${ISP_TRANSIT_GW_IP:-198.51.100.1}"
CUSTA_TRANSIT_GW_IP="${CUSTA_TRANSIT_GW_IP:-192.168.61.1}"
CUSTB_TRANSIT_GW_IP="${CUSTB_TRANSIT_GW_IP:-192.168.62.1}"
NETBIRD_SERVER_IP="${NETBIRD_SERVER_IP:-192.168.50.10}"
MANGO_ADMIN_HOST="${MANGO_ADMIN_HOST:-admin.mango.local}"
MANGO_PORTAL_HOST="${MANGO_PORTAL_HOST:-portal.mango.local}"
CLOUD_IF="${CLOUD_IF:-eth1}"
HQ_TRANSIT_IF="${HQ_TRANSIT_IF:-${CORP_TRANSIT_IF:-eth2}}"
ISP_TRANSIT_IF="${ISP_TRANSIT_IF:-eth3}"
CUSTA_TRANSIT_IF="${CUSTA_TRANSIT_IF:-eth4}"
CUSTB_TRANSIT_IF="${CUSTB_TRANSIT_IF:-eth5}"
REMOTE_NAT_WAN_IP="${REMOTE_NAT_WAN_IP:-198.51.100.2}"
REMOTE_LAN_GW_IP="${REMOTE_LAN_GW_IP:-172.16.10.1}"
LAN_IF="${LAN_IF:-eth1}"

ENV_KEYS=(
  ROLE WAN_IF
  CLOUD_GW_IP HQ_TRANSIT_GW_IP ISP_TRANSIT_GW_IP CUSTA_TRANSIT_GW_IP CUSTB_TRANSIT_GW_IP NETBIRD_SERVER_IP
  MANGO_ADMIN_HOST MANGO_PORTAL_HOST
  CLOUD_IF HQ_TRANSIT_IF ISP_TRANSIT_IF CUSTA_TRANSIT_IF CUSTB_TRANSIT_IF
  REMOTE_NAT_WAN_IP REMOTE_LAN_GW_IP LAN_IF
)

run_in_target() {
  local key
  if [[ -n "${CONTAINER}" ]]; then
    command -v docker >/dev/null 2>&1 || { echo "ERROR: docker not found on PATH." >&2; exit 1; }
    local args=()
    for key in "${ENV_KEYS[@]}"; do
      args+=(-e "${key}=${!key:-}")
    done
    docker exec -i "${args[@]}" "${CONTAINER}" sh -s
  else
    for key in "${ENV_KEYS[@]}"; do
      export "${key}=${!key}"
    done
    sh -s
  fi
}

run_in_target <<'INNER_SCRIPT'
set -eu

ROLE="${ROLE:?ROLE is required}"
WAN_IF="${WAN_IF:-eth0}"

if ! command -v ip >/dev/null 2>&1; then
  echo "ERROR: 'ip' (iproute2/busybox) is required but not available." >&2
  exit 1
fi

enable_forwarding() {
  echo "==> Enabling IPv4 forwarding"
  if ! sysctl -w net.ipv4.ip_forward=1 >/dev/null 2>&1; then
    echo 1 > /proc/sys/net/ipv4/ip_forward 2>/dev/null || true
  fi
  if [ "$(cat /proc/sys/net/ipv4/ip_forward 2>/dev/null || echo 1)" != "1" ]; then
    echo "WARN: net.ipv4.ip_forward is not enabled; enable it via the VM/hypervisor or a privileged container." >&2
  fi
  mkdir -p /etc/sysctl.d
  printf 'net.ipv4.ip_forward=1\n' > /etc/sysctl.d/99-mango-gw.conf
}

# Point /etc/resolv.conf at the upstream gateway so a freshly started Alpine
# container can resolve DNS for package installs. Must run BEFORE any 'apk add'.
ensure_resolv_conf() {
  ns="$1"
  [ -n "${ns}" ] || return 0
  echo "==> Writing 'nameserver ${ns}' to /etc/resolv.conf (fresh-container DNS before apk add)"
  if printf 'nameserver %s\n' "${ns}" > /etc/resolv.conf 2>/dev/null; then
    return 0
  fi
  # Some images mount /etc/resolv.conf read-only; replace it with a writable file.
  rm -f /etc/resolv.conf 2>/dev/null || true
  printf 'nameserver %s\n' "${ns}" > /etc/resolv.conf 2>/dev/null \
    || echo "WARN: could not update /etc/resolv.conf; package installs may fail DNS." >&2
}

ensure_dnsmasq_iptables() {
  if ! command -v dnsmasq >/dev/null 2>&1 || ! command -v iptables >/dev/null 2>&1; then
    echo "==> Installing dnsmasq + iptables (WAN must be reachable)"
    apk add --no-cache dnsmasq iptables
  fi
}

ensure_masquerade() {
  echo "==> Ensuring NAT MASQUERADE on ${WAN_IF}"
  iptables -t nat -C POSTROUTING -o "${WAN_IF}" -j MASQUERADE 2>/dev/null \
    || iptables -t nat -A POSTROUTING -o "${WAN_IF}" -j MASQUERADE
}

ensure_dnsmasq_confdir() {
  # Alpine's dnsmasq package ships /etc/dnsmasq.conf without a conf-dir include;
  # make sure our drop-in directory is loaded.
  if [ ! -f /etc/dnsmasq.conf ] || ! grep -q '^conf-dir=/etc/dnsmasq.d' /etc/dnsmasq.conf; then
    printf 'conf-dir=/etc/dnsmasq.d/,*.conf\n' >> /etc/dnsmasq.conf
  fi
}

restart_dnsmasq() {
  echo "==> (Re)starting dnsmasq"
  if command -v rc-service >/dev/null 2>&1; then
    rc-service dnsmasq restart || rc-service dnsmasq start
  elif command -v systemctl >/dev/null 2>&1; then
    systemctl restart dnsmasq || systemctl start dnsmasq
  else
    pkill -x dnsmasq 2>/dev/null || true
    dnsmasq
  fi
}

request_wan_dhcp() {
  ip link set "${WAN_IF}" up
  if ip -o -4 addr show dev "${WAN_IF}" 2>/dev/null | grep -q .; then
    echo "==> ${WAN_IF} already has an IPv4 address (DHCP)"
    return 0
  fi
  echo "==> Requesting a DHCP lease on ${WAN_IF} (NAT1 uplink)"
  if command -v udhcpc >/dev/null 2>&1; then
    udhcpc -i "${WAN_IF}" -q -n -t 5 -T 3 || true
  elif command -v dhclient >/dev/null 2>&1; then
    dhclient "${WAN_IF}" || true
  else
    echo "WARN: no DHCP client (udhcpc/dhclient) found; ${WAN_IF} needs an address from NAT1." >&2
  fi
}

if [ "${ROLE}" = "wan-core" ]; then
  CLOUD_GW_IP="${CLOUD_GW_IP:-192.168.50.1}"
  HQ_TRANSIT_GW_IP="${HQ_TRANSIT_GW_IP:-192.168.60.1}"
  ISP_TRANSIT_GW_IP="${ISP_TRANSIT_GW_IP:-198.51.100.1}"
  CUSTA_TRANSIT_GW_IP="${CUSTA_TRANSIT_GW_IP:-192.168.61.1}"
  CUSTB_TRANSIT_GW_IP="${CUSTB_TRANSIT_GW_IP:-192.168.62.1}"
  NETBIRD_SERVER_IP="${NETBIRD_SERVER_IP:-192.168.50.10}"
  MANGO_ADMIN_HOST="${MANGO_ADMIN_HOST:-admin.mango.local}"
  MANGO_PORTAL_HOST="${MANGO_PORTAL_HOST:-portal.mango.local}"
  CLOUD_IF="${CLOUD_IF:-eth1}"
  HQ_TRANSIT_IF="${HQ_TRANSIT_IF:-eth2}"
  ISP_TRANSIT_IF="${ISP_TRANSIT_IF:-eth3}"
  CUSTA_TRANSIT_IF="${CUSTA_TRANSIT_IF:-eth4}"
  CUSTB_TRANSIT_IF="${CUSTB_TRANSIT_IF:-eth5}"
  CLOUD_PREFIX="${CLOUD_GW_IP%.*}"

  echo "==> [WAN-Core-GW] WAN ${WAN_IF} (DHCP)  cloud ${CLOUD_IF}=${CLOUD_GW_IP}/24  hq ${HQ_TRANSIT_IF}=${HQ_TRANSIT_GW_IP}/24  isp ${ISP_TRANSIT_IF}=${ISP_TRANSIT_GW_IP}/24  custa ${CUSTA_TRANSIT_IF}=${CUSTA_TRANSIT_GW_IP}/24  custb ${CUSTB_TRANSIT_IF}=${CUSTB_TRANSIT_GW_IP}/24"
  request_wan_dhcp
  ip link set "${CLOUD_IF}" up
  ip addr replace "${CLOUD_GW_IP}/24" dev "${CLOUD_IF}"
  ip link set "${HQ_TRANSIT_IF}" up
  ip addr replace "${HQ_TRANSIT_GW_IP}/24" dev "${HQ_TRANSIT_IF}"
  ip link set "${ISP_TRANSIT_IF}" up
  ip addr replace "${ISP_TRANSIT_GW_IP}/24" dev "${ISP_TRANSIT_IF}"
  ip link set "${CUSTA_TRANSIT_IF}" up
  ip addr replace "${CUSTA_TRANSIT_GW_IP}/24" dev "${CUSTA_TRANSIT_IF}"
  ip link set "${CUSTB_TRANSIT_IF}" up
  ip addr replace "${CUSTB_TRANSIT_GW_IP}/24" dev "${CUSTB_TRANSIT_IF}"

  # Guardrail: 10.10.0.0/16 is reachable only through the Routing-Peer overlay,
  # so the WAN-Core-GW must never hold a route for it.
  if ip route show 10.10.0.0/16 2>/dev/null | grep -q .; then
    echo "==> Removing stray 10.10.0.0/16 route(s) (must route via Routing-Peer only)"
    while ip route del 10.10.0.0/16 2>/dev/null; do :; done
  fi

  enable_forwarding
  ensure_dnsmasq_iptables
  ensure_masquerade

  echo "==> Writing /etc/dnsmasq.d/mango-lab.conf"
  mkdir -p /etc/dnsmasq.d
  cat > /etc/dnsmasq.d/mango-lab.conf <<DNSMASQ
interface=${CLOUD_IF}
interface=${HQ_TRANSIT_IF}
interface=${ISP_TRANSIT_IF}
interface=${CUSTA_TRANSIT_IF}
interface=${CUSTB_TRANSIT_IF}
bind-interfaces
dhcp-range=${CLOUD_PREFIX}.100,${CLOUD_PREFIX}.200,255.255.255.0,12h
dhcp-option=option:router,${CLOUD_GW_IP}
dhcp-option=option:dns-server,${CLOUD_GW_IP}
address=/mango.local/${NETBIRD_SERVER_IP}
host-record=${MANGO_ADMIN_HOST},${NETBIRD_SERVER_IP}
host-record=${MANGO_PORTAL_HOST},${NETBIRD_SERVER_IP}
DNSMASQ

  ensure_dnsmasq_confdir
  dnsmasq --test
  restart_dnsmasq
  echo "OK: WAN-Core-GW configured (cloud ${CLOUD_GW_IP}/24, hq transit ${HQ_TRANSIT_GW_IP}/24, isp transit ${ISP_TRANSIT_GW_IP}/24, custa transit ${CUSTA_TRANSIT_GW_IP}/24, custb transit ${CUSTB_TRANSIT_GW_IP}/24, DNS/NAT up, no 10.10.0.0/16 route)."
else
  REMOTE_NAT_WAN_IP="${REMOTE_NAT_WAN_IP:-198.51.100.2}"
  ISP_TRANSIT_GW_IP="${ISP_TRANSIT_GW_IP:-198.51.100.1}"
  REMOTE_LAN_GW_IP="${REMOTE_LAN_GW_IP:-172.16.10.1}"
  LAN_IF="${LAN_IF:-eth1}"
  REMOTE_PREFIX="${REMOTE_LAN_GW_IP%.*}"

  echo "==> [Remote-NAT-GW] WAN ${WAN_IF}=${REMOTE_NAT_WAN_IP}/24 via ${ISP_TRANSIT_GW_IP}  LAN ${LAN_IF}=${REMOTE_LAN_GW_IP}/24"
  ip link set "${WAN_IF}" up
  ip addr replace "${REMOTE_NAT_WAN_IP}/24" dev "${WAN_IF}"
  ip route replace default via "${ISP_TRANSIT_GW_IP}" dev "${WAN_IF}"
  ip link set "${LAN_IF}" up
  ip addr replace "${REMOTE_LAN_GW_IP}/24" dev "${LAN_IF}"

  # Fresh-container DNS: the WAN uplink points at the WAN-Core-GW, so write its
  # nameserver before apk add (dnsmasq/iptables) or DNS resolution fails.
  ensure_resolv_conf "${ISP_TRANSIT_GW_IP}"

  enable_forwarding
  ensure_dnsmasq_iptables
  ensure_masquerade

  echo "==> Writing /etc/dnsmasq.d/mango-lab.conf"
  mkdir -p /etc/dnsmasq.d
  cat > /etc/dnsmasq.d/mango-lab.conf <<DNSMASQ
interface=${LAN_IF}
bind-interfaces
dhcp-range=${REMOTE_PREFIX}.100,${REMOTE_PREFIX}.200,255.255.255.0,12h
dhcp-option=option:router,${REMOTE_LAN_GW_IP}
dhcp-option=option:dns-server,${REMOTE_LAN_GW_IP}
no-resolv
server=${ISP_TRANSIT_GW_IP}
DNSMASQ

  ensure_dnsmasq_confdir
  dnsmasq --test
  restart_dnsmasq
  echo "OK: Remote-NAT-GW configured (WAN ${REMOTE_NAT_WAN_IP}/24 via ${ISP_TRANSIT_GW_IP}, LAN ${REMOTE_LAN_GW_IP}/24 with DHCP 100-200, DNS forwarder -> ${ISP_TRANSIT_GW_IP})."
fi
INNER_SCRIPT
