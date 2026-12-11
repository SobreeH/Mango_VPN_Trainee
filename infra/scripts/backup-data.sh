#!/usr/bin/env bash
# Create a portable PostgreSQL and NetBird state backup bundle.
#
# Runs on the Docker host: it uses `docker run -v` against the NetBird state
# volume and `docker compose exec` against PostgreSQL, so the resolved NetBird
# volume and the running stack must exist on this host.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
INFRA_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
ENV_FILE="${INFRA_DIR}/.env"

load_env() {
  [[ -f "$ENV_FILE" ]] || return 0
  while IFS= read -r line || [[ -n "$line" ]]; do
    line="${line#"${line%%[![:space:]]*}"}"
    [[ -z "$line" || "$line" == \#* || "$line" != *=* ]] && continue
    local key="${line%%=*}" value="${line#*=}"
    [[ "$key" =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]] || continue
    [[ -n "${!key+x}" ]] && continue
    value="${value#\"}"; value="${value%\"}"
    value="${value#\'}"; value="${value%\'}"
    export "${key}=${value}"
  done < "$ENV_FILE"
}

die() { echo "ERROR: $*" >&2; exit 1; }
usage() { echo "Usage: backup-data.sh [--dry-run] [--keep N] [--no-quiesce] [--help]"; }

load_env
DRY_RUN=0
QUIESCE=1
KEEP="${MANGO_BACKUP_KEEP:-14}"
while [[ $# -gt 0 ]]; do
  case "$1" in
    --dry-run) DRY_RUN=1 ;;
    --no-quiesce) QUIESCE=0 ;;
    --keep) shift; KEEP="${1:-}" ;;
    --help|-h) usage; exit 0 ;;
    *) die "unknown option: $1 (use --help)" ;;
  esac
  shift
done
[[ "$KEEP" =~ ^[0-9]+$ ]] || die "--keep must be a non-negative integer."

# ---------------------------------------------------------------------------
# Resolve the NetBird data volume consistently with the active Compose stack:
# production overlay/env (or an existing prod volume) uses
# mango-vpn-netbird_data, otherwise the project-scoped local volume.
# ---------------------------------------------------------------------------
prod_active() {
  [[ "${COMPOSE_FILE:-}" == *docker-compose.prod.yml* ]] && return 0
  [[ -n "${NETBIRD_VOLUME_NAME:-}" ]] && return 0
  [[ -n "${MANGO_PUBLIC_DOMAIN:-}" ]] && return 0
  [[ -n "${MANGO_DATA_ROOT:-}" ]] && return 0
  [[ "${MANGO_DATABASE_EXTERNAL:-0}" == 1 ]] && return 0
  if command -v docker >/dev/null 2>&1 && docker volume inspect mango-vpn-netbird_data >/dev/null 2>&1; then
    return 0
  fi
  return 1
}

