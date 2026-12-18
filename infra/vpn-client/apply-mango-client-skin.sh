#!/usr/bin/env bash
# Apply Mango Consultant branding, Thai (th) locale, default Management URL,
# and updater lock onto a pinned NetBird client checkout (BSD-3-Clause).
set -euo pipefail

SRC_ROOT="${1:?Usage: apply-mango-client-skin.sh <netbird-src-root>}"
SKIN_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

echo "==> Generating Mango VPN Client icons, SVGs, ICO & NSIS banner"
python3 "${SKIN_DIR}/generate-assets.py" "${SRC_ROOT}"

# Overlay any optional Track A custom assets if present
if [[ -d "${SKIN_DIR}/brand-override" ]]; then
  for svg_pair in \
    "logo-mark.svg:client/ui/frontend/src/assets/logos/netbird.svg" \
    "logo-full.svg:client/ui/frontend/src/assets/logos/netbird-full.svg" \
    "logo-full-light.svg:client/ui/frontend/src/assets/logos/netbird-full-light.svg"; do
    src_name="${svg_pair%%:*}"
    dst_rel="${svg_pair#*:}"
    if [[ -s "${SKIN_DIR}/brand-override/${src_name}" ]]; then
      cp -f "${SKIN_DIR}/brand-override/${src_name}" "${SRC_ROOT}/${dst_rel}"
    fi
  done
  if [[ -s "${SKIN_DIR}/brand-override/icon.ico" ]]; then
    cp -f "${SKIN_DIR}/brand-override/icon.ico" "${SRC_ROOT}/client/ui/build/windows/icon.ico"
    cp -f "${SKIN_DIR}/brand-override/icon.ico" "${SRC_ROOT}/client/ui/assets/netbird.ico"
  fi
  if [[ -s "${SKIN_DIR}/brand-override/th-common.json" ]]; then
    cp -f "${SKIN_DIR}/brand-override/th-common.json" "${SKIN_DIR}/locales/th/common.json"
  fi
  if [[ -s "${SKIN_DIR}/brand-override/appicon.png" ]]; then
    cp -f "${SKIN_DIR}/brand-override/appicon.png" "${SRC_ROOT}/client/ui/build/appicon.png"
  fi
fi

echo "==> Applying source patches, Thai locale & updater protection"
node "${SKIN_DIR}/apply-mango-client-skin.mjs" "${SRC_ROOT}" "${SKIN_DIR}"
