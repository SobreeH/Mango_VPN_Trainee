#!/usr/bin/env bash
set -euo pipefail

for tool in xorriso qemu-img ssh-keygen; do
  command -v "$tool" >/dev/null || { echo "$tool is required" >&2; exit 1; }
done

QEMU_DIR="${HOME}/GNS3/images/QEMU"
SOURCE="${QEMU_DIR}/ubuntu-24.04-cloudimg-amd64.qcow2"
DISK="${QEMU_DIR}/mango-ubuntu-24.04-25g.qcow2"
LOCAL_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/.local"
KEY="${LOCAL_DIR}/lab_ed25519"
[[ -f "$SOURCE" ]] || { echo "Missing $SOURCE" >&2; exit 1; }

mkdir -p "$LOCAL_DIR" "$QEMU_DIR"
chmod 700 "$LOCAL_DIR"
if [[ ! -f "$KEY" ]]; then
  ssh-keygen -t ed25519 -N '' -f "$KEY" -C mango-gns3-lab >/dev/null
  chmod 600 "$KEY"
fi
if [[ ! -f "$DISK" ]]; then
  cp --reflink=auto "$SOURCE" "$DISK"
  qemu-img resize "$DISK" 25G
fi

PUB="$(cat "${KEY}.pub")"

make_seed() {
  local iso="$1" hostname="$2" bootcmd_netplan="$3" extra_packages="$4" extra_files="${5:-}"
  local work
  work="$(mktemp -d)"

  cat >"$work/user-data" <<EOF
#cloud-config
hostname: ${hostname}
manage_etc_hosts: true
users:
  - name: lab
    groups: [sudo, docker]
    sudo: ALL=(ALL) NOPASSWD:ALL
    lock_passwd: true
    shell: /bin/bash
    ssh_authorized_keys:
      - ${PUB}
ssh_pwauth: false
bootcmd:
  - |
$(printf '%s\n' "$bootcmd_netplan" | sed 's/^/    /')
package_update: true
packages:
  - ca-certificates
  - curl
  - jq
  - wireguard-tools
  - nftables
  - tcpdump
  - docker.io
  - docker-compose-v2
${extra_packages}
write_files:
  - path: /etc/sysctl.d/99-mango-vpn.conf
    content: |
      net.ipv4.ip_forward=1
      net.ipv4.conf.all.src_valid_mark=1
  - path: /usr/local/bin/mango-apply-vpn-return-route.sh
    permissions: '0755'
    content: |
      #!/bin/sh
      set -eu
      if ip route show 172.29.0.0/24 | grep -q .; then
        ip route replace 10.13.13.0/24 via 172.29.0.10
      fi
  - path: /etc/systemd/system/mango-vpn-return-route.service
    content: |
      [Unit]
      Description=MANGO VPN Docker bridge return route
      [Service]
      Type=oneshot
      ExecStart=/usr/local/bin/mango-apply-vpn-return-route.sh
  - path: /etc/systemd/system/mango-vpn-return-route.timer
    content: |
      [Unit]
      Description=Refresh MANGO VPN Docker bridge return route
      [Timer]
      OnBootSec=10s
      OnUnitActiveSec=10s
      [Install]
      WantedBy=timers.target
${extra_files}
runcmd:
  - [sysctl, --system]
  - [systemctl, daemon-reload]
  - [systemctl, enable, --now, mango-vpn-return-route.timer]
  - [sh, -c, 'if [ -f /etc/systemd/system/mango-vpc-internet.service ]; then systemctl enable --now mango-vpc-internet.service; fi']
EOF

  printf '%s\n' "instance-id: ${hostname}" "local-hostname: ${hostname}" >"$work/meta-data"
  cat >"$work/network-config" <<'EOF'
version: 2
ethernets:
  all-nics:
    match:
      name: "e*"
    dhcp4: true
    optional: true
EOF

  xorriso -as mkisofs -output "$QEMU_DIR/$iso" -volid cidata -joliet -rock \
    "$work/user-data" "$work/meta-data" "$work/network-config" >/dev/null
  rm -rf "$work"
}

