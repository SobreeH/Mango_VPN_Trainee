#!/usr/bin/env bash
# Configure the Alpine-GW DNS/NAT router for the MANGO Phase 2 GNS3 lab.
#
# Covers (see docs/adr/0004-phase2-gns3-lab-architecture.md):
#   * ${LAN_IF:-eth1} assigned ${ALPINE_GW_IP:-192.168.50.1}/24
#   * persistent net.ipv4.ip_forward=1
#   * idempotent NAT MASQUERADE on ${WAN_IF:-eth0}
#   * dnsmasq + iptables installed on demand (WAN must be reachable)
#   * /etc/dnsmasq.d/mango-lab.conf (DHCP reservations + *.mango.local DNS)
#   * clean dnsmasq (re)start
#
# Usage:
#   lab/scripts/configure-alpine-gw.sh [--container <docker_container_id_or_name>]
#
# Run it directly inside Alpine-GW, or from the Linux host against a Docker
# container with --container <id|name> (equivalent to 'docker exec -i <id> sh -s').
#
# Environment overrides:
#   ALPINE_GW_IP   LAN gateway address   (default 192.168.50.1)
#   WAN_IF         WAN/uplink interface  (default eth0)
#   LAN_IF         LAN interface         (default eth1)
#
# Security: purely local lab networking; never writes secrets.
set -euo pipefail

usage() {
  cat <<'EOF'
Usage: configure-alpine-gw.sh [--container <docker_container_id_or_name>]

Configures the Alpine-GW DNS/NAT router for the MANGO Phase 2 GNS3 lab:
  * assigns ${ALPINE_GW_IP:-192.168.50.1}/24 to ${LAN_IF:-eth1}
  * enables net.ipv4.ip_forward=1 (runtime + /etc/sysctl.d)
  * ensures a POSTROUTING MASQUERADE rule on ${WAN_IF:-eth0}
  * installs dnsmasq + iptables (requires WAN) when missing
  * writes /etc/dnsmasq.d/mango-lab.conf and cleanly (re)starts dnsmasq

Run directly inside Alpine-GW, or on the Linux host with
--container <docker_container_id_or_name> to drive a Docker container.

Environment overrides:
  ALPINE_GW_IP   LAN gateway address   (default 192.168.50.1)
  WAN_IF         WAN/uplink interface  (default eth0)
  LAN_IF         LAN interface         (default eth1)

Options:
  -h, --help     Show this help and exit.
EOF
}

