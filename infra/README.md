# MANGO VPN — Phase 1 Local Infrastructure (`infra/`)

Runs the unmodified **NetBird Self-Hosted** control plane (`netbirdio/netbird-server:0.84.1` + `netbirdio/dashboard:v2.100.0`), **Nginx** reverse proxy (`nginx:1.27-alpine`), and **PostgreSQL** (`postgres:16-alpine` for `mango_companion`) per [ADR-0003](../docs/adr/0003-open-source-vpn-foundation.md) and [contracts/netbird-integration.md](../contracts/netbird-integration.md).

> **AGPLv3 Guardrail**: Both NetBird containers run completely unmodified upstream images. Company branding is applied strictly via Nginx `sub_filter` serving `/mango-theme/theme.css`.

---

## 1. Initial Setup

```bash
cp infra/.env.example infra/.env
```

Edit `infra/.env` and replace the placeholder secrets (never commit `infra/.env`):

```bash
# Generate local secrets
openssl rand -base64 32   # -> NB_AUTH_SECRET
openssl rand -hex 32      # -> OIDC_CLIENT_SECRET
openssl rand -hex 32      # -> SESSION_SECRET
```

Start the core infrastructure stack:

```bash
docker compose -f infra/docker-compose.yml up -d
```

> **Note**: On first boot, `netbird-server` downloads `GeoLite2-City` and `geonames` (~30–90s). Wait until OIDC discovery returns HTTP 200:
> ```bash
> curl -sf http://admin.mango.localhost:8080/oauth2/.well-known/openid-configuration | head -n 5
> ```

---

## 2. One-Time Initial Admin Account & Service PAT

1. Open **Admin Dashboard** at `http://admin.mango.localhost:8080/`, complete the one-time local Admin user setup form, and **sign in once** so NetBird initializes the account record in `store.db` (required before `admin mfa enable`).
2. In **Admin Dashboard**, go to **Team → Users → Service Users** (or **Personal Access Tokens**), create a service token for the standalone `vpn_sessions` poller, and paste it into `infra/.env` as:
   ```dotenv
   NETBIRD_API_TOKEN=<your-service-pat>
   ```

---

## 3. Bootstrap TOTP MFA, `mango-companion` OIDC Client & 8-Hour Peer Session Expiration

Run the idempotent bootstrap script:

```bash
./infra/scripts/bootstrap-auth.sh
```

This script performs and verifies all Phase 1 auth requirements:
1. **RFC 6238 TOTP MFA**: Runs `netbird-server admin mfa enable` and verifies `admin mfa status`.
2. **Confidential OIDC Client + PKCE (`mango-companion`)**: Calls `infra/scripts/register-oidc-client.sh` to register `mango-companion` with redirect URI `http://portal.mango.localhost:8080/api/auth/callback` in NetBird's embedded Dex SQLite store (`/var/lib/netbird/idp.db`), and verifies `/oauth2/auth` accepts the client + PKCE challenge (`HTTP 302`).
3. **Service PAT Check**: Verifies `GET http://admin.mango.localhost:8080/api/peers` returns `HTTP 200` using `Authorization: Token $NETBIRD_API_TOKEN`.
4. **Peer Session Expiration (8h TTL)**: Enables `peer_login_expiration_enabled: true` with `peer_login_expiration: 28800` (8 hours) via NetBird's `/api/accounts` API.

### Testing Admin MFA Reset

If a user loses their authenticator device, an Admin can reset their TOTP MFA enrollment:

```bash
./infra/scripts/bootstrap-auth.sh --reset-mfa alice@company.local
```

(Or directly via `docker compose -f infra/docker-compose.yml exec netbird-server /go/bin/netbird-server admin user reset-mfa --config /etc/netbird/config.yaml --email alice@company.local`.)

---

## 4. Seed & Verify Baseline `VPN Policy` Rules and `nb_version_check`

Once `NETBIRD_API_TOKEN` is set in `infra/.env`, seed the baseline Phase 1 groups (`Admin`, `User`), private CIDR resources (`10.10.0.0/16`, `10.10.20.0/24`), minimum Windows VPN Client posture check (`nb_version_check >= 0.35.0`), and `VPN Policy` rules:

```bash
# Idempotent seed (safe to re-run)
./infra/scripts/seed-policies.sh

# Verify GET /api/groups, /api/networks, /api/posture-checks, and /api/policies
./infra/scripts/verify-policies.sh
```

---

## 5. Verification Commands

```bash
# 1. Embedded Dex OIDC discovery -> HTTP 200
curl -s -o /dev/null -w "%{http_code}\n" http://admin.mango.localhost:8080/oauth2/.well-known/openid-configuration

# 2. Unauthenticated API boundary -> HTTP 401
curl -s -o /dev/null -w "%{http_code}\n" http://admin.mango.localhost:8080/api/users

# 3. Authenticated service PAT check -> HTTP 200
source infra/.env
curl -s -o /dev/null -w "%{http_code}\n" \
  -H "Authorization: Token ${NETBIRD_API_TOKEN}" \
  http://admin.mango.localhost:8080/api/peers
```

---

## 6. Integrating Track A (`apps/companion/` + `theme/`) for Phase 1 E2E (`#83`)

Once Track A's `theme/` and `apps/companion/` have merged to `main`:

1. Set `MANGO_THEME_DIR=../theme` in `infra/.env`.
2. Start the full stack including `companion` and standalone `companion-poller`:
   ```bash
   docker compose -f infra/docker-compose.yml --profile companion up -d --build
   ```
3. Access:
   - **Companion Portal**: `http://portal.mango.localhost:8080`
   - **Admin Dashboard**: `http://admin.mango.localhost:8080`
