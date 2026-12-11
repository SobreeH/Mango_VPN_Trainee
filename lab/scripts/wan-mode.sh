#!/usr/bin/env bash
# Toggle the Alpine-GW WAN cut-off for the MANGO Phase 2 GNS3 lab.
#
# 'off' air-gaps the lab (Drop -> WAN egress from the LAN), while LAN
# (192.168.50.0/24) and Alpine-GW local DNS (192.168.50.1:53) keep working.
# 'on' restores normal NAT egress.
#
# Usage:
#   lab/scripts/wan-mode.sh <on|off|status> [--container <alpine_gw_container>]
#
# Run directly inside Alpine-GW, or from the Linux host against a Docker
# container with --container <id|name>.
#
# Environment overrides:
#   WAN_IF   uplink interface (default eth0)
#   LAN_IF   LAN interface     (default eth1)
#
# Security: reversible, idempotent iptables manipulation only.
set -euo pipefail

usage() {
  cat <<'EOF'
Usage: wan-mode.sh <on|off|status> [--container <alpine_gw_container>]

  off      Block Switch1 -> WAN egress (LAN + local DNS stay reachable).
  on       Remove the WAN cut-off so NAT egress works again.
  status   Print 'WAN_MODE=off (air-gapped)' or 'WAN_MODE=on (online)'.

Run directly inside Alpine-GW, or on the Linux host with
--container <alpine_gw_container> to drive a Docker container.

Environment overrides:
  WAN_IF   uplink interface (default eth0)
  LAN_IF   LAN interface     (default eth1)

Options:
  -h, --help   Show this help and exit.
EOF
}

MODE=""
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
    on|off|status)
      if [[ -n "${MODE}" ]]; then
        echo "ERROR: mode already set to '${MODE}'." >&2
        exit 1
      fi
      MODE="$1"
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

if [[ -z "${MODE}" ]]; then
  echo "ERROR: missing <on|off|status>." >&2
  usage >&2
  exit 1
fi

if [[ -z "${CONTAINER}" && "${IN_GUEST}" -ne 1 && ! -f /.dockerenv ]]; then
  echo "ERROR: refusing to modify host firewall; pass --container <alpine-gw-container> from the host (or --in-guest inside Alpine-GW)." >&2
  exit 1
fi

WAN_IF="${WAN_IF:-eth0}"
LAN_IF="${LAN_IF:-eth1}"

run_in_target() {
  if [[ -n "${CONTAINER}" ]]; then
    command -v docker >/dev/null 2>&1 || { echo "ERROR: docker not found on PATH." >&2; exit 1; }
    docker exec -i \
      -e "WAN_MODE=${MODE}" \
      -e "WAN_IF=${WAN_IF}" \
      -e "LAN_IF=${LAN_IF}" \
      "${CONTAINER}" sh -s
  else
    WAN_MODE="${MODE}" \
    WAN_IF="${WAN_IF}" \
    LAN_IF="${LAN_IF}" \
    sh -s
  fi
}

run_in_target <<'INNER_SCRIPT'
set -eu

MODE="${WAN_MODE:?WAN_MODE is required}"
WAN_IF="${WAN_IF:-eth0}"
LAN_IF="${LAN_IF:-eth1}"

COMMENT="MANGO_WAN_CUTOFF"
CHAIN="MANGO_WAN_CUTOFF"

if ! command -v iptables >/dev/null 2>&1; then
  echo "ERROR: iptables is required but not available." >&2
  exit 1
fi

has_comment_rule() {
  iptables -C FORWARD -i "${LAN_IF}" -o "${WAN_IF}" \
    -m comment --comment "${COMMENT}" -j REJECT 2>/dev/null
}

has_chain_jump() {
  iptables -C FORWARD -i "${LAN_IF}" -o "${WAN_IF}" -j "${CHAIN}" 2>/dev/null
}

cutoff_off() {
  if has_comment_rule; then
    echo "OK (exists): WAN cut-off rule already present."
    return 0
  fi
  # Preferred: tagged comment rule for unambiguous idempotency.
  if iptables -I FORWARD 1 -i "${LAN_IF}" -o "${WAN_IF}" \
    -m comment --comment "${COMMENT}" -j REJECT 2>/dev/null; then
    echo "OK (off): WAN cut-off active (comment '${COMMENT}')."
    return 0
  fi
  # Fallback when the xt_comment module is unavailable.
  echo "WARN: xt_comment unavailable; using dedicated ${CHAIN} chain fallback." >&2
  iptables -N "${CHAIN}" 2>/dev/null || true
  iptables -F "${CHAIN}"
  iptables -A "${CHAIN}" -i "${LAN_IF}" -o "${WAN_IF}" -j REJECT
  if ! has_chain_jump; then
    iptables -I FORWARD 1 -i "${LAN_IF}" -o "${WAN_IF}" -j "${CHAIN}"
  fi
  echo "OK (off): WAN cut-off active (chain '${CHAIN}')."
}

cutoff_on() {
  removed=0
  while iptables -D FORWARD -i "${LAN_IF}" -o "${WAN_IF}" \
    -m comment --comment "${COMMENT}" -j REJECT 2>/dev/null; do
    removed=1
  done
  while iptables -D FORWARD -i "${LAN_IF}" -o "${WAN_IF}" -j "${CHAIN}" 2>/dev/null; do
    removed=1
  done
  iptables -F "${CHAIN}" 2>/dev/null || true
  iptables -X "${CHAIN}" 2>/dev/null || true
  if [ "${removed}" -eq 1 ]; then
    echo "OK (on): WAN cut-off removed; NAT egress restored."
  else
    echo "OK (on): WAN cut-off was not present."
  fi
}

case "${MODE}" in
  off)
    cutoff_off
    ;;
  on)
    cutoff_on
    ;;
  status)
    if has_comment_rule || has_chain_jump; then
      echo "WAN_MODE=off (air-gapped)"
    else
      echo "WAN_MODE=on (online)"
    fi
    ;;
  *)
    echo "ERROR: unknown mode '${MODE}'." >&2
    exit 1
    ;;
esac
INNER_SCRIPT
