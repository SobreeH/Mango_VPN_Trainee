#!/usr/bin/env bash
# Stage offline Phase 2 lab assets while the internet is still available
# (see docs/adr/0004-phase2-gns3-lab-architecture.md, section 2).
#
#   * Downloads the official BSD-3-Clause NetBird Windows x64 installer into
#     ${DOWNLOADS_DIR:-infra/downloads}/netbird-installer.exe (curl -fL, follows
#     redirects, skipped when already present unless --force) and writes
#     SHA256SUMS.txt next to it.
#   * --extract-geoip-from-volume <docker_volume> packs the GeoLite2/geonames
#     databases out of the NetBird data volume into
#     lab/.local/offline-bundle/netbird-geoip.tar.gz.
#   * --apply-geoip-to-volume <docker_volume> restores that bundle into
#     /var/lib/netbird of the target volume so netbird-server boots offline.
#
# Usage:
#   lab/scripts/stage-offline-bundle.sh [options]
#
# Options:
#   --force                                Re-download the installer.
#   --download / --no-download             Force/skip the installer download.
#   --extract-geoip-from-volume [<volume>] Extract GeoIP bundle from <volume>
#                                          (default: mango-vpn-local_netbird_data).
#   --apply-geoip-to-volume <volume>       Apply the GeoIP bundle to <volume>.
#   -h, --help                             Show this help and exit.
#
# Environment:
#   DOWNLOADS_DIR          Installer output directory (default <repo>/infra/downloads)
#   WINDOWS_INSTALLER_URL  Source URL (default https://pkgs.netbird.io/windows/x64)
#
# Security: downloads a public appends-only installer + public GeoLite2 data;
# never stages secrets.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
LAB_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
REPO_ROOT="$(cd "${LAB_DIR}/.." && pwd)"

DOWNLOAD_DIR="${DOWNLOADS_DIR:-${REPO_ROOT}/infra/downloads}"
INSTALLER_NAME="netbird-installer.exe"
BUNDLE_DIR="${LAB_DIR}/.local/offline-bundle"
BUNDLE_TARBALL="${BUNDLE_DIR}/netbird-geoip.tar.gz"
BUNDLE_VOLUME_MOUNT="/var/lib/netbird"
DEFAULT_VOLUME="mango-vpn-local_netbird_data"

WINDOWS_INSTALLER_URL="${WINDOWS_INSTALLER_URL:-https://pkgs.netbird.io/windows/x64}"
BUNDLE_IMAGE="${BUNDLE_IMAGE:-alpine:3.20}"

usage() {
  cat <<'EOF'
Usage: stage-offline-bundle.sh [options]

Stages offline Phase 2 lab assets:
  * NetBird Windows x64 installer -> ${DOWNLOADS_DIR:-infra/downloads}/netbird-installer.exe
    plus SHA256SUMS.txt (curl -fL; skipped if present unless --force).
  * GeoIP bundle extract/apply for the NetBird data volume so netbird-server
    can boot with the WAN cut off.

Options:
  --force                                Re-download the installer.
  --download / --no-download             Force/skip the installer download.
  --extract-geoip-from-volume [<volume>] Extract GeoIP bundle from <volume>
                                         (default: mango-vpn-local_netbird_data).
  --apply-geoip-to-volume <volume>       Apply the GeoIP bundle to <volume>.
  -h, --help                             Show this help and exit.

Environment:
  DOWNLOADS_DIR          Installer output dir (default <repo>/infra/downloads)
  WINDOWS_INSTALLER_URL  Source URL (default https://pkgs.netbird.io/windows/x64)
EOF
}

FORCE=0
DO_DOWNLOAD=1
DOWNLOAD_EXPLICIT=0
EXTRACT_VOLUME=""
APPLY_VOLUME=""

while [[ $# -gt 0 ]]; do
  case "$1" in
    -h|--help)
      usage
      exit 0
      ;;
    --force)
      FORCE=1
      shift
      ;;
    --download)
      DO_DOWNLOAD=1
      DOWNLOAD_EXPLICIT=1
      shift
      ;;
    --no-download)
      DO_DOWNLOAD=0
      DOWNLOAD_EXPLICIT=1
      shift
      ;;
    --extract-geoip-from-volume)
      if [[ -n "${2:-}" && "${2}" != -* ]]; then
        EXTRACT_VOLUME="$2"
        shift 2
      else
        EXTRACT_VOLUME="__DEFAULT__"
        shift
      fi
      ;;
    --extract-geoip-from-volume=*)
      EXTRACT_VOLUME="${1#*=}"
      shift
      ;;
    --apply-geoip-to-volume)
      if [[ -z "${2:-}" ]]; then
        echo "ERROR: --apply-geoip-to-volume requires a docker volume name." >&2
        exit 1
      fi
      APPLY_VOLUME="$2"
      shift 2
      ;;
    --apply-geoip-to-volume=*)
      APPLY_VOLUME="${1#*=}"
      shift
      ;;
    *)
      echo "ERROR: unknown argument: $1" >&2
      usage >&2
      exit 1
      ;;
  esac
done

need_docker() {
  command -v docker >/dev/null 2>&1 || { echo "ERROR: docker not found on PATH." >&2; exit 1; }
}

