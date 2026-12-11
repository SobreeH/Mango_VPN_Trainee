#!/usr/bin/env bash
# Bootstrap a headless Ubuntu 24.04 Routing-Peer VM in the MANGO Phase 2
# 5-zone WAN 'Mango-VPN-Lab' GNS3 topology
# (see docs/adr/0004-phase2-gns3-lab-architecture.md and lab/README.md).
#
# Each zone owns one Routing-Peer that forwards overlay traffic into its private
# LAN subnet. Select the site with --site hq|custa|custb (default hq):
#
#   hq     Mango HQ          transit 192.168.60.20/24 (gw/DNS 192.168.60.1)
#                            LAN 10.10.10.1/24  -> Corp-Target, Win10-Client, Admin-Browser
#   custa  Customer Branch A transit 192.168.61.20/24 (gw/DNS 192.168.61.1)
#                            LAN 10.10.20.1/24  -> Private-Target, CustA-Employee
#   custb  Customer Branch B transit 192.168.62.20/24 (gw/DNS 192.168.62.1)
#                            LAN 10.10.30.1/24  -> CustB-Target
#
# The Routing-Peer:
#   * transit NIC (default eth0)  SITE_IP/24, default gateway + DNS SITE_GW
#     on the WAN-Core-GW transit interface for that zone
#   * LAN NIC (default eth1)      SITE_LAN_GW (e.g. 10.10.10.1/24) toward the
#     zone's LAN switch
#
# Runs as root on the Routing-Peer VM and:
#   * configures the transit + LAN interfaces (netplan + immediate addresses)
#   * enables persistent net.ipv4.ip_forward=1
#   * installs the internal Root CA as a system trust anchor
#   * installs the official NetBird Linux client when missing
#   * enrolls via a NetBird Setup Key (NB_SETUP_KEY, never logged)
#   * optionally (--enable-lan-dhcp) serves DHCP 10.10.10.100-200 + DNS
#     forwarding on the HQ LAN so Win10-Client and Admin-Browser get addresses
#
# Usage:
#   sudo lab/scripts/bootstrap-routing-peer.sh --site hq \
#     --setup-key-file /run/mango/router-setup-key \
#     --management-url https://admin.mango.local:443
#
# Options:
#   --site <hq|custa|custb>   Zone to bootstrap (default hq).
#   --enable-lan-dhcp         Serve DHCP + DNS forwarding on the LAN interface
#                             (intended for the HQ LAN). Default off.
#   --setup-key-file <path>   File holding the Setup Key (required to enroll).
#   --ca-cert <path>          Local Root CA PEM (default /tmp/mango-root-ca.crt).
#   --ca-sha256 <hex>         Expected SHA-256 of the Root CA (verified).
#   --fetch-ca-insecure       Fetch the CA over TLS without verification; only
#                             allowed together with --ca-sha256 <hex>.
#   --management-url <url>    NetBird management URL
#                             (default https://admin.mango.local:443).
#   --transit-if <if>         Transit NIC toward WAN-Core-GW (default eth0).
#   --lan-if <if>             Site LAN switch NIC (auto-detected, default eth1).
#   -h, --help                Show this help and exit.
#
# Environment overrides (fall back to lab/.env defaults when set):
#   HQ_ROUTING_PEER_IP    HQ transit address          (default 192.168.60.20)
#   HQ_TRANSIT_GW_IP      WAN-Core-GW HQ gateway+DNS  (default 192.168.60.1)
#   HQ_SUBNET_GW          HQ LAN subnet gateway       (default 10.10.10.1/24)
#   CUSTA_ROUTING_PEER_IP CustA transit address       (default 192.168.61.20)
#   CUSTA_TRANSIT_GW_IP   WAN-Core-GW CustA gateway   (default 192.168.61.1)
#   CUSTA_SUBNET_GW       CustA LAN subnet gateway    (default 10.10.20.1/24)
#   CUSTB_ROUTING_PEER_IP CustB transit address       (default 192.168.62.20)
#   CUSTB_TRANSIT_GW_IP   WAN-Core-GW CustB gateway   (default 192.168.62.1)
#   CUSTB_SUBNET_GW       CustB LAN subnet gateway    (default 10.10.30.1/24)
#   Legacy aliases honoured for hq/custa: ROUTING_PEER_LAN_IP, CORP_TRANSIT_GW_IP,
#   CORP_SUBNET_GW, WEB_SUBNET_GW.
#
# Security: NB_SETUP_KEY and CA files are never echoed; the Setup Key is only
#          passed to 'netbird up' through the environment.
set -euo pipefail

