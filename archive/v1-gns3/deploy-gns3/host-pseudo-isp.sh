#!/usr/bin/env bash
set -euo pipefail

BRIDGE="${GNS3_ISP_BRIDGE:-virbr-gns3}"
TAP="${GNS3_ISP_TAP:-mango-inet0}"
NFT_COMMENT="mango-pseudo-isp"

usage() { echo "Usage: sudo $0 <up|down|status>" >&2; exit 2; }
require_root() { [[ $EUID -eq 0 ]] || { echo "Run as root (sudo $0 ...)" >&2; exit 1; }; }

iptables_rules_up() {
  local chain
  for chain in FORWARD DOCKER-USER; do
    iptables -S "$chain" >/dev/null 2>&1 || continue
    iptables -C "$chain" -i "$BRIDGE" -j ACCEPT 2>/dev/null || iptables -I "$chain" 1 -i "$BRIDGE" -j ACCEPT
    iptables -C "$chain" -o "$BRIDGE" -m conntrack --ctstate RELATED,ESTABLISHED -j ACCEPT 2>/dev/null || iptables -I "$chain" 2 -o "$BRIDGE" -m conntrack --ctstate RELATED,ESTABLISHED -j ACCEPT
  done
  if iptables -S LIBVIRT_FWO >/dev/null 2>&1; then
    iptables -C LIBVIRT_FWO -i "$BRIDGE" -j ACCEPT 2>/dev/null || iptables -I LIBVIRT_FWO 1 -i "$BRIDGE" -j ACCEPT
  fi
  if iptables -S LIBVIRT_FWI >/dev/null 2>&1; then
    iptables -C LIBVIRT_FWI -o "$BRIDGE" -m conntrack --ctstate RELATED,ESTABLISHED -j ACCEPT 2>/dev/null || iptables -I LIBVIRT_FWI 1 -o "$BRIDGE" -m conntrack --ctstate RELATED,ESTABLISHED -j ACCEPT
  fi
}

iptables_rules_down() {
  local chain
  for chain in DOCKER-USER FORWARD LIBVIRT_FWO; do
    while iptables -C "$chain" -i "$BRIDGE" -j ACCEPT 2>/dev/null; do iptables -D "$chain" -i "$BRIDGE" -j ACCEPT; done
  done
  for chain in DOCKER-USER FORWARD LIBVIRT_FWI; do
    while iptables -C "$chain" -o "$BRIDGE" -m conntrack --ctstate RELATED,ESTABLISHED -j ACCEPT 2>/dev/null; do iptables -D "$chain" -o "$BRIDGE" -m conntrack --ctstate RELATED,ESTABLISHED -j ACCEPT; done
  done
}

libvirt_nft_forward_chains() {
  local fam="$1"
  nft list table "$fam" libvirt_network 2>/dev/null | awk '
    /^[[:space:]]*chain[[:space:]]+/ { chain=$2 }
    /hook[[:space:]]+forward/ && chain != "" { print chain; chain="" }
  '
}

libvirt_nft_rules_down() {
  local fam chain handle
  for fam in ip inet; do
    nft list table "$fam" libvirt_network >/dev/null 2>&1 || continue
    while IFS= read -r chain; do
      [[ -n "$chain" ]] || continue
      while IFS= read -r handle; do
        [[ -n "$handle" ]] || continue
        nft delete rule "$fam" libvirt_network "$chain" handle "$handle" 2>/dev/null || true
      done < <(nft -a list chain "$fam" libvirt_network "$chain" 2>/dev/null | awk -v c="$NFT_COMMENT" 'index($0, c) > 0 && /# handle [0-9]+/ { print $NF }')
    done < <(libvirt_nft_forward_chains "$fam")
  done
}

libvirt_nft_rules_up() {
  libvirt_nft_rules_down
  local fam chain
  for fam in ip inet; do
    nft list table "$fam" libvirt_network >/dev/null 2>&1 || continue
    while IFS= read -r chain; do
      [[ -n "$chain" ]] || continue
      nft insert rule "$fam" libvirt_network "$chain" oifname "$BRIDGE" ct state established,related accept comment "\"$NFT_COMMENT\""
      nft insert rule "$fam" libvirt_network "$chain" iifname "$BRIDGE" accept comment "\"$NFT_COMMENT\""
    done < <(libvirt_nft_forward_chains "$fam")
  done
}

up() {
  ip link show dev "$BRIDGE" >/dev/null || { echo "Bridge does not exist: $BRIDGE" >&2; exit 1; }
  ip link set dev "$BRIDGE" up
  ip addr replace 203.0.113.1/24 dev "$BRIDGE"
  if ! ip link show dev "$TAP" >/dev/null 2>&1; then ip tuntap add dev "$TAP" mode tap; fi
  ip link set dev "$TAP" master "$BRIDGE"
  ip link set dev "$TAP" up
  sysctl -w net.ipv4.ip_forward=1 >/dev/null
  iptables_rules_up
  libvirt_nft_rules_up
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
  iptables_rules_down
  libvirt_nft_rules_down
  nft delete table inet mango_pseudo_isp 2>/dev/null || true
  ip addr del 203.0.113.1/24 dev "$BRIDGE" 2>/dev/null || true
  ip link del dev "$TAP" 2>/dev/null || true
}

status() {
  echo "bridge: $BRIDGE"; ip -4 addr show dev "$BRIDGE" 2>/dev/null || true
  echo "tap: $TAP"; ip -details link show dev "$TAP" 2>/dev/null || true
  echo "ip_forward: $(sysctl -n net.ipv4.ip_forward 2>/dev/null || echo unavailable)"
  if [[ $EUID -ne 0 ]]; then
    echo "note: run with sudo to inspect nftables/iptables firewall rules"
  else
    nft list table inet mango_pseudo_isp 2>/dev/null || echo "nft table: absent"
    for fam in ip inet; do
      nft -a list table "$fam" libvirt_network 2>/dev/null | grep -F "$NFT_COMMENT" || true
    done
    for chain in FORWARD DOCKER-USER LIBVIRT_FWO LIBVIRT_FWI; do
      iptables -S "$chain" 2>/dev/null | grep -- "-i $BRIDGE\|-o $BRIDGE" || true
    done
  fi
  for host in 203.0.113.10 203.0.113.21 203.0.113.22; do
    ping -c1 -W1 "$host" >/dev/null 2>&1 && echo "ping $host: ok" || echo "ping $host: failed"
  done
}

case "${1:-}" in
  up) require_root; up ;; down) require_root; down ;; status) status ;; *) usage ;;
esac