resolve_default_volume() {
  need_docker
  if docker volume inspect "${DEFAULT_VOLUME}" >/dev/null 2>&1; then
    printf '%s\n' "${DEFAULT_VOLUME}"
    return 0
  fi
  echo "ERROR: no volume given and default '${DEFAULT_VOLUME}' does not exist." >&2
  exit 1
}

if [[ "${EXTRACT_VOLUME}" == "__DEFAULT__" ]]; then
  EXTRACT_VOLUME="$(resolve_default_volume)"
fi

# Applying a bundle is an offline operation; do not touch the WAN unless the
# caller explicitly asked for a download.
if [[ -n "${APPLY_VOLUME}" && "${DOWNLOAD_EXPLICIT}" -eq 0 ]]; then
  DO_DOWNLOAD=0
fi

if [[ -n "${EXTRACT_VOLUME}" ]]; then
  need_docker
  mkdir -p "${BUNDLE_DIR}"
  echo "==> Extracting GeoIP bundle from volume '${EXTRACT_VOLUME}'"
  docker run --rm \
    -v "${EXTRACT_VOLUME}:${BUNDLE_VOLUME_MOUNT}:ro" \
    -e "VOLUME_NAME=${EXTRACT_VOLUME}" \
    -e "MOUNT=${BUNDLE_VOLUME_MOUNT}" \
    "${BUNDLE_IMAGE}" sh -c '
      set -eu
      cd "${MOUNT}"
      files=""
      for f in GeoLite2-City*.mmdb geonames*.db; do
        [ -f "$f" ] && files="$files $f"
      done
      if [ -z "$files" ]; then
        echo "ERROR: no GeoLite2-City*.mmdb / geonames*.db found in ${MOUNT} of volume ${VOLUME_NAME}" >&2
        exit 1
      fi
      tar czf - $files
    ' > "${BUNDLE_TARBALL}"
  ( cd "${BUNDLE_DIR}" && sha256sum "$(basename "${BUNDLE_TARBALL}")" > "$(basename "${BUNDLE_TARBALL}").sha256" )
  echo "OK: wrote ${BUNDLE_TARBALL} (+ .sha256)"
fi

if [[ -n "${APPLY_VOLUME}" ]]; then
  need_docker
  if [[ ! -f "${BUNDLE_TARBALL}" ]]; then
    echo "ERROR: bundle tarball not found: ${BUNDLE_TARBALL}" >&2
    echo "       Run '--extract-geoip-from-volume' while online first." >&2
    exit 1
  fi
  if [[ -f "${BUNDLE_TARBALL}.sha256" ]]; then
    ( cd "${BUNDLE_DIR}" && sha256sum -c "$(basename "${BUNDLE_TARBALL}").sha256" >/dev/null )
    echo "OK: verified ${BUNDLE_TARBALL}.sha256"
  fi
  echo "==> Applying GeoIP bundle to volume '${APPLY_VOLUME}'"
  docker run --rm -i \
    -v "${APPLY_VOLUME}:${BUNDLE_VOLUME_MOUNT}" \
    "${BUNDLE_IMAGE}" sh -c "tar xzf - -C '${BUNDLE_VOLUME_MOUNT}'" < "${BUNDLE_TARBALL}"
  echo "OK: applied GeoIP bundle to volume '${APPLY_VOLUME}'."
fi

if [[ "${DO_DOWNLOAD}" -eq 1 ]]; then
  mkdir -p "${DOWNLOAD_DIR}"
  INSTALLER_PATH="${DOWNLOAD_DIR}/${INSTALLER_NAME}"
  if [[ -f "${INSTALLER_PATH}" && "${FORCE}" -ne 1 ]]; then
    echo "OK (exists): ${INSTALLER_PATH} (use --force to refresh)"
  else
    if ! command -v curl >/dev/null 2>&1; then
      echo "ERROR: curl is required to download the installer." >&2
      exit 1
    fi
    echo "==> Downloading NetBird Windows installer"
    echo "    ${WINDOWS_INSTALLER_URL}"
    CURL_OPTS=(-fL --retry 3 --retry-delay 2)
    if curl --retry-all-errors --version >/dev/null 2>&1; then
      # Retry transient TLS/stream resets (curl >= 7.71) on flaky links.
      CURL_OPTS+=(--retry-all-errors)
    fi
    curl "${CURL_OPTS[@]}" -o "${INSTALLER_PATH}.tmp" "${WINDOWS_INSTALLER_URL}"
    mv -f "${INSTALLER_PATH}.tmp" "${INSTALLER_PATH}"
    echo "OK: saved ${INSTALLER_PATH}"
  fi
  ( cd "${DOWNLOAD_DIR}" && sha256sum "${INSTALLER_NAME}" > SHA256SUMS.txt )
  echo "OK: wrote ${DOWNLOAD_DIR}/SHA256SUMS.txt"
fi

if [[ -z "${EXTRACT_VOLUME}" && -z "${APPLY_VOLUME}" && "${DO_DOWNLOAD}" -eq 0 ]]; then
  echo "Nothing to do." >&2
fi

echo "DONE: offline bundle staging complete."
