# MANGO VPN — Companion Portal (`apps/companion/`)

> **Track**: Track A (`apps/companion/**`, `theme/**`)  
> **Architecture & Contracts**: [ADR-0003](../../docs/adr/0003-open-source-vpn-foundation.md) · [ADR-0004](../../docs/adr/0004-phase2-gns3-lab-architecture.md) · [ADR-0005](../../docs/adr/0005-phase3-aws-and-sso-architecture.md) · [`contracts/netbird-integration.md`](../../contracts/netbird-integration.md) · [`GLOSSARY.md`](../../GLOSSARY.md)

The **Companion Portal** is the company-branded Next.js (App Router + TypeScript) end-user web application for MANGO VPN. It lets authenticated users view Windows **Device** status, copy their assigned static **VPN Peer** IP address, check **Posture Check** compliance (minimum Windows VPN Client version), download the Windows VPN Client, and browse/export **VPN Session** history in Thai (`th`) and English (`en`). Administrators also get an organization-wide overview, **Audit Event** viewer, and quick link to the upstream NetBird **Admin Dashboard**.

> **AGPLv3 & Security Boundary**: `apps/companion/` communicates exclusively with unmodified NetBird containers over the NetBird HTTP REST API. It never vendors or modifies `netbird-server` or `netbirdio/dashboard` source code, never logs raw tokens/cookies/passwords/`DATABASE_URL`, and enforces strict `Admin` RBAC on **Audit Event** endpoints.

---

## 1. Standalone Local Development (`NETBIRD_API_MODE=mock`)

You can run the **Companion Portal** independently of Track B (`infra/`) using deterministic mock fixtures and a local PostgreSQL container (`apps/companion/docker-compose.dev.yml`).

### Prerequisites
- Node.js 20+ and npm
- Docker Desktop (Windows/macOS) or Docker Engine (Linux) for local PostgreSQL (optional — when `DATABASE_URL` is omitted in `mock` mode, an in-memory seed repository is used automatically)

### Setup & Run

**Windows (PowerShell 5.1+):**
```powershell
# 1. Start local PostgreSQL 16 (optional if using in-memory seed data)
docker compose -f apps/companion/docker-compose.dev.yml up -d

# 2. Install dependencies & configure local .env
cd apps/companion
Copy-Item .env.example .env
npm ci

# 3. Run Drizzle SQL migrations against PostgreSQL
npm run db:migrate

# 4. Start the Next.js dev server on http://localhost:3000
npm run dev
```

**Linux / macOS (Bash):**
```bash
# 1. Start local PostgreSQL 16 (optional if using in-memory seed data)
docker compose -f apps/companion/docker-compose.dev.yml up -d

# 2. Install dependencies & configure local .env
cd apps/companion
cp .env.example .env
npm ci

# 3. Run Drizzle SQL migrations against PostgreSQL
npm run db:migrate

# 4. Start the Next.js dev server on http://localhost:3000
npm run dev
```

In `NETBIRD_API_MODE=mock`, the **Companion Portal** includes a dev-only user switcher (`Alice (User)`, `Admin`, `Signed Out`) so you can test `User`, `Admin`, and unauthenticated views offline.

---

## 2. Integrated `live` Mode with `infra/`

When running the full MANGO VPN stack via Track B (`infra/docker-compose.yml`), Nginx routes traffic by hostname:

| URL | Target | Purpose |
| :--- | :--- | :--- |
| `http://portal.mango.localhost:8080/` | `companion:3000` | **Companion Portal** UI (`th`/`en`) & `/api/companion/*` |
| `http://admin.mango.localhost:8080/` | `dashboard:80` | Unmodified NetBird **Admin Dashboard** + `/mango-theme/theme.css` |
| `http://admin.mango.localhost:8080/oauth2/*` | `netbird-server:80` | Embedded Dex OIDC issuer (Phase 1–2) |
| `http://admin.mango.localhost:8080/api/*` | `netbird-server:80` | NetBird Management REST API |

Key `live` mode behaviors:
- **OIDC Authorization Code + PKCE**: Users sign in via `/api/auth/login` → `${APP_PUBLIC_URL}/api/auth/callback`, storing an HMAC-SHA256 signed HTTP-only `mango_session` cookie.
- **Role Resolution**: Matches the authenticated OIDC email against NetBird `GET /api/users`. Unprovisioned SSO users fall back safely to least-privilege `User` role with a guided onboarding banner; blocked users are rejected.
- **Internal PKI / Phase 2 TLS**: `infra/docker-compose.tls.yml` mounts the lab Root CA at `/etc/ssl/mango/ca.crt:ro` and sets `NODE_EXTRA_CA_CERTS=/etc/ssl/mango/ca.crt` (never set `NODE_TLS_REJECT_UNAUTHORIZED=0`).
- **Phase 3 Corporate SSO**: Set `AUTH_PROVIDER_LABEL` (e.g., `"Microsoft Entra ID"`) to display the corporate identity provider label on the sign-in CTA.
- **Upstream Resilience**: If NetBird REST endpoints (`GET /api/peers`, `GET /api/users`, `GET /api/posture-checks`, `GET /api/events/audit`) time out or return `5xx`, the **Companion Portal** logs a secret-safe warning via `src/lib/logger.ts`, displays a localized (`th`/`en`) degraded-connectivity banner (`role="status"`, `aria-live="polite"`), and continues serving **VPN Session** history from PostgreSQL instead of crashing with HTTP 500.

---

## 3. Drizzle ORM Migrations (`vpn_sessions`)

