#!/usr/bin/env bash
# Restore a backup-data.sh bundle after validating its SHA256 manifest.
#
# Runs on the Docker host: it uses `docker run -v` against the NetBird state
# volume, so the resolved NetBird volume must exist on this host. Writer
# containers are stopped for the duration and restarted by an EXIT trap.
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
usage() { echo "Usage: restore-data.sh [--dry-run] --yes BACKUP.tar.gz"; }

load_env
DRY_RUN=0
CONFIRM=0
ARCHIVE=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --dry-run) DRY_RUN=1 ;;
    --yes) CONFIRM=1 ;;
    --help|-h) usage; exit 0 ;;
    --) shift; ARCHIVE="${1:-}"; break ;;
    -*) die "unknown option: $1 (use --help)" ;;
    *)
      if [[ -z "$ARCHIVE" ]]; then ARCHIVE="$1"; else die "one backup only."; fi
      ;;
  esac
  shift
done
[[ -n "$ARCHIVE" && -f "$ARCHIVE" ]] || { usage >&2; die "backup .tar.gz path is required."; }
(( CONFIRM || DRY_RUN )) || die "restore is destructive; pass --yes (or --dry-run)."

# ---------------------------------------------------------------------------
# Resolve the NetBird data volume consistently with the active Compose stack
# (identical to backup-data.sh).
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

USE_EXTERNAL=0
if [[ -n "${DATABASE_URL:-}" && "${MANGO_DATABASE_EXTERNAL:-0}" == 1 ]]; then USE_EXTERNAL=1; fi
if [[ -n "${DATABASE_URL:-}" && "$DATABASE_URL" != *"@postgres:"* && "$DATABASE_URL" != *"@postgres/"* && "$DATABASE_URL" != *"@localhost:"* && "$DATABASE_URL" != *"@127.0.0.1:"* ]]; then USE_EXTERNAL=1; fi

TMP_DIR="$(mktemp -d)"
STOPPED_WRITERS=()
restart_writers() {
  (( ${#STOPPED_WRITERS[@]} )) || return 0
  echo "Restarting writer services: ${STOPPED_WRITERS[*]}"
  docker compose --profile companion "${COMPOSE_FILES[@]}" start "${STOPPED_WRITERS[@]}" >/dev/null 2>&1 \
    || echo "WARNING: could not auto-restart: ${STOPPED_WRITERS[*]}; run: docker compose --profile companion ${COMPOSE_FILES[*]} up -d" >&2
}
cleanup() {
  local rc=$?
  restart_writers || true
  rm -rf "${TMP_DIR}" 2>/dev/null || true
  exit "${rc}"
}
trap cleanup EXIT

tar xzf "$ARCHIVE" -C "$TMP_DIR"
BUNDLE="$(find "$TMP_DIR" -mindepth 1 -maxdepth 1 -type d -print -quit)"
[[ -n "$BUNDLE" ]] || die "invalid backup bundle."
(cd "$BUNDLE" && sha256sum -c SHA256SUMS)
if (( DRY_RUN )); then
  echo "DRY RUN: manifest is valid; would restore PostgreSQL and NetBird volume ${VOLUME}."
  exit 0
fi
command -v docker >/dev/null 2>&1 || die "docker is required."

# Stop writer containers before mutating PostgreSQL or the NetBird volume.
for svc in netbird-server companion companion-poller; do
  if [[ -n "$(docker compose --profile companion "${COMPOSE_FILES[@]}" ps -q "$svc" 2>/dev/null)" ]]; then
    docker compose --profile companion "${COMPOSE_FILES[@]}" stop "$svc"
    STOPPED_WRITERS+=("$svc")
  fi
done

echo "Restoring PostgreSQL..."
if (( USE_EXTERNAL )); then
  gunzip -c "${BUNDLE}/postgres.sql.gz" | docker run --rm -i -e DATABASE_URL postgres:"${POSTGRES_TAG:-16-alpine}" \
    sh -c 'psql -v ON_ERROR_STOP=1 -1 "$DATABASE_URL"'
else
  gunzip -c "${BUNDLE}/postgres.sql.gz" | docker compose "${COMPOSE_FILES[@]}" exec -T postgres \
    psql -U "${POSTGRES_USER:-mango}" -d "${POSTGRES_DB:-mango_companion}" -v ON_ERROR_STOP=1 -1
fi

echo "Restoring NetBird state volume ${VOLUME}..."
docker run --rm -i -v "${VOLUME}:/target" -v "${BUNDLE}:/backup:ro" alpine:3.20 \
  sh -c 'find /target -mindepth 1 -maxdepth 1 -exec rm -rf {} + && tar xzf /backup/netbird-data.tar.gz -C /target'

echo "OK: restore completed. Verify with: docker compose -f infra/docker-compose.yml ps; docker compose -f infra/docker-compose.yml logs --tail=50 netbird-server postgres"