C1_BOOTCMD='set -eu
nics=$(for d in /sys/class/net/*; do
  [ -e "$d/device" ] || continue
  name=${d##*/}
  bus=$(basename "$(readlink -f "$d/device")")
  printf "%s %s\n" "$bus" "$name"
done | sort | awk "{print \$2}")
set -- $nics
nic0=${1:-eth0}
nic1=${2:-eth1}
nic2=${3:-eth2}
cat >/etc/netplan/60-mango-lab.yaml <<NET
network:
  version: 2
  ethernets:
    ${nic0}:
      addresses: [203.0.113.10/24]
      optional: true
      routes:
        - to: default
          via: 203.0.113.1
          metric: 100
      nameservers:
        addresses: [1.1.1.1, 8.8.8.8]
    ${nic1}:
      addresses: [172.28.0.2/24]
      optional: true
      routes:
        - to: 10.99.0.0/24
          via: 172.28.0.1
        - to: 10.20.0.0/16
          via: 172.28.0.1
        - to: 10.30.0.0/24
          via: 172.28.0.1
    ${nic2}:
      dhcp4: true
      optional: true
      dhcp4-overrides:
        route-metric: 200
NET
rm -f /etc/netplan/50-cloud-init.yaml
chmod 600 /etc/netplan/60-mango-lab.yaml
netplan apply || true'

C1_PKGS='  - git
  - nodejs
  - npm'

C1_EXTRA="$(cat <<'EOF'
  - path: /usr/local/bin/mango-vpc-internet.sh
    permissions: '0755'
    content: |
      #!/bin/sh
      set -eu
      NIC0=$(ip -o -4 addr show | awk '$4 == "203.0.113.10/24" {print $2; exit}')
      NIC1=$(ip -o -4 addr show | awk '$4 == "172.28.0.2/24" {print $2; exit}')
      [ -n "$NIC0" ] && [ -n "$NIC1" ] || { echo 'VPC interfaces are not ready' >&2; exit 1; }
      case "${1:-status}" in
        on)
          nft delete table inet mango_vpc_egress 2>/dev/null || true
          nft -f - <<NFT
      table inet mango_vpc_egress {
        chain forward { type filter hook forward priority -5; policy accept; ct state established,related accept; iifname "$NIC1" ip daddr { 203.0.113.0/24, 172.29.0.0/24 } drop; }
        chain postrouting { type nat hook postrouting priority srcnat; policy accept; ip saddr { 172.28.0.0/24, 10.99.0.0/24, 10.20.0.0/16, 10.30.0.0/24 } oifname "$NIC0" ip daddr != 203.0.113.0/24 masquerade; }
      }
      NFT
          if iptables -S DOCKER-USER >/dev/null 2>&1; then
            iptables -C DOCKER-USER -i "$NIC1" -o "$NIC0" -j ACCEPT 2>/dev/null || iptables -I DOCKER-USER -i "$NIC1" -o "$NIC0" -j ACCEPT
            iptables -C DOCKER-USER -i "$NIC0" -o "$NIC1" -m conntrack --ctstate RELATED,ESTABLISHED -j ACCEPT 2>/dev/null || iptables -I DOCKER-USER -i "$NIC0" -o "$NIC1" -m conntrack --ctstate RELATED,ESTABLISHED -j ACCEPT
          fi
          ;;
        off)
          if iptables -S DOCKER-USER >/dev/null 2>&1; then
            while iptables -C DOCKER-USER -i "$NIC1" -o "$NIC0" -j ACCEPT 2>/dev/null; do iptables -D DOCKER-USER -i "$NIC1" -o "$NIC0" -j ACCEPT; done
            while iptables -C DOCKER-USER -i "$NIC0" -o "$NIC1" -m conntrack --ctstate RELATED,ESTABLISHED -j ACCEPT 2>/dev/null; do iptables -D DOCKER-USER -i "$NIC0" -o "$NIC1" -m conntrack --ctstate RELATED,ESTABLISHED -j ACCEPT; done
          fi
          nft delete table inet mango_vpc_egress 2>/dev/null || true
          nft -f - <<NFT
      table inet mango_vpc_egress {
        chain forward { type filter hook forward priority -5; policy accept; ct state established,related accept; iifname "$NIC1" oifname "$NIC0" drop; iifname "$NIC1" ip daddr 172.29.0.0/24 drop; }
      }
      NFT
          ;;
        status) nft list table inet mango_vpc_egress 2>/dev/null | grep -q 'masquerade' && echo 'vpc-internet: on' || echo 'vpc-internet: off' ;;
        *) echo 'usage: mango-vpc-internet.sh on|off|status' >&2; exit 2 ;;
      esac
  - path: /etc/systemd/system/mango-vpc-internet.service
    content: |
      [Unit]
      Description=MANGO VPC internet egress toggle
      After=network-online.target docker.service
      Wants=network-online.target
      [Service]
      Type=oneshot
      ExecStart=/usr/local/bin/mango-vpc-internet.sh on
      RemainAfterExit=yes
      [Install]
      WantedBy=multi-user.target
