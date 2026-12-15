# ADR-0003: Adopt NetBird Self-Hosted as the Open-Source WireGuard VPN Foundation

- **Status**: Accepted *(Phase 0 complete; Admin Dashboard & Windows `VPN Client` branding constraints partially superseded by [ADR-0006](./0006-full-surface-mango-branding.md))*
- **Date**: 2026-12-08
- **Phase**: Phase 0 — Open-Source Foundation Evaluation
- **Supersedes**: [ADR-0002](./0002-mock-idp-for-future-sso.md)

## Context

MANGO VPN requires a self-hosted WireGuard VPN management platform for Windows 10/11 `Devices` with local accounts + RFC 6238 TOTP MFA in Phase 1–2, future migration to company OIDC SSO (e.g., Microsoft Entra ID) in Phase 3, server-side `VPN Policy` enforcement (CIDR + port/protocol), audit/session logging (`VPN Session`), and minimum client version enforcement — built by a 2-developer team with **minimal custom code maintenance** and **$0 enterprise OSS licensing** at current and future scale.

During Phase 0, we evaluated **16 open-source VPN/ZTNA projects** against functional, operational, and enterprise legal/licensing criteria, and verified our leading candidate empirically with a local Docker PoC.

## Decision

We select **NetBird Self-Hosted (v0.62+ unified architecture; verified on `v0.84.1`)** as the open-source WireGuard VPN foundation for MANGO VPN, paired with an **Option B1 customization architecture**:

1. **Core VPN Engine (`netbird-server` + `dashboard` + Reverse Proxy)**:
   - Deploy NetBird's unified `netbirdio/netbird-server` container (Management + Signal + Relay + STUN + embedded Dex IdP) alongside unmodified `netbirdio/dashboard` behind Nginx/reverse proxy.
   - Use NetBird's **official BSD-3-Clause Windows 10/11 client** (zero custom Windows Client Agent code).
2. **Auth, MFA & Future Company SSO Migration**:
   - **Phase 1–2**: Use NetBird's embedded **Dex IdP** (`/oauth2`) for local accounts + RFC 6238 TOTP MFA (`admin mfa enable`, `admin user reset-mfa`) — eliminating the need to build a custom Mock IdP from scratch.
   - **Phase 3 (Company SSO Cutover)**: Register the company's OIDC SSO provider in NetBird (`Settings → Identity Providers`) and set `localAuthDisabled: true` to retire local accounts.
   - Enforce MFA via **Peer Session Expiration** (e.g., 8-hour TTL + optional re-authentication after >10-minute disconnect) plus immediate Admin revocation.
3. **8-Table Minimum Data Model Mapping**:
   - **Owned natively by NetBird**: `users`, `roles`, `devices` & `vpn_peers` (persistent overlay VPN IP per `Device`), `vpn_policies` (group-based CIDR + port/protocol policies & private subnet routing), `audit_logs` (`GET /api/events/audit`), and `agent_versions` (native `nb_version_check` posture check blocking outdated Windows clients).
   - **Owned by MANGO Companion App (`apps/companion/`)**: `vpn_sessions` table in PostgreSQL recording `user`, `device`, `vpn_ip`, `connected_at`, `disconnected_at`, and `status`. Because NetBird OSS does not emit connect/disconnect webhooks, the Companion App runs a lightweight **30-second background poller** against NetBird `GET /api/peers` to detect `connected` state transitions and persist `VPN Session` rows *(±30s timestamp granularity and no per-session byte counters are accepted v1 trade-offs)*.
4. **Companion App Tech Stack & Consistent Company Visual Branding (Zero Upstream Fork)**:
   - **Companion App Stack (`apps/companion/`)**: **TypeScript full-stack (Next.js App Router + PostgreSQL + Drizzle ORM)** with built-in **Thai + English (`th` / `en`) i18n**, standard **OIDC Authorization Code + PKCE** authentication (resolving `Admin` vs `User` role via NetBird `GET /api/users` by email), a **standalone `npm run poller` worker process** for 30s `vpn_sessions` collection, and a local `NETBIRD_API_MODE=mock` + Postgres-only `docker-compose.dev.yml` setup so Track A develops 100% independently of `infra/`.
   - **Reverse-Proxy Host Routing & Admin Dashboard Theme Overlay (`theme/`)**: Serve the **Companion Portal** (`portal.mango.localhost`) and unmodified `netbirdio/dashboard` **Admin Dashboard** (`admin.mango.localhost`) on **separate hostnames** via Nginx (avoiding broken root-relative `/_next/` SPA paths), applying shared company design tokens via Nginx `sub_filter` serving Rain's static `theme/` directory at `/mango-theme/` from `'self'`.
5. **Two-Developer Parallel Ownership Split (Zero File Overlap)**:
   - **Track A — Rain (`@Muhammadfarid09`)**: Owns `apps/companion/` (Companion Portal UI + API + `vpn_sessions` poller/DB) and `theme/` (shared design tokens, logo, `theme.css`).
   - **Track B — Sobree (`@SobreeH`)**: Owns `infra/` (Docker Compose for `netbird-server`, `dashboard`, `nginx`, `postgres`; Nginx reverse-proxy routing; NetBird Dex/TOTP, `VPN Policy`, and `nb_version_check` config) and `lab/` (Phase 2 GNS3 topology & Windows VPN Client verification).
   - **Shared Contracts (`contracts/`, `GLOSSARY.md`, `docs/adr/`)**: Defined in `contracts/netbird-integration.md` and reviewed by both developers.

