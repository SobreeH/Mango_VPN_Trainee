#!/bin/sh
set -eu
grep -qE '^\s*nameserver\s+' /etc/resolv.conf 2>/dev/null || printf 'nameserver 1.1.1.1\nnameserver 8.8.8.8\n' > /etc/resolv.conf
for _ in $(seq 1 20); do ip link show eth0 >/dev/null 2>&1 && break; sleep 1; done
ip link set up dev eth0
ip addr replace "${NODE_IP:-10.50.1.10/24}" dev eth0
[ -z "${NODE_GW:-10.50.1.1}" ] || ip route replace default via "${NODE_GW:-10.50.1.1}" dev eth0
exec caddy run --config /etc/caddy/Caddyfile --adapter caddyfile