usage() {
  cat <<'EOF'
Usage: sudo bootstrap-routing-peer.sh [options]

Bootstraps a MANGO Phase 2 Routing-Peer VM in the 5-zone Mango-VPN-Lab:
  * configures the transit NIC (SITE_IP/24, gateway/DNS SITE_GW)
  * configures the site LAN NIC (SITE_LAN_GW, e.g. 10.10.10.1/24)
  * enables persistent net.ipv4.ip_forward=1
  * installs the internal Root CA into the system trust store
  * installs the official NetBird Linux client when missing
  * enrolls with 'NB_SETUP_KEY=... netbird up --management-url <url>'
  * optionally serves DHCP + DNS forwarding on the LAN (--enable-lan-dhcp)

Options:
  --site <hq|custa|custb>   Zone to bootstrap (default hq).
  --enable-lan-dhcp         Serve DHCP 10.10.10.100-200 + DNS forwarding on the
                            LAN interface (intended for the HQ LAN). Default off.
  --setup-key-file <path>   File holding the NetBird Setup Key (required to enroll).
  --ca-cert <path>          Local Root CA PEM (default /tmp/mango-root-ca.crt).
  --ca-sha256 <hex>         Expected SHA-256 of the Root CA (verified when set).
  --fetch-ca-insecure       Fetch the CA over TLS without verification; only
                            allowed together with --ca-sha256 <hex>.
  --management-url <url>    NetBird management URL
                            (default https://admin.mango.local:443).
  --transit-if <if>         Transit NIC toward WAN-Core-GW (default eth0).
  --lan-if <if>             Site LAN switch NIC (auto-detected, default eth1).
  -h, --help                Show this help and exit.

Sites:
  hq     Mango HQ          transit 192.168.60.20/24, LAN 10.10.10.1/24
  custa  Customer Branch A transit 192.168.61.20/24, LAN 10.10.20.1/24
  custb  Customer Branch B transit 192.168.62.20/24, LAN 10.10.30.1/24

Environment overrides:
  HQ_ROUTING_PEER_IP / HQ_TRANSIT_GW_IP / HQ_SUBNET_GW
  CUSTA_ROUTING_PEER_IP / CUSTA_TRANSIT_GW_IP / CUSTA_SUBNET_GW
  CUSTB_ROUTING_PEER_IP / CUSTB_TRANSIT_GW_IP / CUSTB_SUBNET_GW
EOF
}

SETUP_KEY_FILE=""
CA_CERT_FILE="/tmp/mango-root-ca.crt"
CA_SHA256=""
FETCH_CA_INSECURE=0
MGMT_URL="https://admin.mango.local:443"
TRANSIT_IF=""
LAN_IF=""
SITE="hq"
ENABLE_LAN_DHCP=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    -h|--help)
      usage
      exit 0
      ;;
    --site)
      if [[ -z "${2:-}" ]]; then
        echo "ERROR: --site requires 'hq', 'custa', or 'custb'." >&2
        exit 1
      fi
      SITE="$2"
      shift 2
      ;;
    --enable-lan-dhcp)
      ENABLE_LAN_DHCP=1
      shift
      ;;
    --setup-key-file)
      if [[ -z "${2:-}" ]]; then
        echo "ERROR: --setup-key-file requires a path." >&2
        exit 1
      fi
      SETUP_KEY_FILE="$2"
      shift 2
      ;;
    --ca-cert)
      if [[ -z "${2:-}" ]]; then
        echo "ERROR: --ca-cert requires a path." >&2
        exit 1
      fi
      CA_CERT_FILE="$2"
      shift 2
      ;;
    --ca-sha256)
      if [[ -z "${2:-}" ]]; then
        echo "ERROR: --ca-sha256 requires a hex digest." >&2
        exit 1
      fi
      CA_SHA256="$2"
      shift 2
      ;;
    --fetch-ca-insecure)
      FETCH_CA_INSECURE=1
      shift
      ;;
    --management-url)
      if [[ -z "${2:-}" ]]; then
        echo "ERROR: --management-url requires a URL." >&2
        exit 1
      fi
      MGMT_URL="$2"
      shift 2
      ;;
    --transit-if)
      if [[ -z "${2:-}" ]]; then
        echo "ERROR: --transit-if requires an interface name." >&2
        exit 1
      fi
      TRANSIT_IF="$2"
      shift 2
      ;;
    --lan-if)
      if [[ -z "${2:-}" ]]; then
        echo "ERROR: --lan-if requires an interface name." >&2
        exit 1
      fi
      LAN_IF="$2"
      shift 2
      ;;
    *)
      echo "ERROR: unknown argument: $1" >&2
      usage >&2
      exit 1
      ;;
  esac