## Enterprise Legal, License & Trademark Guardrails

- **NetBird Split License**: Windows client & core libraries are **BSD-3-Clause**; `netbird-server` and `dashboard` are **AGPLv3** (no user/device caps in OSS; paid Enterprise only gates active-active HA, SCIM, MDM/EDR, and SIEM streaming).
- **Mandatory AGPLv3 Guardrail**: **Never fork or modify `netbird-server` or `netbirdio/dashboard` source code.** Deploy both containers unmodified, keep our MANGO Companion Portal as a separate service communicating solely over HTTP REST API, restrict the Admin Dashboard to internal company employees, and preserve NetBird's copyright/license attribution notices on NetBird's own UI and Windows client.

## Alternatives Considered & Rejected

| Candidate | Reason Rejected for MANGO VPN |
| :--- | :--- |
| **Headscale + Headplane + Authelia/Keycloak** | Clean permissive server licenses (`BSD-3`/`MIT`/`Apache-2.0`), **but** the official signed Tailscale Windows GUI (`tailscale-ipn.exe`/`.msi`) is **proprietary** under Tailscale's ToS (not contractually airtight in a strict enterprise audit when pointed at Headscale) and streams telemetry to `log.tailscale.io` by default. Also requires maintaining 3 separate tools and lacks native Audit Log UI and client version blocking. |
| **Defguard** | External OIDC/Entra ID SSO, Firewall/ACLs (`VPN Policy`), and REST API are **paywalled** behind Business beyond 10 active users (with a 24h online license check); client version posture checks require Enterprise. |
| **wg-portal / wg-easy / WireGuard-UI** | Static `.conf` generators with no connect-time MFA or session expiry; `wg-portal` explicitly excludes server-side firewall policies (`iptables`/`nftables`). |
| **Firezone 1.x / Pritunl / Netmaker / ZeroTier / Pangolin** | Commercial/license catches: Firezone 1.x control plane is SaaS-only; Pritunl paywalls OIDC/API ($70/mo); Netmaker paywalls OIDC/ACLs/Audit/Windows RAC; ZeroTier uses BSL 1.1 + paid enterprise self-hosting; Pangolin gates Audit Logs behind EE (>$100k revenue). |
| **OpenZiti / OpenVPN CE** | Truly $0 OSS (`Apache-2.0` / `GPLv2`), but non-WireGuard with significantly higher operational and maintenance overhead (PKI/Controller/Edge Router ops or manual PKI/iptables with no Admin UI). |
| **OPNsense / pfSense / Nebula / SoftEther / Octelium / ocserv / strongSwan** | Either paywalled OIDC (OPNsense Business), commercial UI/Windows client (Nebula/Defined.net), Kubernetes-only control plane (Octelium), or broken/missing OIDC+TOTP on Windows clients. |

## Empirical Phase 0 PoC Verification (2026-12-07)

Verified locally with Docker Compose (`netbirdio/netbird-server:latest` `v0.84.1` + `netbirdio/dashboard:latest` + `nginx:alpine`):

- **Resource Footprint**: ~91.5 MiB total idle RAM across all 3 containers (`48.1 MiB` server, `30.3 MiB` dashboard, `13.1 MiB` nginx) — well within GNS3 Linux VM and small AWS EC2 limits.
- **Embedded Dex OIDC**: Verified HTTP `200` at `/oauth2/.well-known/openid-configuration` supporting `authorization_code`, `refresh_token`, `device_code`, and `RS256` signing.
- **REST API**: Verified live authentication boundary (`GET /api/users` → HTTP `401`).
- **Admin CLI**: Verified `admin mfa enable|disable|status` and `admin user reset-mfa|change-password`.
- **Reverse-Proxy Theme Overlay**: Verified Nginx `sub_filter` cleanly injects `<link rel="stylesheet" href="/mango-theme/theme.css">` into unmodified `netbirdio/dashboard` HTML, and verified NetBird's built-in `Content-Security-Policy` (`style-src 'self' 'unsafe-inline'; img-src * data:; font-src 'self';`) natively permits same-origin `/mango-theme/*` assets with zero CSP weakening.
- **Offline GNS3 Lab Note (Phase 2)**: On first boot, `netbird-server` downloads `GeoLite2-City_*.mmdb` and `geonames_*.db` (~60s). Phase 2 offline GNS3 deployments must pre-seed `/var/lib/netbird/` (or disable geolocation), mount an internal CA certificate with DNS+IP SANs trusted in Windows VMs' `LocalMachine\Root` store, and point `exposedAddress`/STUN/Relay to the local GNS3 server address.

## Consequences

- **Positive**: Dramatically reduces Phase 1–2 custom code (no custom Windows agent, no custom WireGuard server daemon, no custom Mock IdP, no custom firewall enforcer), while keeping full company visual consistency and zero enterprise licensing fees.
- **Trade-offs**: NetBird OSS does not log per-session byte counters or emit connect/disconnect webhooks (mitigated by the 30s `GET /api/peers` poller with ±30s timestamp granularity); reverse-proxy CSS selectors may need occasional updates on major `netbirdio/dashboard` upgrades; Track A (Rain) and Track B (Sobree) coordinate strictly through `contracts/netbird-integration.md`.
