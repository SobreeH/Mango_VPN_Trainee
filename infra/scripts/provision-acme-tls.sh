#!/usr/bin/env bash
# Provision or renew the production Let's Encrypt certificate without installing
# certbot on the host. The certificate contains both public MANGO hostnames.
#
# First issuance (no existing certificate) uses the HTTP-01 standalone challenge
# and must run BEFORE `docker compose up` because it binds host TCP :80.
# Renewals use the HTTP-01 webroot challenge through the running Nginx container
# and reload Nginx afterwards. This script uses `docker run -v` host mounts, so
# it must run on the Docker host (or via the containerized infra-tools runner
# with the host docker socket mounted).
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
INFRA_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
ENV_FILE="${INFRA_DIR}/.env"
CERTBOT_IMAGE="certbot/certbot:v3.2.0"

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

usage() {
  cat <<'EOF'
Usage: provision-acme-tls.sh [--dry-run] [--staging] [--renew] [--help]

First issuance uses certbot certonly --standalone (binds host :80 and must run
before `docker compose up`). Renewals use certbot certonly --webroot through the
running Nginx container. Required variables:
  ACME_EMAIL, and MANGO_PUBLIC_DOMAIN or both MANGO_ADMIN_HOST/MANGO_PORTAL_HOST
Optional: ACME_CERT_DIR, ACME_WEBROOT_DIR, ACME_CERT_NAME
EOF
}

load_env
DRY_RUN=0; STAGING=0; RENEW=0
while [[ $# -gt 0 ]]; do
  case "$1" in
    --dry-run) DRY_RUN=1 ;;
    --staging) STAGING=1 ;;
    --renew) RENEW=1 ;;
    --help|-h) usage; exit 0 ;;
    *) echo "ERROR: unknown option: $1" >&2; usage >&2; exit 2 ;;
  esac
  shift
done

ACME_EMAIL="${ACME_EMAIL:-}"
PUBLIC_DOMAIN="${MANGO_PUBLIC_DOMAIN:-}"
ADMIN_HOST="${MANGO_ADMIN_HOST:-}"
PORTAL_HOST="${MANGO_PORTAL_HOST:-}"
if [[ -n "$PUBLIC_DOMAIN" ]]; then
  ADMIN_HOST="${ADMIN_HOST:-admin.${PUBLIC_DOMAIN}}"
  PORTAL_HOST="${PORTAL_HOST:-portal.${PUBLIC_DOMAIN}}"
fi
if [[ -z "$ACME_EMAIL" || -z "$ADMIN_HOST" || -z "$PORTAL_HOST" ]]; then
  echo "ERROR: set ACME_EMAIL and MANGO_PUBLIC_DOMAIN (or both MANGO_ADMIN_HOST and MANGO_PORTAL_HOST)." >&2
  exit 1
fi

CERT_DIR="${ACME_CERT_DIR:-${INFRA_DIR}/.letsencrypt}"
WEBROOT_DIR="${ACME_WEBROOT_DIR:-${INFRA_DIR}/.acme-webroot}"
CERT_NAME="${ACME_CERT_NAME:-mango-vpn}"
mkdir -p "$CERT_DIR" "$WEBROOT_DIR"
chmod 700 "$CERT_DIR" "$WEBROOT_DIR"

FULLCHAIN="${CERT_DIR}/live/${CERT_NAME}/fullchain.pem"

# Auto-detect first issuance vs renewal unless --renew asserts a renewal.
if [[ -f "${FULLCHAIN}" ]]; then
  RENEWAL=1
elif (( RENEW )); then
  echo "ERROR: --renew requested but no certificate was found at ${FULLCHAIN}; run the first issuance (without --renew)." >&2
  exit 1
else
  RENEWAL=0
fi

if (( DRY_RUN )); then
  if (( RENEWAL )); then
    echo "DRY RUN: renewal detected (${FULLCHAIN} exists); would run certbot certonly --webroot -w /var/www/certbot and reload Nginx (staging=${STAGING})."
  else
    echo "DRY RUN: first issuance detected (no ${FULLCHAIN}); would run certbot certonly --standalone binding host :80 before 'docker compose up' (staging=${STAGING})."
  fi
  echo "DRY RUN: certificate directory=${CERT_DIR}; webroot directory=${WEBROOT_DIR}."
  exit 0
fi

command -v docker >/dev/null 2>&1 || { echo "ERROR: docker is required." >&2; exit 1; }

STAGING_ARGS=()
(( STAGING )) && STAGING_ARGS+=(--staging)

COMMON_ARGS=(certonly
  --cert-name "${CERT_NAME}"
  --email "${ACME_EMAIL}"
  --agree-tos --no-eff-email
  -d "${ADMIN_HOST}" -d "${PORTAL_HOST}")

nginx_running() {
  local running
  running="$(docker compose -f "${INFRA_DIR}/docker-compose.yml" -f "${INFRA_DIR}/docker-compose.prod.yml" \
    ps --status running --services nginx 2>/dev/null || true)"
  [[ "${running}" == nginx ]]
}

reload_nginx() {
  if nginx_running; then
    docker compose -f "${INFRA_DIR}/docker-compose.yml" -f "${INFRA_DIR}/docker-compose.prod.yml" \
      exec -T nginx nginx -s reload
    echo "OK: nginx reloaded."
  else
    echo "OK: certificate provisioned; start the production compose stack to load it."
  fi
}

if (( RENEWAL )); then
  echo "Renewing ACME certificate for ${ADMIN_HOST} and ${PORTAL_HOST} via webroot HTTP-01..."
  docker run --rm -i \
    -v "${CERT_DIR}:/etc/letsencrypt" \
    -v "${WEBROOT_DIR}:/var/www/certbot" \
    "${CERTBOT_IMAGE}" "${STAGING_ARGS[@]}" \
    certonly --webroot -w /var/www/certbot --keep-until-expiring "${COMMON_ARGS[@]}"
  reload_nginx
else
  echo "Requesting first ACME certificate for ${ADMIN_HOST} and ${PORTAL_HOST} via standalone HTTP-01 (host :80)..."
  if nginx_running; then
    echo "ERROR: host TCP :80 is held by the running Nginx; stop it before the standalone challenge:" >&2
    echo "       docker compose -f infra/docker-compose.yml -f infra/docker-compose.prod.yml --profile companion stop nginx" >&2
    exit 1
  fi
  docker run --rm -i -p 80:80 \
    -v "${CERT_DIR}:/etc/letsencrypt" \
    "${CERTBOT_IMAGE}" "${STAGING_ARGS[@]}" \
    certonly --standalone "${COMMON_ARGS[@]}"
  echo "OK: certificate issued; start the production compose stack to serve it:"
  echo "     docker compose -f infra/docker-compose.yml -f infra/docker-compose.prod.yml --profile companion up -d"
fi