CONTAINER=""
IN_GUEST=0
while [[ $# -gt 0 ]]; do
  case "$1" in
    -h|--help)
      usage
      exit 0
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

if [[ -z "${CONTAINER}" && "${IN_GUEST}" -ne 1 && ! -f /.dockerenv ]]; then
  echo "ERROR: refusing to modify host network interfaces; pass --container <alpine-gw-container> from the host (or --in-guest inside Alpine-GW)." >&2
  exit 1
fi

ALPINE_GW_IP="${ALPINE_GW_IP:-192.168.50.1}"
NETBIRD_SERVER_IP="${NETBIRD_SERVER_IP:-192.168.50.10}"
ROUTING_PEER_LAN_IP="${ROUTING_PEER_LAN_IP:-192.168.50.20}"
WAN_IF="${WAN_IF:-eth0}"
LAN_IF="${LAN_IF:-eth1}"

run_in_target() {
  if [[ -n "${CONTAINER}" ]]; then
    command -v docker >/dev/null 2>&1 || { echo "ERROR: docker not found on PATH." >&2; exit 1; }
    docker exec -i \
      -e "ALPINE_GW_IP=${ALPINE_GW_IP}" \
      -e "NETBIRD_SERVER_IP=${NETBIRD_SERVER_IP}" \
      -e "ROUTING_PEER_LAN_IP=${ROUTING_PEER_LAN_IP}" \
      -e "WAN_IF=${WAN_IF}" \
      -e "LAN_IF=${LAN_IF}" \
      "${CONTAINER}" sh -s
  else
    ALPINE_GW_IP="${ALPINE_GW_IP}" \
    NETBIRD_SERVER_IP="${NETBIRD_SERVER_IP}" \
    ROUTING_PEER_LAN_IP="${ROUTING_PEER_LAN_IP}" \
    WAN_IF="${WAN_IF}" \
    LAN_IF="${LAN_IF}" \
    sh -s
  fi
}

run_in_target <<'INNER_SCRIPT'
set -eu

ALPINE_GW_IP="${ALPINE_GW_IP:-192.168.50.1}"
SUBNET_PREFIX="${ALPINE_GW_IP%.*}"
NETBIRD_SERVER_IP="${NETBIRD_SERVER_IP:-${SUBNET_PREFIX}.10}"
ROUTING_PEER_LAN_IP="${ROUTING_PEER_LAN_IP:-${SUBNET_PREFIX}.20}"
WAN_IF="${WAN_IF:-eth0}"
LAN_IF="${LAN_IF:-eth1}"

if ! command -v ip >/dev/null 2>&1; then
  echo "ERROR: 'ip' (iproute2/busybox) is required but not available." >&2
  exit 1
fi

echo "==> [Alpine-GW] LAN ${LAN_IF}=${ALPINE_GW_IP}/24  WAN ${WAN_IF}"
ip link set "${LAN_IF}" up
ip addr replace "${ALPINE_GW_IP}/24" dev "${LAN_IF}"

echo "==> Enabling IPv4 forwarding"
if ! sysctl -w net.ipv4.ip_forward=1 >/dev/null 2>&1; then
  echo 1 > /proc/sys/net/ipv4/ip_forward 2>/dev/null || true
fi
if [ "$(cat /proc/sys/net/ipv4/ip_forward 2>/dev/null || echo 1)" != "1" ]; then
  echo "WARN: net.ipv4.ip_forward is not enabled; enable it via the VM/hypervisor or a privileged container." >&2
fi
mkdir -p /etc/sysctl.d
printf 'net.ipv4.ip_forward=1\n' > /etc/sysctl.d/99-mango-gw.conf

if ! command -v dnsmasq >/dev/null 2>&1 || ! command -v iptables >/dev/null 2>&1; then
  echo "==> Installing dnsmasq + iptables (WAN must be reachable)"
  apk add --no-cache dnsmasq iptables
fi

echo "==> Ensuring NAT MASQUERADE on ${WAN_IF}"
iptables -t nat -C POSTROUTING -o "${WAN_IF}" -j MASQUERADE 2>/dev/null \
  || iptables -t nat -A POSTROUTING -o "${WAN_IF}" -j MASQUERADE

echo "==> Writing /etc/dnsmasq.d/mango-lab.conf"
mkdir -p /etc/dnsmasq.d
cat > /etc/dnsmasq.d/mango-lab.conf <<DNSMASQ
interface=${LAN_IF}
bind-interfaces
dhcp-range=${SUBNET_PREFIX}.100,${SUBNET_PREFIX}.200,255.255.255.0,12h
dhcp-option=option:router,${ALPINE_GW_IP}
dhcp-option=option:dns-server,${ALPINE_GW_IP}
dhcp-host=0c:0a:7b:c2:00:00,netbird-server,${NETBIRD_SERVER_IP},infinite
dhcp-host=0c:d1:21:88:00:00,routing-peer,${ROUTING_PEER_LAN_IP},infinite
address=/mango.local/${NETBIRD_SERVER_IP}
host-record=admin.mango.local,${NETBIRD_SERVER_IP}
host-record=portal.mango.local,${NETBIRD_SERVER_IP}
host-record=netbird-server.lab,${NETBIRD_SERVER_IP}
host-record=routing-peer.lab,${ROUTING_PEER_LAN_IP}
DNSMASQ

# Alpine's dnsmasq package ships /etc/dnsmasq.conf without a conf-dir include;
# make sure our drop-in directory is loaded.
if [ ! -f /etc/dnsmasq.conf ] || ! grep -q '^conf-dir=/etc/dnsmasq.d' /etc/dnsmasq.conf; then
  printf 'conf-dir=/etc/dnsmasq.d/,*.conf\n' >> /etc/dnsmasq.conf
fi

dnsmasq --test

echo "==> (Re)starting dnsmasq"
if command -v rc-service >/dev/null 2>&1; then
  rc-service dnsmasq restart || rc-service dnsmasq start
elif command -v systemctl >/dev/null 2>&1; then
  systemctl restart dnsmasq || systemctl start dnsmasq
else
  pkill -x dnsmasq 2>/dev/null || true
  dnsmasq
fi

echo "OK: Alpine-GW configured (LAN ${ALPINE_GW_IP}/24 on ${LAN_IF}, DNS/NAT up)."
INNER_SCRIPT