resolve_compose_path() {
  local f="$1"
  [[ "${f}" == /* ]] && { printf '%s' "${f}"; return 0; }
  if [[ -f "${f}" ]]; then printf '%s' "${PWD}/${f}"; return 0; fi
  printf '%s' "${INFRA_DIR}/${f}"
}

if prod_active; then PROD=1; else PROD=0; fi

COMPOSE_FILES=()
if [[ -n "${COMPOSE_FILE:-}" ]]; then
  IFS=':' read -r -a _cf <<< "${COMPOSE_FILE}"
  for _f in "${_cf[@]}"; do
    [[ -n "${_f}" ]] && COMPOSE_FILES+=(-f "$(resolve_compose_path "${_f}")")
  done
  unset COMPOSE_FILE
else
  COMPOSE_FILES=(-f "${INFRA_DIR}/docker-compose.yml")
  (( PROD )) && COMPOSE_FILES+=(-f "${INFRA_DIR}/docker-compose.prod.yml")
fi

if (( PROD )); then
  VOLUME="${NETBIRD_VOLUME_NAME:-mango-vpn-netbird_data}"
else
  VOLUME="${NETBIRD_VOLUME_NAME:-${COMPOSE_PROJECT_NAME:-mango-vpn-local}_netbird_data}"
fi

BACKUP_DIR="${MANGO_BACKUP_DIR:-${INFRA_DIR}/backups}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
BUNDLE="${BACKUP_DIR}/mango-vpn-${STAMP}"
ARCHIVE="${BUNDLE}.tar.gz"

USE_EXTERNAL=0
if [[ -n "${DATABASE_URL:-}" && "${MANGO_DATABASE_EXTERNAL:-0}" == 1 ]]; then USE_EXTERNAL=1; fi
if [[ -n "${DATABASE_URL:-}" && "$DATABASE_URL" != *"@postgres:"* && "$DATABASE_URL" != *"@postgres/"* && "$DATABASE_URL" != *"@localhost:"* && "$DATABASE_URL" != *"@127.0.0.1:"* ]]; then USE_EXTERNAL=1; fi

if (( DRY_RUN )); then
  echo "DRY RUN: would create ${ARCHIVE}, dump PostgreSQL, snapshot NetBird volume ${VOLUME}, and retain ${KEEP} bundles."
  echo "DRY RUN: quiesce netbird-server=${QUIESCE} (pass --no-quiesce to disable)."
  exit 0
fi

command -v docker >/dev/null 2>&1 || die "docker is required."
docker volume inspect "${VOLUME}" >/dev/null 2>&1 \
  || die "NetBird volume '${VOLUME}' not found. Start the stack first (docker compose ${COMPOSE_FILES[*]} --profile companion up -d) or set NETBIRD_VOLUME_NAME."

mkdir -p "$BACKUP_DIR" "$BUNDLE"

STOPPED_NETBIRD=0
restart_netbird() {
  [[ "${STOPPED_NETBIRD:-0}" == 1 ]] || return 0
  if docker compose "${COMPOSE_FILES[@]}" start netbird-server >/dev/null 2>&1; then
    STOPPED_NETBIRD=0
    echo "Restarted netbird-server."
  else
    echo "WARNING: could not auto-restart netbird-server; run: docker compose ${COMPOSE_FILES[*]} up -d netbird-server" >&2
  fi
}
cleanup() {
  local rc=$?
  restart_netbird || true
  rm -rf "${BUNDLE}" 2>/dev/null || true
  exit "${rc}"
}
trap cleanup EXIT

if (( USE_EXTERNAL )); then
  echo "Dumping PostgreSQL from configured external endpoint..."
  docker run --rm -i -e DATABASE_URL postgres:"${POSTGRES_TAG:-16-alpine}" \
    sh -c 'pg_dump --clean --if-exists --format=plain --no-owner --no-privileges "$DATABASE_URL"' \
    | gzip -c > "${BUNDLE}/postgres.sql.gz"
else
  echo "Dumping PostgreSQL from local compose service..."
  docker compose "${COMPOSE_FILES[@]}" exec -T postgres \
    pg_dump -U "${POSTGRES_USER:-mango}" -d "${POSTGRES_DB:-mango_companion}" \
    --clean --if-exists --format=plain --no-owner --no-privileges \
    | gzip -c > "${BUNDLE}/postgres.sql.gz"
fi

# Quiesce netbird-server so the SQLite files are not mid-write during the tar.
if (( QUIESCE )); then
  if [[ -n "$(docker compose "${COMPOSE_FILES[@]}" ps -q netbird-server 2>/dev/null)" ]]; then
    echo "Quiescing netbird-server for a consistent SQLite snapshot..."
    docker compose "${COMPOSE_FILES[@]}" stop netbird-server
    STOPPED_NETBIRD=1
  fi
fi

docker run --rm -i -v "${VOLUME}:/source:ro" -v "${BUNDLE}:/backup" alpine:3.20 \
  sh -c 'tar czf /backup/netbird-data.tar.gz -C /source .'

restart_netbird

(cd "$BUNDLE" && sha256sum postgres.sql.gz netbird-data.tar.gz > SHA256SUMS)
tar czf "$ARCHIVE" -C "$BACKUP_DIR" "$(basename "$BUNDLE")"

# Rotation: BusyBox-portable `ls -1t` instead of GNU `find -printf`.
if (( KEEP > 0 )); then
  shopt -s nullglob
  ARCHIVES=("${BACKUP_DIR}"/mango-vpn-*.tar.gz)
  shopt -u nullglob
  if (( ${#ARCHIVES[@]} > KEEP )); then
    # filenames are controlled (mango-vpn-<timestamp>.tar.gz), so ls -1t is safe
    # shellcheck disable=SC2012
    mapfile -t OLD < <(ls -1t "${ARCHIVES[@]}" | tail -n +$((KEEP + 1)))
    (( ${#OLD[@]} == 0 )) || rm -f -- "${OLD[@]}"
  fi
fi

echo "OK: backup bundle created at ${ARCHIVE}"
