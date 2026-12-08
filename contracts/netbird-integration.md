# MANGO VPN — Shared Integration Contract (Track A ↔ Track B)

> **Status**: Active (Phase 1 — Locked)  
> **Owners**: Shared (`@Muhammadfarid09` Rain + `@SobreeH` Sobree)  
> **Rule**: Any breaking change to this file requires the `shared-contract` PR label and review from both developers.

This contract defines the exact boundaries between **Track A (Rain: `apps/companion/`, `theme/`)** and **Track B (Sobree: `infra/`, `lab/`)** so both developers can work in parallel with zero file overlap.

---

## 1. Reverse-Proxy Routing & URL Contract (`infra/nginx/nginx.conf`)

Sobree owns `infra/nginx/nginx.conf`. Because unmodified `netbirdio/dashboard` uses root-relative SPA asset paths (`/_next/*`, `/api/*`, `/oauth2/*`), we use **separate hostnames** rather than subpaths. In Phase 1 local dev, `*.localhost` resolves to `127.0.0.1` automatically on Linux, Windows, and macOS with zero `/etc/hosts` edits:

| Host & Path | Upstream Target | Owner | Notes |
| :--- | :--- | :--- | :--- |
| `http://portal.mango.localhost:8080/` (and `/api/companion/*`) | `companion:3000` (`apps/companion/`) | Track A (Rain) | End-user **Companion Portal** UI (Thai + English i18n) & Companion API |
| `http://admin.mango.localhost:8080/` | `dashboard:80` (`netbirdio/dashboard`) | Track B (Sobree) | Unmodified NetBird **Admin Dashboard** with Nginx `sub_filter` injecting `/mango-theme/theme.css` |
| `http://admin.mango.localhost:8080/mango-theme/*` | Static mount of repo `theme/` (read-only) | Track A (Rain) | Mounted at `/usr/share/nginx/html/mango-theme:ro`; served from `'self'` (CSP-compatible) |
| `http://admin.mango.localhost:8080/oauth2/*` | `netbird-server:80` (embedded Dex IdP) | Track B (Sobree) | OIDC Discovery: `http://admin.mango.localhost:8080/oauth2/.well-known/openid-configuration` |
| `http://admin.mango.localhost:8080/api/*` | `netbird-server:80` (NetBird Management API) | Track B (Sobree) | NetBird REST API (also reachable internally at `http://netbird-server:80/api`) |

*(In Phase 2 GNS3 and Phase 3 AWS, the same two-host pattern maps directly to `https://portal.mango.local` / `https://admin.mango.local` and `https://portal.<company>` / `https://admin.<company>`.)*

### `/mango-theme/` Asset Contract
- Sobree's Nginx injects **one** stylesheet tag into `netbirdio/dashboard` HTML via `sub_filter`:
  ```html
  <link rel="stylesheet" href="/mango-theme/theme.css">
  ```
- Rain owns all files inside `theme/` (`theme/tokens.css`, `theme/theme.css`, `theme/logo.svg`, etc.) and never needs to edit `infra/nginx/nginx.conf`.

---

## 2. Environment Variable Contract (`apps/companion/.env.example`)

Rain's Companion App reads configuration exclusively from these environment variables (Sobree's `infra/docker-compose.yml` passes the live values when running integrated):

| Variable | Example / Default | Purpose |
| :--- | :--- | :--- |
| `DATABASE_URL` | `postgresql://mango:mango@postgres:5432/mango_companion` | PostgreSQL connection string for `vpn_sessions` (Drizzle ORM) |
| `NETBIRD_API_MODE` | `mock` *(local dev)* or `live` *(integrated)* | Switches between local fixture data and live NetBird REST API |
| `NETBIRD_API_BASE_URL` | `http://netbird-server:80/api` | Internal NetBird Management REST API base URL |
| `NETBIRD_API_TOKEN` | `<PAT from NetBird Admin Dashboard>` | Service Personal Access Token (never committed, never logged) |
| `OIDC_ISSUER_URL` | `http://admin.mango.localhost:8080/oauth2` | NetBird embedded Dex OIDC issuer (Phase 1–2) or company SSO (Phase 3) |
| `OIDC_CLIENT_ID` | `mango-companion` | OIDC client registered in NetBird Dex |
| `OIDC_CLIENT_SECRET` | `<secret>` *(if confidential client)* | OIDC client secret (never committed, never logged) |
| `APP_PUBLIC_URL` | `http://portal.mango.localhost:8080` | Public Companion Portal origin used for OIDC redirect URI (`/api/auth/callback`) |
| `SESSION_SECRET` | `<32+ byte random hex>` | Secret for signing HTTP-only OIDC session cookies (never committed) |
| `SESSION_POLL_INTERVAL_SECONDS` | `30` | Interval for the standalone `npm run poller` worker |
| `WINDOWS_CLIENT_DOWNLOAD_URL` | `https://pkgs.netbird.io/windows/x64` | Official NetBird Windows VPN Client installer link shown in Companion Portal |

