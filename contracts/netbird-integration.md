# MANGO VPN — Shared Integration Contract (Track A ↔ Track B)

> **Status**: Active (Phase 1)  
> **Owners**: Shared (`@Muhammadfarid09` Rain + `@SobreeH` Sobree)  
> **Rule**: Any breaking change to this file requires the `shared-contract` PR label and review from both developers.

This contract defines the exact boundaries between **Track A (Rain: `apps/companion/`, `theme/`)** and **Track B (Sobree: `infra/`, `lab/`)** so both developers can work in parallel with zero file overlap.

---

## 1. Reverse-Proxy Routing & URL Contract (`infra/nginx/nginx.conf`)

Sobree owns `infra/nginx/nginx.conf`. All external traffic enters through Nginx on the local/lab/production domain (`MANGO_PUBLIC_ORIGIN`, e.g. `https://vpn.mango.local` or `http://localhost:8080` in local dev):

| Route / Host | Upstream Target | Owner | Notes |
| :--- | :--- | :--- | :--- |
| `/` (and `/api/companion/*`) | `companion:3000` (`apps/companion/`) | Track A (Rain) | End-user **Companion Portal** UI & Companion API |
| `/admin/` *(or `admin.<domain>`)* | `dashboard:80` (`netbirdio/dashboard`) | Track B (Sobree) | Unmodified NetBird **Admin Dashboard** with Nginx `sub_filter` injecting `/mango-theme/theme.css` |
| `/mango-theme/*` | Static mount of repo `theme/` (read-only) | Track A (Rain) | Mounted at `/usr/share/nginx/html/mango-theme:ro`; served from `'self'` (CSP-compatible) |
| `/oauth2/*` | `netbird-server:80` (embedded Dex IdP) | Track B (Sobree) | OIDC Discovery: `/.well-known/openid-configuration` |
| `/api/*` *(excluding `/api/companion/*`)* | `netbird-server:80` (NetBird Management API) | Track B (Sobree) | NetBird REST API (also reachable internally at `http://netbird-server:80/api`) |

### `/mango-theme/` Asset Contract
- Sobree's Nginx injects **one** stylesheet tag into `netbirdio/dashboard` HTML via `sub_filter`:
  ```html
  <link rel="stylesheet" href="/mango-theme/theme.css">
  ```
- Rain owns all files inside `theme/` (`theme/theme.css`, `theme/tokens.css`, `theme/logo.svg`, etc.) and never needs to edit `infra/nginx/nginx.conf`.

---

## 2. Environment Variable Contract (`apps/companion/.env.example`)

Rain's Companion App reads configuration exclusively from these environment variables (Sobree's `infra/docker-compose.yml` passes the live values when running integrated):

| Variable | Example / Default | Purpose |
| :--- | :--- | :--- |
| `DATABASE_URL` | `postgresql://mango:mango@postgres:5432/mango_companion` | PostgreSQL connection string for `vpn_sessions` |
| `NETBIRD_API_MODE` | `mock` *(local dev)* or `live` *(integrated)* | Switches between local fixture data and live NetBird REST API |
| `NETBIRD_API_BASE_URL` | `http://netbird-server:80/api` | Internal NetBird Management REST API base URL |
| `NETBIRD_API_TOKEN` | `<PAT from NetBird Admin Dashboard>` | Service Personal Access Token (never committed, never logged) |
| `OIDC_ISSUER_URL` | `http://localhost:8080/oauth2` | NetBird embedded Dex OIDC issuer (Phase 1–2) or company SSO (Phase 3) |
| `OIDC_CLIENT_ID` | `mango-companion` | OIDC client registered in NetBird Dex |
| `OIDC_CLIENT_SECRET` | `<secret>` *(if confidential client)* | OIDC client secret (never committed, never logged) |
| `SESSION_POLL_INTERVAL_SECONDS` | `30` | Interval for the `vpn_sessions` NetBird peer poller |
| `WINDOWS_CLIENT_DOWNLOAD_URL` | `https://pkgs.netbird.io/windows/x64` | Official NetBird Windows VPN Client installer link shown in Companion Portal |

---

## 3. NetBird REST API Shapes Consumed by `apps/companion/`

In `NETBIRD_API_MODE=live`, `apps/companion/` calls NetBird with `Authorization: Token <NETBIRD_API_TOKEN>` (for the background poller) and user OIDC identity (for the portal). In `NETBIRD_API_MODE=mock`, `apps/companion/` serves deterministic fixtures matching these exact shapes:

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

### `GET /api/users` (Used to map `user_id` → display name / email / role for `vpn_sessions`)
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

## 4. `vpn_sessions` PostgreSQL Schema Contract (Owned by `apps/companion/`)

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

### Poller State Transition Rules (30s interval)
1. **New active peer** (`connected: true`, no open `'active'` row for `device_id`): insert a new row with `status = 'active'` and `connected_at = now()`.
2. **Still connected** (`connected: true`, open `'active'` row exists): no-op.
3. **Disconnected or expired** (`connected: false` or `login_expired: true`, open `'active'` row exists): update row with `disconnected_at = now()` and `status = login_expired ? 'expired' : 'disconnected'`.
4. **Poller startup recovery**: treat existing `'active'` rows whose peer is currently `connected: false` as closed (`disconnected_at = now()`, `status = 'disconnected'`).
