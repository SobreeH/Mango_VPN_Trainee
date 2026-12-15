#!/usr/bin/env bash
# Build the Mango-branded Windows VPN Client installer (ADR-0006, BSD-3-Clause)
# from infra/vpn-client/Dockerfile and export artifacts into infra/downloads/:
#   - mango-vpn-setup.exe
#   - netbird-installer.exe (backward-compatible filename copy)
#   - SHA256SUMS.txt        (SHA-256 entries for both installer filenames)
#   - version.json          (release metadata + URLs + SHA-256)
#
# Usage:
#   ./infra/scripts/build-vpn-client.sh [options]
#
# Security: Never logs or embeds secrets, private keys, or signing passwords.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
INFRA_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
REPO_ROOT="$(cd "${INFRA_DIR}/.." && pwd)"
ENV_FILE="${INFRA_DIR}/.env"

load_env_defaults() {
  local env_file="$1" line key val
  [[ -f "${env_file}" ]] || return 0
  while IFS= read -r line || [[ -n "${line}" ]]; do
    line="${line#"${line%%[![:space:]]*}"}"
    [[ -z "${line}" || "${line}" == \#* || "${line}" != *=* ]] && continue
    key="${line%%=*}"
    val="${line#*=}"
    key="${key%"${key##*[![:space:]]}"}"
    if [[ "${key}" =~ ^[A-Za-z_][A-Za-z0-9_]*$ && -z "${!key+x}" ]]; then
      val="${val#\"}"
      val="${val%\"}"
      val="${val#\'}"
      val="${val%\'}"
      export "${key}=${val}"
    fi
  done < "${env_file}"
}

usage() {
  cat <<'EOF'
Usage: build-vpn-client.sh [options]

Cross-compiles the Mango-branded Windows VPN Client installer via Docker
(infra/vpn-client/Dockerfile) and exports artifacts into infra/downloads/:
  - mango-vpn-setup.exe
  - netbird-installer.exe (compatibility copy)
  - SHA256SUMS.txt        (covering both filenames)
  - version.json

Options:
  --management-url URL    Default NetBird Management URL baked into client
                          (env: MANGO_DEFAULT_MANAGEMENT_URL)
  --admin-url URL         Default Companion Portal / Admin URL baked into client
                          (env: MANGO_DEFAULT_ADMIN_URL)
  --updates-base-url URL  Controlled client updates base URL
                          (env: MANGO_UPDATES_BASE_URL)
  --client-tag TAG        Pinned upstream NetBird client tag (default: 0.84.1)
  --output-dir DIR        Export directory (default: <repo>/infra/downloads)
  --dockerfile PATH       Dockerfile path (default: <repo>/infra/vpn-client/Dockerfile)
  --if-missing            Skip Docker build if mango-vpn-setup.exe already exists
  --dry-run               Print resolved build parameters without running Docker
  -h, --help              Show this help and exit
EOF
}

load_env_defaults "${ENV_FILE}"

ADMIN_HOST_DEFAULT="${MANGO_ADMIN_HOST:-admin.mango.local}"
PORTAL_HOST_DEFAULT="${MANGO_PORTAL_HOST:-portal.mango.local}"

DEFAULT_MGMT_URL="https://${ADMIN_HOST_DEFAULT}:443"
if [[ "${ADMIN_PUBLIC_URL:-}" == https://* ]]; then
  DEFAULT_MGMT_URL="${ADMIN_PUBLIC_URL%/}"
  if [[ ! "${DEFAULT_MGMT_URL#https://}" =~ :[0-9]+$ ]]; then
    DEFAULT_MGMT_URL="${DEFAULT_MGMT_URL}:443"
  fi
fi

DEFAULT_ADMIN_UI_URL="https://${PORTAL_HOST_DEFAULT}"
if [[ "${APP_PUBLIC_URL:-}" == https://* ]]; then
  DEFAULT_ADMIN_UI_URL="${APP_PUBLIC_URL%/}"
fi

DEFAULT_UPDATES_URL="https://${ADMIN_HOST_DEFAULT}/downloads"
if [[ "${ADMIN_PUBLIC_URL:-}" == https://* ]]; then
  DEFAULT_UPDATES_URL="${ADMIN_PUBLIC_URL%/}/downloads"
fi

MGMT_URL="${MANGO_DEFAULT_MANAGEMENT_URL:-${DEFAULT_MGMT_URL}}"
ADMIN_UI_URL="${MANGO_DEFAULT_ADMIN_URL:-${DEFAULT_ADMIN_UI_URL}}"
UPDATES_URL="${MANGO_UPDATES_BASE_URL:-${DEFAULT_UPDATES_URL}}"
CLIENT_TAG="${NETBIRD_CLIENT_TAG:-0.84.1}"
OUTPUT_DIR="${MANGO_DOWNLOADS_DIR:-${DOWNLOADS_DIR:-${INFRA_DIR}/downloads}}"
DOCKERFILE_PATH="${INFRA_DIR}/vpn-client/Dockerfile"
IF_MISSING=0
DRY_RUN=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --management-url)
      [[ -n "${2:-}" ]] || { echo "ERROR: --management-url requires a value." >&2; exit 2; }
      MGMT_URL="$2"
      shift 2
      ;;
    --admin-url)
      [[ -n "${2:-}" ]] || { echo "ERROR: --admin-url requires a value." >&2; exit 2; }
      ADMIN_UI_URL="$2"
      shift 2
      ;;
    --updates-base-url)
      [[ -n "${2:-}" ]] || { echo "ERROR: --updates-base-url requires a value." >&2; exit 2; }
      UPDATES_URL="$2"
      shift 2
      ;;
    --client-tag)
      [[ -n "${2:-}" ]] || { echo "ERROR: --client-tag requires a value." >&2; exit 2; }
      CLIENT_TAG="$2"
      shift 2
      ;;
    --output-dir)
      [[ -n "${2:-}" ]] || { echo "ERROR: --output-dir requires a value." >&2; exit 2; }
      OUTPUT_DIR="$2"
      shift 2
      ;;
    --dockerfile)
      [[ -n "${2:-}" ]] || { echo "ERROR: --dockerfile requires a value." >&2; exit 2; }
      DOCKERFILE_PATH="$2"
      shift 2
      ;;
    --if-missing)
      IF_MISSING=1
      shift
      ;;
    --dry-run)
      DRY_RUN=1
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "ERROR: unknown option: $1" >&2
      usage >&2
      exit 2
      ;;
  esac
done

MANGO_EXE="${OUTPUT_DIR}/mango-vpn-setup.exe"
LEGACY_EXE="${OUTPUT_DIR}/netbird-installer.exe"
SUMS_FILE="${OUTPUT_DIR}/SHA256SUMS.txt"
VERSION_FILE="${OUTPUT_DIR}/version.json"

write_checksums_and_metadata() {
  local sha256_hex
  cp -f "${MANGO_EXE}" "${LEGACY_EXE}"
  chmod 0644 "${MANGO_EXE}" "${LEGACY_EXE}"

  (
    cd "${OUTPUT_DIR}"
    sha256sum "mango-vpn-setup.exe" "netbird-installer.exe" > "SHA256SUMS.txt"
    sha256sum -c "SHA256SUMS.txt" >/dev/null
  )
  chmod 0644 "${SUMS_FILE}"

  sha256_hex="$(awk 'NR==1 {print $1}' "${SUMS_FILE}")"

  if [[ ! -s "${VERSION_FILE}" ]] || ! python3 -c 'import json,sys; json.load(open(sys.argv[1], encoding="utf-8"))' "${VERSION_FILE}" >/dev/null 2>&1; then
    python3 - "${VERSION_FILE}" "${CLIENT_TAG#v}" "${sha256_hex}" "${MGMT_URL}" "${ADMIN_UI_URL}" "${UPDATES_URL}" <<'PY'
import datetime
import json
import sys

out_path, version, sha256_hex, mgmt_url, admin_url, updates_url = sys.argv[1:7]
payload = {
    "name": "MANGO VPN Client",
    "version": version,
    "installer": "mango-vpn-setup.exe",
    "compatibility_installer": "netbird-installer.exe",
    "sha256": sha256_hex,
    "management_url": mgmt_url,
    "admin_url": admin_url,
    "updates_base_url": updates_url,
    "built_at": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
}
with open(out_path, "w", encoding="utf-8") as fh:
    json.dump(payload, fh, indent=2)
    fh.write("\n")
PY
  fi
  chmod 0644 "${VERSION_FILE}"
}

if [[ "${DRY_RUN}" -eq 1 ]]; then
  echo "MANGO Windows VPN Client build dry run"
  echo "  Context                   : ${REPO_ROOT}"
  echo "  Dockerfile                : ${DOCKERFILE_PATH}"
  echo "  Output directory          : ${OUTPUT_DIR}"
  echo "  MANGO_DEFAULT_MANAGEMENT_URL : ${MGMT_URL}"
  echo "  MANGO_DEFAULT_ADMIN_URL      : ${ADMIN_UI_URL}"
  echo "  MANGO_UPDATES_BASE_URL       : ${UPDATES_URL}"
  echo "  Client tag                : ${CLIENT_TAG}"
  echo "  Artifacts                 : mango-vpn-setup.exe, netbird-installer.exe, SHA256SUMS.txt, version.json"
  exit 0
fi

mkdir -p "${OUTPUT_DIR}"

if [[ "${IF_MISSING}" -eq 1 && -s "${MANGO_EXE}" ]]; then
  echo "OK (exists): ${MANGO_EXE}"
  write_checksums_and_metadata
  echo "OK: refreshed ${LEGACY_EXE}, ${SUMS_FILE}, and ${VERSION_FILE}"
  exit 0
fi

if [[ ! -f "${DOCKERFILE_PATH}" ]]; then
  echo "ERROR: VPN Client Dockerfile not found: ${DOCKERFILE_PATH}" >&2
  exit 1
fi

command -v docker >/dev/null 2>&1 || { echo "ERROR: docker is required to build mango-vpn-setup.exe." >&2; exit 1; }

declare -a BUILD_ARGS=(
  --build-arg "MANGO_DEFAULT_MANAGEMENT_URL=${MGMT_URL}"
  --build-arg "MANGO_DEFAULT_ADMIN_URL=${ADMIN_UI_URL}"
  --build-arg "MANGO_UPDATES_BASE_URL=${UPDATES_URL}"
)

# Pass version build-arg if declared in the Dockerfile under any standard name
for arg_name in NETBIRD_CLIENT_TAG NETBIRD_TAG NETBIRD_VERSION CLIENT_VERSION; do
  if grep -Eq "^[[:space:]]*ARG[[:space:]]+${arg_name}([[:space:]=]|$)" "${DOCKERFILE_PATH}"; then
    BUILD_ARGS+=(--build-arg "${arg_name}=${CLIENT_TAG}")
  fi
done

EXPORT_TMP="$(mktemp -d)"
TMP_CONTAINER=""
cleanup() {
  if [[ -n "${TMP_CONTAINER}" ]]; then
    docker rm -f "${TMP_CONTAINER}" >/dev/null 2>&1 || true
  fi
  rm -rf "${EXPORT_TMP}"
}
trap cleanup EXIT

echo "==> Building Mango-branded Windows VPN Client (${DOCKERFILE_PATH})"
echo "    MANGO_DEFAULT_MANAGEMENT_URL=${MGMT_URL}"
echo "    MANGO_DEFAULT_ADMIN_URL=${ADMIN_UI_URL}"
echo "    MANGO_UPDATES_BASE_URL=${UPDATES_URL}"

if docker buildx version >/dev/null 2>&1; then
  docker buildx build \
    -f "${DOCKERFILE_PATH}" \
    "${BUILD_ARGS[@]}" \
    --output "type=local,dest=${EXPORT_TMP}" \
    "${REPO_ROOT}"
elif DOCKER_BUILDKIT=1 docker build \
  -f "${DOCKERFILE_PATH}" \
  "${BUILD_ARGS[@]}" \
  --output "type=local,dest=${EXPORT_TMP}" \
  "${REPO_ROOT}"; then
  :
else
  IMAGE_TAG="mango-vpn-client-export:local"
  docker build -f "${DOCKERFILE_PATH}" "${BUILD_ARGS[@]}" -t "${IMAGE_TAG}" "${REPO_ROOT}"
  TMP_CONTAINER="$(docker create "${IMAGE_TAG}")"
  for candidate in /mango-vpn-setup.exe /out/mango-vpn-setup.exe /dist/mango-vpn-setup.exe /artifacts/mango-vpn-setup.exe; do
    if docker cp "${TMP_CONTAINER}:${candidate}" "${EXPORT_TMP}/mango-vpn-setup.exe" >/dev/null 2>&1; then
      break
    fi
  done
  for vcandidate in /version.json /out/version.json /dist/version.json /artifacts/version.json; do
    if docker cp "${TMP_CONTAINER}:${vcandidate}" "${EXPORT_TMP}/version.json" >/dev/null 2>&1; then
      break
    fi
  done
fi

FOUND_EXE=""
for candidate_path in \
  "${EXPORT_TMP}/mango-vpn-setup.exe" \
  "${EXPORT_TMP}/out/mango-vpn-setup.exe" \
  "${EXPORT_TMP}/dist/mango-vpn-setup.exe" \
  "${EXPORT_TMP}/artifacts/mango-vpn-setup.exe"; do
  if [[ -s "${candidate_path}" ]]; then
    FOUND_EXE="${candidate_path}"
    break
  fi
done

if [[ -z "${FOUND_EXE}" ]]; then
  FOUND_EXE="$(find "${EXPORT_TMP}" -maxdepth 4 -type f -name 'mango-vpn-setup.exe' | head -n 1 || true)"
fi

if [[ -z "${FOUND_EXE}" || ! -s "${FOUND_EXE}" ]]; then
  echo "ERROR: Docker build finished, but mango-vpn-setup.exe was not found in build output." >&2
  exit 1
fi

cp -f "${FOUND_EXE}" "${MANGO_EXE}"

FOUND_VERSION=""
for vpath in \
  "${EXPORT_TMP}/version.json" \
  "${EXPORT_TMP}/out/version.json" \
  "${EXPORT_TMP}/dist/version.json" \
  "${EXPORT_TMP}/artifacts/version.json"; do
  if [[ -s "${vpath}" ]]; then
    FOUND_VERSION="${vpath}"
    break
  fi
done
if [[ -n "${FOUND_VERSION}" ]]; then
  cp -f "${FOUND_VERSION}" "${VERSION_FILE}"
fi

write_checksums_and_metadata

echo "OK: exported Mango Windows VPN Client artifacts into ${OUTPUT_DIR}:"
echo "    - ${MANGO_EXE}"
echo "    - ${LEGACY_EXE}"
echo "    - ${SUMS_FILE}"
echo "    - ${VERSION_FILE}"
