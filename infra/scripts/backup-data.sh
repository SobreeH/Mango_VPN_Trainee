#!/usr/bin/env bash
# Create a portable PostgreSQL and NetBird state backup bundle.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"; INFRA_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
ENV_FILE="${INFRA_DIR}/.env"
load_env() { [[ -f "$ENV_FILE" ]] || return 0; while IFS= read -r line || [[ -n "$line" ]]; do line="${line#${line%%[![:space:]]*}}"; [[ -z "$line" || "$line" == \#* || "$line" != *=* ]] && continue; local key="${line%%=*}" value="${line#*=}"; [[ "$key" =~ ^[A-Za-z_][A-Za-z0-9_]*$ && -z "${!key+x}" ]] || continue; value="${value#\"}"; value="${value%\"}"; value="${value#\'}"; value="${value%\'}"; export "${key}=${value}"; done < "$ENV_FILE"; }
usage() { echo "Usage: backup-data.sh [--dry-run] [--keep N] [--help]"; }
load_env; DRY_RUN=0; KEEP="${MANGO_BACKUP_KEEP:-14}"
while [[ $# -gt 0 ]]; do case "$1" in --dry-run) DRY_RUN=1;; --keep) shift; KEEP="${1:-}";; --help|-h) usage; exit 0;; *) echo "ERROR: unknown option: $1" >&2; usage >&2; exit 2;; esac; shift; done
[[ "$KEEP" =~ ^[0-9]+$ ]] || { echo "ERROR: --keep must be a non-negative integer." >&2; exit 2; }
BACKUP_DIR="${MANGO_BACKUP_DIR:-${INFRA_DIR}/backups}"; VOLUME="${NETBIRD_VOLUME_NAME:-${COMPOSE_PROJECT_NAME:-mango-vpn-local}_netbird_data}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"; BUNDLE="${BACKUP_DIR}/mango-vpn-${STAMP}"; ARCHIVE="${BUNDLE}.tar.gz"
USE_EXTERNAL=0
if [[ -n "${DATABASE_URL:-}" && "${MANGO_DATABASE_EXTERNAL:-0}" == 1 ]]; then USE_EXTERNAL=1; fi
if [[ -n "${DATABASE_URL:-}" && "${DATABASE_URL}" != *"@postgres:"* && "${DATABASE_URL}" != *"@postgres/"* && "${DATABASE_URL}" != *"@localhost:"* && "${DATABASE_URL}" != *"@127.0.0.1:"* ]]; then USE_EXTERNAL=1; fi
if (( DRY_RUN )); then echo "DRY RUN: would create ${ARCHIVE}, dump PostgreSQL, snapshot volume ${VOLUME}, and retain ${KEEP} bundles."; exit 0; fi
command -v docker >/dev/null || { echo "ERROR: docker is required." >&2; exit 1; }; mkdir -p "$BACKUP_DIR" "$BUNDLE"; trap 'rm -rf "$BUNDLE"' EXIT

if (( USE_EXTERNAL )); then
  echo "Dumping PostgreSQL from configured external endpoint..."
  docker run --rm -i -e DATABASE_URL postgres:"${POSTGRES_TAG:-16-alpine}" sh -c 'pg_dump --format=plain --no-owner --no-privileges "$DATABASE_URL"' | gzip -c > "${BUNDLE}/postgres.sql.gz"
else
  echo "Dumping PostgreSQL from local compose service..."
  docker compose -f "${INFRA_DIR}/docker-compose.yml" exec -T postgres pg_dump -U "${POSTGRES_USER:-mango}" -d "${POSTGRES_DB:-mango_companion}" --format=plain --no-owner --no-privileges | gzip -c > "${BUNDLE}/postgres.sql.gz"
fi
docker run --rm -i -v "${VOLUME}:/source:ro" -v "${BUNDLE}:/backup" alpine:3.20 sh -c 'tar czf /backup/netbird-data.tar.gz -C /source .'
(cd "$BUNDLE" && sha256sum postgres.sql.gz netbird-data.tar.gz > SHA256SUMS)
tar czf "$ARCHIVE" -C "$BACKUP_DIR" "$(basename "$BUNDLE")"; rm -rf "$BUNDLE"; trap - EXIT
if (( KEEP > 0 )); then mapfile -t OLD < <(find "$BACKUP_DIR" -maxdepth 1 -type f -name 'mango-vpn-*.tar.gz' -printf '%T@ %p\n' | sort -rn | tail -n +$((KEEP + 1)) | cut -d' ' -f2-); ((${#OLD[@]} == 0)) || rm -f -- "${OLD[@]}"; fi
echo "OK: backup bundle created at ${ARCHIVE}"
