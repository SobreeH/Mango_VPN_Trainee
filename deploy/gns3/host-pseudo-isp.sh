#!/usr/bin/env bash
set -euo pipefail

BRIDGE="${GNS3_ISP_BRIDGE:-virbr-gns3}"
TAP="${GNS3_ISP_TAP:-mango-inet0}"

usage() { echo "Usage: sudo $0 <up|down|status>" >&2; exit 2; }
require_root() { [[ $EUID -eq 0 ]] || { echo "Run as root (sudo $0 ...)" >&2; exit 1; }; }

up() {
  ip link show dev "$BRIDGE" >/dev/null || { echo "Bridge does not exist: $BRIDGE" >&2; exit 1; }
  ip link set dev "$BRIDGE" up
  ip addr replace 203.0.113.1/24 dev "$BRIDGE"
  if ! ip link show dev "$TAP" >/dev/null 2>&1; then ip tuntap add dev "$TAP" mode tap; fi
  ip link set dev "$TAP" master "$BRIDGE"
  ip link set dev "$TAP" up
  sysctl -w net.ipv4.ip_forward=1 >/dev/null
  local egress
  egress="$(ip -4 route show default | awk '{for(i=1;i<=NF;i++) if($i=="dev"){print $(i+1); exit}}')"
  if [[ -n "$egress" && "$egress" != "$BRIDGE" ]]; then
    nft delete table inet mango_pseudo_isp 2>/dev/null || true
    nft -f - <<NFT
table inet mango_pseudo_isp {
  chain forward {
    type filter hook forward priority 0; policy accept;
    iifname "$BRIDGE" accept
    oifname "$BRIDGE" ct state established,related accept
  }
  chain postrouting {
    type nat hook postrouting priority srcnat; policy accept;
    ip saddr 203.0.113.0/24 oifname != "$BRIDGE" masquerade
  }
}
NFT
  fi
}

down() {
  nft delete table inet mango_pseudo_isp 2>/dev/null || true
  ip addr del 203.0.113.1/24 dev "$BRIDGE" 2>/dev/null || true
  ip link del dev "$TAP" 2>/dev/null || true
}

status() {
  echo "bridge: $BRIDGE"; ip -4 addr show dev "$BRIDGE" 2>/dev/null || true
  echo "tap: $TAP"; ip -details link show dev "$TAP" 2>/dev/null || true
  echo "ip_forward: $(sysctl -n net.ipv4.ip_forward 2>/dev/null || echo unavailable)"
  nft list table inet mango_pseudo_isp 2>/dev/null || echo "nft table: absent"
  for host in 203.0.113.10 203.0.113.21 203.0.113.22; do
    ping -c1 -W1 "$host" >/dev/null 2>&1 && echo "ping $host: ok" || echo "ping $host: failed"
  done
}

case "${1:-}" in
  up) require_root; up ;; down) require_root; down ;; status) status ;; *) usage ;;
esac
