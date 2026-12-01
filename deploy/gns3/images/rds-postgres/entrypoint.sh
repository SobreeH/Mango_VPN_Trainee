#!/bin/sh
set -eu
grep -qE '^\s*nameserver\s+' /etc/resolv.conf 2>/dev/null || printf 'nameserver 1.1.1.1\nnameserver 8.8.8.8\n' > /etc/resolv.conf
if [ -n "${NODE_IP:-}" ]; then
  for _ in $(seq 1 20); do ip link show eth0 >/dev/null 2>&1 && break; sleep 1; done
  ip link set up dev eth0
  ip addr replace "$NODE_IP" dev eth0
  [ -z "${NODE_GW:-}" ] || ip route replace default via "$NODE_GW" dev eth0
fi
exec /usr/local/bin/docker-entrypoint.sh postgres