done

if [[ "${EUID:-$(id -u)}" -ne 0 ]]; then
  echo "ERROR: must run as root (use sudo)." >&2
  exit 1
fi

if [[ "${FETCH_CA_INSECURE}" -eq 1 && -z "${CA_SHA256}" ]]; then
  echo "ERROR: --fetch-ca-insecure requires --ca-sha256 <hex> so the fetched CA can be verified." >&2
  exit 1
fi

# Per-site addressing (overridable from the environment / lab/.env).
case "${SITE}" in
  hq)
    SITE_LABEL="Mango HQ"
    SITE_IP="${HQ_ROUTING_PEER_IP:-${ROUTING_PEER_LAN_IP:-192.168.60.20}}"
    SITE_GW="${HQ_TRANSIT_GW_IP:-${CORP_TRANSIT_GW_IP:-192.168.60.1}}"
    SITE_LAN_GW="${HQ_SUBNET_GW:-${CORP_SUBNET_GW:-10.10.10.1/24}}"
    ;;
  custa)
    SITE_LABEL="Customer Branch A"
    SITE_IP="${CUSTA_ROUTING_PEER_IP:-192.168.61.20}"
    SITE_GW="${CUSTA_TRANSIT_GW_IP:-192.168.61.1}"
    SITE_LAN_GW="${CUSTA_SUBNET_GW:-${WEB_SUBNET_GW:-10.10.20.1/24}}"
    ;;
  custb)
    SITE_LABEL="Customer Branch B"
    SITE_IP="${CUSTB_ROUTING_PEER_IP:-192.168.62.20}"
    SITE_GW="${CUSTB_TRANSIT_GW_IP:-192.168.62.1}"
    SITE_LAN_GW="${CUSTB_SUBNET_GW:-10.10.30.1/24}"
    ;;
  *)
    echo "ERROR: --site must be 'hq', 'custa', or 'custb' (got '${SITE}')." >&2
    exit 1
    ;;
esac

SITE_LAN_GW_IP="${SITE_LAN_GW%%/*}"
SITE_LAN_PREFIX="${SITE_LAN_GW_IP%.*}"

# Load the Setup Key up front so a missing or empty file fails before any
# system change. The value is only ever handed to 'netbird up' via its
# environment (never exported, never echoed).
if [[ -n "${SETUP_KEY_FILE}" ]]; then
  if [[ ! -f "${SETUP_KEY_FILE}" ]]; then
    echo "ERROR: setup key file not found: ${SETUP_KEY_FILE}" >&2
    exit 1
  fi
  NB_SETUP_KEY="$(tr -d '\r\n' < "${SETUP_KEY_FILE}")"
  if [[ -z "${NB_SETUP_KEY}" ]]; then
    echo "ERROR: setup key file '${SETUP_KEY_FILE}' is empty." >&2
    exit 1
  fi
fi

TRANSIT_IF="${TRANSIT_IF:-eth0}"
if ! ip link show "${TRANSIT_IF}" >/dev/null 2>&1; then
  echo "ERROR: transit interface '${TRANSIT_IF}' does not exist; pass --transit-if <if>." >&2
  exit 1
fi

detect_lan_if() {
  local iface
  for iface in $(ip -o link show 2>/dev/null | awk -F': ' '{print $2}' | sed 's/@.*//'); do
    [[ "${iface}" == "lo" ]] && continue
    [[ "${iface}" == "${TRANSIT_IF}" ]] && continue
    printf '%s\n' "${iface}"
    return 0
  done
  return 1
}