EOF
)"
make_seed cloud-ec2-b1-seed.iso cloud-ec2-server "$C1_BOOTCMD" "$C1_PKGS" "$C1_EXTRA"

C2_BOOTCMD='set -eu
nics=$(for d in /sys/class/net/*; do
  [ -e "$d/device" ] || continue
  name=${d##*/}
  bus=$(basename "$(readlink -f "$d/device")")
  printf "%s %s\n" "$bus" "$name"
done | sort | awk "{print \$2}")
set -- $nics
nic0=${1:-eth0}
nic1=${2:-eth1}
cat >/etc/netplan/60-mango-lab.yaml <<NET
network:
  version: 2
  ethernets:
    ${nic0}:
      addresses: [10.50.1.20/24]
      optional: true
      routes:
        - to: default
          via: 10.50.1.1
          metric: 100
        - to: 203.0.113.0/24
          via: 10.50.1.1
        - to: 10.50.0.0/16
          via: 10.50.1.1
        - to: 10.99.0.0/24
          via: 10.50.1.1
        - to: 10.20.0.0/16
          via: 10.50.1.1
        - to: 10.30.0.0/24
          via: 10.50.1.1
      nameservers:
        addresses: [1.1.1.1, 8.8.8.8]
    ${nic1}:
      dhcp4: true
      optional: true
      dhcp4-overrides:
        route-metric: 200
NET
rm -f /etc/netplan/50-cloud-init.yaml
chmod 600 /etc/netplan/60-mango-lab.yaml
netplan apply || true'

C2_COMPOSE_FILE="$(mktemp)"
cat >"$C2_COMPOSE_FILE" <<'YAML'
services:
  vpn-gateway:
    container_name: mango-b2-vpn-gateway
    image: mango-gns3-gateway:local
    restart: unless-stopped
    env_file: /opt/mango-gateway/.env
    ports:
      - "51820:51820/udp"
      - "10.50.1.20:50051:50051"
    cap_add: [NET_ADMIN]
    sysctls:
      net.ipv4.ip_forward: "1"
      net.ipv4.conf.all.src_valid_mark: "1"
    networks:
      mango-gateway:
        ipv4_address: 172.29.0.10
networks:
  mango-gateway:
    driver: bridge
    ipam:
      config:
        - subnet: 172.29.0.0/24
YAML

C2_EXTRA="  - path: /opt/mango-gateway/docker-compose.yml
    directory: /opt/mango-gateway
    content: |
$(sed 's/^/      /' "$C2_COMPOSE_FILE")"

make_seed ec2-wg-gateway-b2-seed.iso ec2-wg-gateway "$C2_BOOTCMD" "" "$C2_EXTRA"
rm -f "$C2_COMPOSE_FILE"

echo "Created $DISK and both seed ISOs in $QEMU_DIR"
