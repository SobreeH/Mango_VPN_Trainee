#!/bin/sh
# Runs before files are removed. deb: remove|purge, rpm: 0 (final erase).
# Upgrades (deb: upgrade, rpm: 1) keep the service running.
set -e

case "$1" in
    remove|purge|0) ;;
    *) exit 0 ;;
esac

UNIT=mango-vpn-agent.service

if [ -d /run/systemd/system ]; then
    systemctl disable --now "$UNIT" >/dev/null 2>&1 || true
    systemctl daemon-reload >/dev/null 2>&1 || true
fi

exit 0