if [[ -z "${LAN_IF}" ]]; then
  if ip link show eth1 >/dev/null 2>&1; then
    LAN_IF="eth1"
  else
    LAN_IF="$(detect_lan_if || true)"
    if [[ -z "${LAN_IF}" ]]; then
      echo "ERROR: could not auto-detect the site LAN interface; pass --lan-if <if>." >&2
      exit 1
    fi
    echo "WARN: 'eth1' not found; auto-detected site LAN interface '${LAN_IF}'." >&2
  fi
fi

if ! ip link show "${LAN_IF}" >/dev/null 2>&1; then
  echo "ERROR: interface '${LAN_IF}' does not exist." >&2
  exit 1
fi

if [[ "${LAN_IF}" == "${TRANSIT_IF}" ]]; then
  echo "ERROR: transit interface and site LAN interface must differ (both '${LAN_IF}')." >&2
  exit 1
fi

echo "==> [Routing-Peer ${SITE_LABEL}] transit ${TRANSIT_IF}=${SITE_IP}/24 gw/DNS ${SITE_GW}  LAN ${LAN_IF}=${SITE_LAN_GW}"

# --- Root CA ------------------------------------------------------------------
if [[ "${FETCH_CA_INSECURE}" -eq 1 ]]; then
  CA_URL="${MGMT_URL%/}/downloads/mango-root-ca.crt"
  echo "==> Fetching Root CA from ${CA_URL} (TLS verification disabled; SHA-256 will be enforced)"
  curl -fsSL -k -o "${CA_CERT_FILE}" "${CA_URL}"
fi

if [[ ! -f "${CA_CERT_FILE}" ]]; then
  echo "ERROR: Root CA not found at '${CA_CERT_FILE}'." >&2
  echo "       Pass --ca-cert <path>, or --fetch-ca-insecure --ca-sha256 <hex>." >&2
  exit 1
fi

if [[ -n "${CA_SHA256}" ]]; then
  ACTUAL_SHA="$(sha256sum "${CA_CERT_FILE}" | awk '{print $1}')"
  if [[ "${ACTUAL_SHA,,}" != "${CA_SHA256,,}" ]]; then
    echo "ERROR: Root CA SHA-256 mismatch (expected ${CA_SHA256}, got ${ACTUAL_SHA})." >&2
    exit 1
  fi
  echo "OK: Root CA SHA-256 verified."
fi

echo "==> Installing Root CA into the system trust store"
install -d -m 0755 /usr/local/share/ca-certificates
install -m 0644 "${CA_CERT_FILE}" /usr/local/share/ca-certificates/mango-root-ca.crt
update-ca-certificates

# --- Transit + site LAN interfaces (persistent + immediate) ------------------
echo "==> Configuring ${TRANSIT_IF} (${SITE_IP}/24) and ${LAN_IF} (${SITE_LAN_GW})"
install -d -m 0755 /etc/netplan
cat > /etc/netplan/60-mango-routing-peer.yaml <<EOF
network:
  version: 2
  ethernets:
    ${TRANSIT_IF}:
      dhcp4: false
      dhcp6: false
      addresses:
        - ${SITE_IP}/24
      routes:
        - to: default
          via: ${SITE_GW}
      nameservers:
        addresses:
          - ${SITE_GW}
    ${LAN_IF}:
      dhcp4: false
      dhcp6: false
      addresses:
        - ${SITE_LAN_GW}
EOF
chmod 0600 /etc/netplan/60-mango-routing-peer.yaml

if command -v netplan >/dev/null 2>&1; then
  netplan apply || echo "WARN: 'netplan apply' failed; falling back to immediate addressing." >&2
fi

ip link set "${TRANSIT_IF}" up
ip addr replace "${SITE_IP}/24" dev "${TRANSIT_IF}"
ip route replace default via "${SITE_GW}" dev "${TRANSIT_IF}"

ip link set "${LAN_IF}" up
ip addr replace "${SITE_LAN_GW}" dev "${LAN_IF}"

# Resolve admin.mango.local / portal.mango.local through the WAN-Core-GW.
if command -v resolvectl >/dev/null 2>&1; then
  resolvectl dns "${TRANSIT_IF}" "${SITE_GW}" >/dev/null 2>&1 || true
  resolvectl domain "${TRANSIT_IF}" '~.' >/dev/null 2>&1 || true
