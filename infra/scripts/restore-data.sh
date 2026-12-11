#!/usr/bin/env bash
# Restore a backup-data.sh bundle after validating its SHA256 manifest.
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"; INFRA_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"; ENV_FILE="${INFRA_DIR}/.env"
load_env() { [[ -f "$ENV_FILE" ]] || return 0; while IFS= read -r line || [[ -n "$line" ]]; do line="${line#${line%%[![:space:]]*}}"; [[ -z "$line" || "$line" == \#* || "$line" != *=* ]] && continue; local key="${line%%=*}" value="${line#*=}"; [[ "$key" =~ ^[A-Za-z_][A-Za-z0-9_]*$ && -z "${!key+x}" ]] || continue; value="${value#\"}"; value="${value%\"}"; value="${value#\'}"; value="${value%\'}"; export "${key}=${value}"; done < "$ENV_FILE"; }
usage() { echo "Usage: restore-data.sh [--dry-run] --yes BACKUP.tar.gz"; }
load_env; DRY_RUN=0; CONFIRM=0; ARCHIVE=""
while [[ $# -gt 0 ]]; do case "$1" in --dry-run) DRY_RUN=1;; --yes) CONFIRM=1;; --help|-h) usage; exit 0;; --) shift; ARCHIVE="${1:-}"; break;; -*) echo "ERROR: unknown option: $1" >&2; usage >&2; exit 2;; *) [[ -z "$ARCHIVE" ]] && ARCHIVE="$1" || { echo "ERROR: one backup only." >&2; exit 2; };; esac; shift; done
[[ -n "$ARCHIVE" && -f "$ARCHIVE" ]] || { echo "ERROR: backup .tar.gz path is required." >&2; usage >&2; exit 2; }
(( CONFIRM || DRY_RUN )) || { echo "ERROR: restore is destructive; pass --yes (or --dry-run)." >&2; exit 1; }
VOLUME="${NETBIRD_VOLUME_NAME:-${COMPOSE_PROJECT_NAME:-mango-vpn-local}_netbird_data}"; TMP_DIR="$(mktemp -d)"; trap 'rm -rf "$TMP_DIR"' EXIT
USE_EXTERNAL=0
if [[ -n "${DATABASE_URL:-}" && "${MANGO_DATABASE_EXTERNAL:-0}" == 1 ]]; then USE_EXTERNAL=1; fi
if [[ -n "${DATABASE_URL:-}" && "${DATABASE_URL}" != *"@postgres:"* && "${DATABASE_URL}" != *"@postgres/"* && "${DATABASE_URL}" != *"@localhost:"* && "${DATABASE_URL}" != *"@127.0.0.1:"* ]]; then USE_EXTERNAL=1; fi
tar xzf "$ARCHIVE" -C "$TMP_DIR"; BUNDLE="$(find "$TMP_DIR" -mindepth 1 -maxdepth 1 -type d -print -quit)"; [[ -n "$BUNDLE" ]] || { echo "ERROR: invalid backup bundle." >&2; exit 1; }
(cd "$BUNDLE" && sha256sum -c SHA256SUMS)
if (( DRY_RUN )); then echo "DRY RUN: manifest is valid; would restore PostgreSQL and NetBird volume ${VOLUME}."; exit 0; fi
command -v docker >/dev/null || { echo "ERROR: docker is required." >&2; exit 1; }
echo "Restoring PostgreSQL..."
if (( USE_EXTERNAL )); then
  gunzip -c "${BUNDLE}/postgres.sql.gz" | docker run --rm -i -e DATABASE_URL postgres:"${POSTGRES_TAG:-16-alpine}" sh -c 'psql "$DATABASE_URL"'
else
  gunzip -c "${BUNDLE}/postgres.sql.gz" | docker compose -f "${INFRA_DIR}/docker-compose.yml" exec -T postgres psql -U "${POSTGRES_USER:-mango}" -d "${POSTGRES_DB:-mango_companion}"
fi
echo "Restoring NetBird state volume..."
docker run --rm -i -v "${VOLUME}:/target" -v "${BUNDLE}:/backup:ro" alpine:3.20 sh -c 'find /target -mindepth 1 -maxdepth 1 -exec rm -rf {} + && tar xzf /backup/netbird-data.tar.gz -C /target'
echo "OK: restore completed. Verify with: docker compose -f infra/docker-compose.yml ps; docker compose -f infra/docker-compose.yml logs --tail=50 netbird-server postgres"
