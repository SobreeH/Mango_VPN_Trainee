# MANGO VPN — Shared Integration Contract (Track A ↔ Track B)

> **Status**: Active (Phase 2, Phase 3 & Full-Surface Mango Branding — Rolling Window Ready; see [ADR-0004](../docs/adr/0004-phase2-gns3-lab-architecture.md), [ADR-0005](../docs/adr/0005-phase3-aws-and-sso-architecture.md) & [ADR-0006](../docs/adr/0006-full-surface-mango-branding.md))  
> **Owners**: Shared (`@Muhammadfarid09` Rain + `@SobreeH` Sobree)  
> **Rule**: Any breaking change to this file requires the `shared-contract` PR label and review from both developers.

This contract defines the exact boundaries between **Track A (Rain: `apps/companion/`, `theme/`)** and **Track B (Sobree: `infra/`, `lab/`)** so both developers can work in parallel with zero file overlap.

---

## 1. Reverse-Proxy Routing & URL Contract (`infra/nginx/nginx.conf`)

Sobree owns `infra/nginx/nginx.conf`. Because `mango-dashboard` (`netbirdio/dashboard:v2.100.0` base) uses root-relative SPA asset paths (`/_next/*`, `/api/*`, `/oauth2/*`), we use **separate hostnames** rather than subpaths. In Phase 1 local dev, `*.localhost` resolves to `127.0.0.1` automatically on Linux, Windows, and macOS with zero `/etc/hosts` edits:

| Host & Path | Upstream Target | Owner | Notes |
| :--- | :--- | :--- | :--- |
| `http://portal.mango.localhost:8080/` (and `/api/companion/*`) | `companion:3000` (`apps/companion/`) | Track A (Rain) | End-user **Companion Portal** UI (Thai + English i18n) & Companion API |
| `http://admin.mango.localhost:8080/` | `dashboard:80` (`mango-dashboard`, `infra/dashboard/`) | Track B (Sobree) | Mango-branded **Admin Dashboard** (`AGPL-3.0`, pinned `netbirdio/dashboard:v2.100.0` + ~5-file visual overlay + prominent source link) with Nginx `sub_filter` injecting `/mango-theme/theme.css` |
| `http://admin.mango.localhost:8080/mango-theme/*` | Static mount of repo `theme/` (read-only) | Track A (Rain) | Mounted at `/usr/share/nginx/html/mango-theme:ro`; served from `'self'` (CSP-compatible) for live runtime CSS overrides |
| `http://admin.mango.localhost:8080/downloads/*` | Static `/downloads/` artifacts (`infra/`) | Track B (Sobree) | Serves `/downloads/mango-dashboard-source.tar.gz` (`AGPL-3.0` Sec. 13 Corresponding Source), `/downloads/mango-vpn-setup.exe` (`BSD-3-Clause` Mango Windows `VPN Client`), `/downloads/SHA256SUMS.txt`, and `/downloads/version.json` |
| `http://admin.mango.localhost:8080/oauth2/*` | `netbird-server:80` (embedded Dex IdP) | Track B (Sobree) | OIDC Discovery: `http://admin.mango.localhost:8080/oauth2/.well-known/openid-configuration` |
| `http://admin.mango.localhost:8080/api/*` | `netbird-server:80` (NetBird Management API) | Track B (Sobree) | Unmodified NetBird REST API (also reachable internally at `http://netbird-server:80/api`) |

*(In Phase 2 GNS3 and Phase 3 AWS, the same two-host pattern maps directly to `https://portal.mango.local` / `https://admin.mango.local` via `infra/docker-compose.tls.yml` + `infra/nginx/nginx.tls.conf`, and `https://portal.<company>` / `https://admin.<company>` in production, including `/downloads/mango-dashboard-source.tar.gz`, `/downloads/mango-vpn-setup.exe`, `/downloads/SHA256SUMS.txt`, and `/downloads/version.json`.)*

### Internal PKI / Custom CA Trust (`NODE_EXTRA_CA_CERTS`)
- When `OIDC_ISSUER_URL` uses an internal Root CA in Phase 2 (`https://admin.mango.local/oauth2`), Track B's `infra/docker-compose.tls.yml` mounts the Root CA certificate read-only into the `companion` container (`/etc/ssl/mango/ca.crt:ro`) and sets `NODE_EXTRA_CA_CERTS=/etc/ssl/mango/ca.crt` so Node.js `fetch` trusts the OIDC issuer without disabling TLS verification (`NODE_TLS_REJECT_UNAUTHORIZED` must **never** be set to `0`).