---

## 3. Authentication, Role Resolution & i18n (`apps/companion/`)

- **OIDC Flow**: Standard **OIDC Authorization Code + PKCE** (`Auth.js v5` or `openid-client`) with an HTTP-only session cookie against `OIDC_ISSUER_URL` (redirect URI: `${APP_PUBLIC_URL}/api/auth/callback`).
- **Role Resolution (`Admin` vs `User`)**: Resolved by matching the authenticated OIDC user's `email` against NetBird `GET /api/users` (cached briefly server-side) so no custom Dex claim mapping is required and Phase 3 company SSO cutover works seamlessly.
- **Local Mock Mode (`NETBIRD_API_MODE=mock`)**: Provides a dev-only user switcher (`Admin` / `User`) and deterministic NetBird fixtures so Rain can run `apps/companion/` + `apps/companion/docker-compose.dev.yml` (Postgres-only) completely offline.
- **Multilingual UI (Thai + English)**: Companion Portal supports **`th` and `en`** via JSON dictionaries (`apps/companion/messages/th.json`, `apps/companion/messages/en.json`) with a language toggle. NetBird's **Admin Dashboard** remains unmodified upstream English.

---

## 4. NetBird REST API Shapes Consumed by `apps/companion/`

In `NETBIRD_API_MODE=live`, `apps/companion/` calls NetBird with `Authorization: Token <NETBIRD_API_TOKEN>`. In `NETBIRD_API_MODE=mock`, `apps/companion/` serves deterministic fixtures matching these exact shapes:

### `GET /api/peers` (Used by the 30s `vpn_sessions` poller & user Device status)
```json
[
  {
    "id": "peer-uuid-001",
    "name": "DESKTOP-WIN11-01",
    "ip": "100.64.0.12",
    "connected": true,
    "last_seen": "2026-12-08T09:15:00Z",
    "os": "windows 11",
    "version": "0.35.0",
    "user_id": "user-uuid-001",
    "login_expired": false,
    "groups": [{ "id": "grp-1", "name": "Engineering" }]
  }
]
```

### `GET /api/users` (Used to map `user_id` → display name / email / role)
```json
[
  {
    "id": "user-uuid-001",
    "email": "alice@company.local",
    "name": "Alice",
    "role": "user",
    "status": "active",
    "is_blocked": false
  }
]
```

---

## 5. `vpn_sessions` PostgreSQL Schema & Standalone Poller (`apps/companion/`)

Managed with **Drizzle ORM + `drizzle-kit` SQL migrations** inside `apps/companion/`.

Table: `vpn_sessions`

| Column | Type | Notes |
| :--- | :--- | :--- |
| `id` | `uuid` (PK) | Unique `VPN Session` identifier |
| `user_id` | `text` (NOT NULL) | NetBird `user_id` |
| `user_email` | `text` (NOT NULL) | Denormalized user email for reporting |
| `device_id` | `text` (NOT NULL) | NetBird peer `id` (1-to-1 with registered `Device`) |
| `device_name` | `text` (NOT NULL) | Hostname of the Windows `Device` |
| `vpn_ip` | `inet` / `text` (NOT NULL) | Static overlay `VPN Peer` IP address |
| `connected_at` | `timestamptz` (NOT NULL) | Timestamp when poller observed `connected: false → true` |
| `disconnected_at` | `timestamptz` (NULLABLE) | Timestamp when poller observed `connected: true → false` (or `login_expired: true`) |
| `status` | `text` (NOT NULL) | `'active'` \| `'disconnected'` \| `'expired'` |

### Standalone Poller Execution & State Transition Rules (`npm run poller`)
Runs as a **separate standalone TypeScript worker process/container** sharing the Drizzle DB layer (never inside Next.js `instrumentation.ts`, preventing duplicate timers across hot-reloads or web replicas):

1. **New active peer** (`connected: true`, no open `'active'` row for `device_id`): insert a new row with `status = 'active'` and `connected_at = now()`.
2. **Still connected** (`connected: true`, open `'active'` row exists): no-op.
3. **Disconnected or expired** (`connected: false` or `login_expired: true`, open `'active'` row exists): update row with `disconnected_at = now()` and `status = login_expired ? 'expired' : 'disconnected'`.
4. **Poller startup recovery**: treat existing `'active'` rows whose peer is currently `connected: false` as closed (`disconnected_at = now()`, `status = 'disconnected'`).
