#!/bin/sh
# Runs after the package files are unpacked (deb: configure, rpm: $1 = 1 or 2).
set -e

CONFIG_DIR=/etc/mango-vpn
CONFIG_FILE="$CONFIG_DIR/config.json"
UNIT=mango-vpn-agent.service

install -d -m 0700 "$CONFIG_DIR"
# configure re-saves the existing file with its values intact, so upgrades keep the config.
/usr/local/bin/mango-agent configure --config "$CONFIG_FILE"
chmod 0700 "$CONFIG_DIR"
chmod 0600 "$CONFIG_FILE"

if [ -d /run/systemd/system ]; then
    systemctl daemon-reload
    systemctl enable --now "$UNIT"
    # Pick up the new binary when this is an upgrade of an already-running agent.
    systemctl try-restart "$UNIT" >/dev/null 2>&1 || true
fi

exit 0
