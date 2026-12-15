#!/usr/bin/env bash
#
# apply-mango-skin.sh — rebrand a netbirdio/dashboard checkout as MANGO VPN Admin.
#
# Usage:
#   ./apply-mango-skin.sh [TARGET_DIR]        # default: current directory
#
# Environment:
#   MANGO_BRAND_DIR   directory holding the brand assets. Defaults to
#                     ./brand-override when that directory contains any brand
#                     file, otherwise to ./assets (the built-in MANGO assets).
#   MANGO_TITLE       window/document title (default: "MANGO VPN Admin")
#
# The script only ever touches the dashboard source tree it is pointed at. It
# is deliberately strict: every patch is verified, and the script exits
# non-zero rather than producing a half-branded build.
#
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
TARGET_DIR="${1:-$PWD}"

die() { printf 'apply-mango-skin: %s\n' "$*" >&2; exit 1; }
say() { printf '  %s\n' "$*"; }

[ -d "$TARGET_DIR" ] || die "target directory not found: $TARGET_DIR"
TARGET_DIR="$(cd -- "$TARGET_DIR" && pwd -P)"

[ -f "$TARGET_DIR/package.json" ] ||
  die "not a dashboard checkout (no package.json): $TARGET_DIR"
grep -q '"name": *"netbird-dashboard"' "$TARGET_DIR/package.json" ||
  die "package.json is not netbird-dashboard: $TARGET_DIR"
[ -f "$TARGET_DIR/src/app/globals.css" ] ||
  die "unexpected checkout layout: src/app/globals.css missing"
[ -f "$TARGET_DIR/docker/default.conf" ] ||
  die "unexpected checkout layout: docker/default.conf missing"

if grep -q 'MANGO VPN Admin' "$TARGET_DIR/src/utils/meta.ts" 2>/dev/null; then
  die "checkout already carries the MANGO skin: $TARGET_DIR"
fi

command -v node >/dev/null 2>&1 || die "node is required on PATH"

# --- resolve brand assets -------------------------------------------------
MANGO_TITLE="${MANGO_TITLE:-MANGO VPN Admin}"
BUILTIN_ASSETS="$SCRIPT_DIR/assets"
OVERRIDE_ASSETS="$SCRIPT_DIR/brand-override"

if [ -z "${MANGO_BRAND_DIR:-}" ]; then
  MANGO_BRAND_DIR="$BUILTIN_ASSETS"
  if [ -d "$OVERRIDE_ASSETS" ]; then
    for f in logo-full.svg logo-full-light.svg logo-mark.svg favicon.ico apple-icon.png; do
      if [ -e "$OVERRIDE_ASSETS/$f" ]; then
        MANGO_BRAND_DIR="$OVERRIDE_ASSETS"
        break
      fi
    done
  fi
fi

[ -d "$MANGO_BRAND_DIR" ] || die "brand asset directory not found: $MANGO_BRAND_DIR"

# Every brand file resolves individually: an override directory only has to
# carry the files it actually replaces, the rest fall back to the built-ins.
resolve_asset() {
  local name="$1"
  if [ -f "$MANGO_BRAND_DIR/$name" ]; then
    printf '%s\n' "$MANGO_BRAND_DIR/$name"
  elif [ -f "$BUILTIN_ASSETS/$name" ]; then
    printf '%s\n' "$BUILTIN_ASSETS/$name"
  else
    die "missing brand asset: $name (looked in $MANGO_BRAND_DIR and $BUILTIN_ASSETS)"
  fi
}

for name in logo-full.svg logo-full-light.svg logo-mark.svg favicon.ico apple-icon.png; do
  resolve_asset "$name" >/dev/null
done
LOGO_FULL="$(resolve_asset logo-full.svg)"
LOGO_FULL_LIGHT="$(resolve_asset logo-full-light.svg)"
LOGO_MARK="$(resolve_asset logo-mark.svg)"
FAVICON="$(resolve_asset favicon.ico)"
APPLE_ICON="$(resolve_asset apple-icon.png)"

printf 'apply-mango-skin: %s\n' "$TARGET_DIR"
say "brand assets: $MANGO_BRAND_DIR"
say "title:        $MANGO_TITLE"

node "$SCRIPT_DIR/apply-mango-skin.mjs" \
  --target "$TARGET_DIR" \
  --script-dir "$SCRIPT_DIR" \
  --title "$MANGO_TITLE" \
  --logo-full "$LOGO_FULL" \
  --logo-full-light "$LOGO_FULL_LIGHT" \
  --logo-mark "$LOGO_MARK" \
  --favicon "$FAVICON" \
  --apple-icon "$APPLE_ICON"

printf 'apply-mango-skin: done\n'