### `/mango-theme/` Runtime Hook & Optional `theme/` Brand-Asset Overrides
- **Runtime CSS Hook (`/mango-theme/theme.css`)**: Sobree's Nginx continues injecting `<link rel="stylesheet" href="/mango-theme/theme.css">` into `mango-dashboard` HTML via `sub_filter`, so Rain can hot-tune CSS rules in `theme/tokens.css` and `theme/theme.css` without rebuilding Docker images or editing `infra/nginx/nginx.conf`.
- **Optional Build-Time Brand-Asset Directories (`theme/dashboard/` & `theme/vpn-client/`)**:
  - Rain (`track:a`) may optionally place refined Mango brand assets in `theme/dashboard/` (SVG/PNG logos, `favicon.ico`) and `theme/vpn-client/` (desktop/tray `.ico` & SVG icons, optional `locales/th/common.json` Thai copy overrides).
  - Sobree's (`track:b`) `infra/dashboard/` and `infra/vpn-client/` build scripts overlay files from `theme/dashboard/` and `theme/vpn-client/` when present and fall back cleanly to built-in Mango defaults when absent, keeping Track A and Track B 100% non-blocking.

### Windows `VPN Client` (`mango-vpn-setup.exe`) & SmartScreen Verification Contract
- **Binary, Service & SemVer Compatibility**: Built from pinned `netbirdio/netbird:v0.84.1` (`client/` + `client/ui/`, `BSD-3-Clause`) with `pkgs.netbird.io` auto-updates neutralized/redirected to `/downloads/` and Management URL pre-seeded (`https://admin.mango.<domain>:443`). Retains `C:\Program Files\NetBird\netbird.exe`, the `NetBird` Windows service name, and standard SemVer peer `version` reporting in `GET /api/peers` so `nb_version_check` `Posture Check` comparison requires zero changes in `apps/companion/`.
- **Unsigned-First Test-Drive & SHA-256 Flow**: When `mango-vpn-setup.exe` is built without a commercial Authenticode `.pfx` certificate (local dev, Phase 2 GNS3 lab, capstone test-drive), end-user onboarding guides instruct users to verify `Get-FileHash .\mango-vpn-setup.exe -Algorithm SHA256` against `/downloads/SHA256SUMS.txt` and proceed past Windows SmartScreen via **`More info` → `Run anyway`** *(optional Authenticode `.pfx` / `TrustedPublisher` signing is supported in `infra/vpn-client/` for production)*.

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
| `WINDOWS_CLIENT_DOWNLOAD_URL` | `https://admin.mango.local/downloads/mango-vpn-setup.exe` *(or `http://admin.mango.localhost:8080/downloads/mango-vpn-setup.exe` locally / `https://admin.<company>/downloads/mango-vpn-setup.exe` in prod)* | Mango-branded Windows **`VPN Client`** installer (`mango-vpn-setup.exe`) download link shown in `Companion Portal` (paired with `/downloads/SHA256SUMS.txt` & Windows SmartScreen `"More info → Run anyway"` test-drive hint) |
| `NODE_EXTRA_CA_CERTS` | `/etc/ssl/mango/ca.crt` *(Phase 2 TLS overlay only)* | Optional Node.js runtime env var injected by `infra/docker-compose.tls.yml` so `companion` trusts the internal lab Root CA |
| `MIN_WINDOWS_CLIENT_VERSION` | `0.35.0` *(optional fallback)* | Fallback minimum Windows VPN Client version used when `GET /api/posture-checks` has no `nb_version_check` entry |
| `AUTH_PROVIDER_LABEL` | `""` *(optional, e.g. `"Microsoft Entra ID"`)* | Optional custom identity provider label shown on the Companion Portal sign-in CTA during Phase 3 corporate OIDC SSO cutover |

---

## 3. Authentication, Role Resolution & i18n (`apps/companion/`)

- **OIDC Flow**: Standard **OIDC Authorization Code + PKCE** (`Auth.js v5` or `openid-client`) with an HTTP-only session cookie against `OIDC_ISSUER_URL` (redirect URI: `${APP_PUBLIC_URL}/api/auth/callback`).
- **Role Resolution (`Admin` vs `User`)**: Resolved by matching the authenticated OIDC user's `email` against NetBird `GET /api/users` (cached briefly server-side) so no custom Dex claim mapping is required and Phase 3 company SSO cutover works seamlessly. If a newly authenticated external OIDC/SSO user's `email` does not yet appear in `GET /api/users`, `apps/companion/` must default safely to least-privilege `user` role (never throwing a `500` or granting `Admin`).
- **Local Mock Mode (`NETBIRD_API_MODE=mock`)**: Provides a dev-only user switcher (`Admin` / `User`) and deterministic NetBird fixtures so Rain can run `apps/companion/` + `apps/companion/docker-compose.dev.yml` (Postgres-only) completely offline.
- **Multilingual UI (Thai + English)**: Companion Portal supports **`th` and `en`** via JSON dictionaries (`apps/companion/messages/th.json`, `apps/companion/messages/en.json`) with a language toggle, and the Mango Windows **`VPN Client`** (`mango-vpn-setup.exe`) ships native **`th` and `en`** desktop/tray localization (`locales/th/common.json`). The Mango-branded **Admin Dashboard** (`mango-dashboard`) retains upstream English IT Admin UI labels for conflict-free upgrades.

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