elif [[ -e /etc/resolv.conf ]]; then
  printf 'nameserver %s\n' "${SITE_GW}" > /etc/resolv.conf 2>/dev/null || true
fi

# --- IPv4 forwarding ----------------------------------------------------------
echo "==> Enabling persistent IPv4 forwarding"
install -d -m 0755 /etc/sysctl.d
printf 'net.ipv4.ip_forward=1\n' > /etc/sysctl.d/99-mango-router.conf
sysctl --system >/dev/null 2>&1 || sysctl -w net.ipv4.ip_forward=1 >/dev/null 2>&1 || true
if [[ "$(cat /proc/sys/net/ipv4/ip_forward 2>/dev/null || echo 1)" != "1" ]]; then
  echo "WARN: net.ipv4.ip_forward is not enabled; the Routing Peer will not forward traffic." >&2
fi

# --- Optional LAN DHCP + DNS forwarding (e.g. HQ LAN) -------------------------
if [[ "${ENABLE_LAN_DHCP}" -eq 1 ]]; then
  echo "==> Enabling dnsmasq DHCP ${SITE_LAN_PREFIX}.100-200 + DNS forwarding on ${LAN_IF}"
  export DEBIAN_FRONTEND=noninteractive
  if ! command -v dnsmasq >/dev/null 2>&1; then
    apt-get update -y
    apt-get install -y dnsmasq
  fi
  install -d -m 0755 /etc/dnsmasq.d
  cat > /etc/dnsmasq.d/mango-lan.conf <<DNSMASQ
interface=${LAN_IF}
bind-interfaces
dhcp-range=${SITE_LAN_PREFIX}.100,${SITE_LAN_PREFIX}.200,255.255.255.0,12h
dhcp-option=option:router,${SITE_LAN_GW_IP}
dhcp-option=option:dns-server,${SITE_LAN_GW_IP}
no-resolv
server=${SITE_GW}
DNSMASQ
  # Ensure the drop-in directory is loaded by the package config.
  if [[ ! -f /etc/dnsmasq.conf ]] || ! grep -q '^conf-dir=/etc/dnsmasq.d' /etc/dnsmasq.conf; then
    printf 'conf-dir=/etc/dnsmasq.d/,*.conf\n' >> /etc/dnsmasq.conf
  fi
  dnsmasq --test
  if command -v systemctl >/dev/null 2>&1; then
    systemctl restart dnsmasq || systemctl start dnsmasq || true
    systemctl enable dnsmasq >/dev/null 2>&1 || true
  else
    pkill -x dnsmasq 2>/dev/null || true
    dnsmasq
  fi
fi

# --- NetBird client (GPG-signed APT repository, no curl | sh) -----------------
if ! command -v netbird >/dev/null 2>&1; then
  echo "==> Installing official NetBird Linux client via GPG-signed APT repository"
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -y
  apt-get install -y ca-certificates curl gnupg
  install -d -m 0755 /usr/share/keyrings
  curl -fsSL https://pkgs.netbird.io/debian/public.key \
    | gpg --dearmor --yes -o /usr/share/keyrings/netbird-archive-keyring.gpg
  chmod 0644 /usr/share/keyrings/netbird-archive-keyring.gpg
  echo 'deb [signed-by=/usr/share/keyrings/netbird-archive-keyring.gpg] https://pkgs.netbird.io/debian stable main' \
    > /etc/apt/sources.list.d/netbird.list
  apt-get update -y
  apt-get install -y netbird
fi

if ! command -v netbird >/dev/null 2>&1; then
  echo "ERROR: NetBird client installation did not succeed." >&2
  exit 1
fi

# --- Enrollment ---------------------------------------------------------------
if [[ -n "${SETUP_KEY_FILE}" ]]; then
  echo "==> Enrolling Routing Peer with management URL ${MGMT_URL} (setup key redacted)"
  NB_SETUP_KEY="${NB_SETUP_KEY}" netbird up --management-url "${MGMT_URL}"
  unset NB_SETUP_KEY
else
  echo "SKIP: no --setup-key-file supplied; skipping NetBird enrollment." >&2
fi

echo "OK: Routing-Peer [${SITE_LABEL}] bootstrap complete (transit ${SITE_IP}/24 via ${SITE_GW}, LAN ${SITE_LAN_GW})."
