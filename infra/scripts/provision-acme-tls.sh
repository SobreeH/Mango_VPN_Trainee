#!/usr/bin/env bash
# Provision or renew the production Let's Encrypt certificate without installing
# certbot on the host. The certificate contains both public MANGO hostnames.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
INFRA_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
ENV_FILE="${INFRA_DIR}/.env"

load_env() {
  [[ -f "$ENV_FILE" ]] || return 0
  while IFS= read -r line || [[ -n "$line" ]]; do
    line="${line#${line%%[![:space:]]*}}"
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

Uses certbot/certbot and the HTTP-01 webroot challenge. Required variables:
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

if (( DRY_RUN )); then
  if (( RENEW )); then
    echo "DRY RUN: would run certbot renew with webroot /var/www/certbot (staging=${STAGING})."
  else
    echo "DRY RUN: would request ${CERT_NAME} for ${ADMIN_HOST} and ${PORTAL_HOST} with webroot /var/www/certbot (staging=${STAGING})."
  fi
  echo "DRY RUN: certificate directory=${CERT_DIR}; webroot directory=${WEBROOT_DIR}."
  exit 0
fi

CERTBOT=(docker run --rm -i
  -v "${CERT_DIR}:/etc/letsencrypt"
  -v "${WEBROOT_DIR}:/var/www/certbot"
  certbot/certbot)
if (( STAGING )); then CERTBOT+=(--staging); fi

if (( RENEW )); then
  echo "Provisioning ACME renewals (certificate values are not printed)..."
  "${CERTBOT[@]}" renew --webroot -w /var/www/certbot
else
  echo "Requesting ACME certificate for ${ADMIN_HOST} and ${PORTAL_HOST}..."
  ARGS=(certonly --webroot -w /var/www/certbot --cert-name "$CERT_NAME"
    --email "$ACME_EMAIL" --agree-tos --no-eff-email -d "$ADMIN_HOST" -d "$PORTAL_HOST")
  "${CERTBOT[@]}" "${ARGS[@]}"
fi

if (( ! DRY_RUN )); then
  RUNNING_NGINX="$(docker compose -f "${INFRA_DIR}/docker-compose.yml" -f "${INFRA_DIR}/docker-compose.prod.yml" \
    ps --status running --services nginx 2>/dev/null || true)"
  if [[ "$RUNNING_NGINX" == nginx ]]; then
    docker compose -f "${INFRA_DIR}/docker-compose.yml" -f "${INFRA_DIR}/docker-compose.prod.yml" \
      exec -T nginx nginx -s reload
    echo "OK: nginx reloaded."
  else
    echo "OK: certificate provisioned; start the production compose stack to load it."
  fi
fi