### `GET /api/posture-checks` (Used to resolve active minimum Windows VPN Client version `Posture Check`)
```json
[
  {
    "id": "pc-uuid-001",
    "name": "MANGO Minimum Windows Client Version",
    "description": "Enforces minimum NetBird Windows VPN Client version (0.35.0)",
    "checks": {
      "nb_version_check": {
        "min_version": "0.35.0"
      }
    }
  }
]
```
- **Resolution Rule (`apps/companion/`)**: Read the highest `checks.nb_version_check.min_version` returned by `GET /api/posture-checks` (falling back to `MIN_WINDOWS_CLIENT_VERSION`, default `"0.35.0"`, if no `nb_version_check` posture check is configured) so live `Admin Dashboard` updates reflect immediately in `Companion Portal` without restarting containers.

### `GET /api/events/audit` (Used strictly for `Admin`-only `Audit Event` visibility in `Companion Portal`)
```json
[
  {
    "id": "123",
    "timestamp": "2026-12-11T08:00:00Z",
    "activity": "Peer added to account",
    "activity_code": "user.peer.add",
    "initiator_id": "user-uuid-001",
    "initiator_name": "Alice",
    "initiator_email": "alice@company.local",
    "target_id": "peer-uuid-001",
    "meta": {
      "name": "DESKTOP-WIN11-01",
      "fqdn": "desktop-win11-01.netbird.cloud"
    }
  }
]
```
- **Schema Normalization & RBAC Invariant (`apps/companion/`)**:
  - NetBird `v0.84.1` may emit `id` as either a JSON `number` or `string`; `apps/companion/` must coerce `id` to `string` (`z.union([z.string(), z.number()]).transform(String)`) and treat `meta` and optional fields (`initiator_name`, `initiator_email`, `target_id`) defensively.
  - **Strict `Admin` RBAC**: `Audit Event` data contains tenant-wide user, `Device`, and `VPN Policy` activity and **must never** be returned to non-`Admin` users (any Companion `Audit Event` API endpoint must return HTTP `401` when unauthenticated and HTTP `403` when the resolved role is not `admin`).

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

### User `Device` vs. Infrastructure `Routing Peer` Filtering (`apps/companion/`)
In Phase 2 (GNS3) and Phase 3 (AWS), headless Linux **`Routing Peer`** nodes enroll via NetBird Setup Keys (`user_id: ""`, auto-assigned to group `"MANGO-Routers"`) to route traffic into private internal subnets. `GET /api/peers` returns **both** end-user Windows `Devices` and infrastructure `Routing Peers`.

`apps/companion/` (both the `Companion Portal` UI/API and the standalone `vpn_sessions` poller) **must** treat a peer as a user **`Device`** if and only if:
- `peer.user_id.trim() !== ""` **AND**
- `!peer.groups.some((g) => g.name === "MANGO-Routers")`

Infrastructure `Routing Peers` failing this check **must** be excluded from the `Companion Portal` `Device` directory and **must never** open rows in `vpn_sessions`.

### Standalone Poller Execution & State Transition Rules (`npm run poller`)
Runs as a **separate standalone TypeScript worker process/container** sharing the Drizzle DB layer (never inside Next.js `instrumentation.ts`, preventing duplicate timers across hot-reloads or web replicas):

1. **New active user `Device` peer** (passes user `Device` filter above, `connected: true`, `login_expired: false`, no open `'active'` row for `device_id`): insert a new row with `status = 'active'` and `connected_at = now()`.
2. **Still connected** (`connected: true`, `login_expired: false`, open `'active'` row exists): no-op.
3. **Disconnected, revoked, or expired** (`connected: false`, peer removed/revoked, or `login_expired: true` while open `'active'` row exists): update row with `disconnected_at = now()` and `status = login_expired ? 'expired' : 'disconnected'`. *(Administrative revocations and user blocks record `'disconnected'` in `vpn_sessions` while NetBird's `audit_logs` records the admin action; `'expired'` is reserved strictly for `login_expired: true` 8-hour MFA session TTL expiration.)*
4. **Poller startup recovery**: treat existing `'active'` rows whose peer is missing, fails the user `Device` filter, or is currently `connected: false` / `login_expired: true` as closed (`disconnected_at = now()`, `status = login_expired ? 'expired' : 'disconnected'`).