Database schema is defined in [`src/db/schema.ts`](src/db/schema.ts) and managed with Drizzle ORM + `drizzle-kit` SQL migrations under `drizzle/`.

| Command | Purpose |
| :--- | :--- |
| `npm run db:generate` | Generate a new SQL migration from schema changes in `src/db/schema.ts` |
| `npm run db:migrate` | Apply pending SQL migrations in `drizzle/` to `DATABASE_URL` |

### `Device` vs. `Routing Peer` Filtering Invariant
Headless Linux **Routing Peer** nodes (enrolled via Setup Keys with `user_id: ""` or belonging to group `"MANGO-Routers"`) are strictly excluded by `src/lib/netbird/peer-filter.ts` from both the **Companion Portal** **Device** directory and `vpn_sessions` recording.

---

## 4. Standalone 30-Second `VPN Session` Poller (`npm run poller`)

The **VPN Session** poller runs as a **separate standalone process/container** (`src/poller/index.ts`), never inside Next.js `instrumentation.ts`, to avoid duplicate timers across hot-reloads or replicas.

```bash
cd apps/companion
npm run poller
```

Every `SESSION_POLL_INTERVAL_SECONDS` (default `30`), the poller:
1. Fetches peers and users from NetBird REST API (`GET /api/peers`, `GET /api/users`).
2. Filters out infrastructure **Routing Peers**.
3. Opens `'active'` rows in `vpn_sessions` when a user **Device** connects (`connected: true`, `login_expired: false`).
4. Closes open `'active'` rows as `'disconnected'` when a **Device** disconnects or is revoked, or as `'expired'` when `login_expired: true` (8-hour MFA session TTL).
5. Recovers stale `'active'` rows on poller startup.

---

## 5. Environment Variables Contract

All runtime configuration is loaded from environment variables matching [`contracts/netbird-integration.md`](../../contracts/netbird-integration.md) Section 2. Commit only `.env.example` — never commit `.env` or real secrets.

| Variable | Example / Default | Required | Purpose |
| :--- | :--- | :--- | :--- |
| `DATABASE_URL` | `postgresql://mango:mango@localhost:5432/mango_companion` | `live` *(optional in `mock`)* | PostgreSQL connection string for `vpn_sessions` (Drizzle ORM) |
| `NETBIRD_API_MODE` | `mock` *(local)* or `live` *(integrated)* | Yes | Switches between deterministic fixtures and live NetBird REST API |
| `NETBIRD_API_BASE_URL` | `http://netbird-server:80/api` | `live` | Internal NetBird Management REST API base URL |
| `NETBIRD_API_TOKEN` | `<PAT from Admin Dashboard>` | `live` | Service Personal Access Token (never committed, never logged) |
| `OIDC_ISSUER_URL` | `http://admin.mango.localhost:8080/oauth2` | `live` | NetBird embedded Dex OIDC issuer (Phase 1–2) or corporate SSO (Phase 3) |
| `OIDC_CLIENT_ID` | `mango-companion` | `live` | OIDC client ID registered in Dex or corporate IdP |
| `OIDC_CLIENT_SECRET` | `<secret>` | Optional | OIDC client secret for confidential clients (never committed, never logged) |
| `APP_PUBLIC_URL` | `http://portal.mango.localhost:8080` | `live` | Public **Companion Portal** origin for OIDC redirect URI (`/api/auth/callback`) |
| `SESSION_SECRET` | `<32+ byte random hex>` | `live` | HMAC-SHA256 secret for signing HTTP-only `mango_session` cookies |
| `SESSION_POLL_INTERVAL_SECONDS` | `30` | Optional | Polling interval (seconds) for `npm run poller` |
| `WINDOWS_CLIENT_DOWNLOAD_URL` | `https://pkgs.netbird.io/windows/x64` | Optional | HTTPS Windows VPN Client installer link shown in **Companion Portal** |
| `NODE_EXTRA_CA_CERTS` | `/etc/ssl/mango/ca.crt` | Phase 2 TLS | Extra Root CA bundle path so Node.js `fetch` trusts internal lab TLS |
| `MIN_WINDOWS_CLIENT_VERSION` | `0.35.0` | Optional | Fallback minimum Windows VPN Client version when no `nb_version_check` **Posture Check** exists |
| `AUTH_PROVIDER_LABEL` | `""` *(e.g., `"Microsoft Entra ID"`)* | Optional | Custom corporate SSO provider label displayed on the sign-in button |

---

## 6. Verification & Test Commands (Windows & Linux)

Run all quality gates from `apps/companion/` before opening a Pull Request:

**Windows (PowerShell 5.1+):**
```powershell
cd apps/companion
npm run lint; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
npm run typecheck; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
npm test; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
npm run build
```

**Linux / macOS (Bash):**
```bash
cd apps/companion
npm run lint && npm run typecheck && npm test && npm run build
```

### Quality Gates Covered
- `npm run lint`: ESLint (`eslint-config-next`) checks across TypeScript/TSX sources and tests.
- `npm run typecheck`: Strict TypeScript check (`tsc --noEmit`).
- `npm test`: Vitest suite covering NetBird client, `Routing Peer` filter, **Posture Check** semver comparison, OIDC PKCE & session cookies, **VPN Session** API & CSV export, **Audit Event** `Admin` RBAC, secret-redacting structured logger, i18n key parity (`th.json` ↔ `en.json`), degraded NetBird API fallback, and error boundary safety.
- `npm run build`: Production Next.js build verification.
