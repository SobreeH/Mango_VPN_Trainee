# Phase 3 AWS Cloud Architecture, Dual-Profile OIDC SSO Cutover & Live Posture/Audit Read Boundary

- **Status**: Accepted (2026-12-11)

Moving MANGO VPN from the Phase 2 GNS3 lab (`ADR-0004`) to **Phase 3 (AWS Cloud Deployment & Enterprise SSO Readiness)** requires public HTTPS/gRPC/STUN ingress, private VPC subnet isolation, persistent session storage, and a clean migration path to corporate OIDC SSO (such as Microsoft Entra ID) — without introducing idle handoffs between Track A (`apps/companion/`, `theme/`) and Track B (`infra/`, `lab/`) or blocking on external IT tenant credentials.

We decided to provision Phase 3 via **Terraform (`infra/aws/`)** using a single AWS VPC with a **direct Let's Encrypt Control-Plane EC2** (`:443/tcp` HTTP/2 Nginx + `:3478/udp` STUN + EBS-backed PostgreSQL) and a **headless `Routing Peer` EC2** forwarding into private subnets (`10.10.20.0/24` and `10.10.10.0/24`), paired with a **dual-profile OIDC configuration** (embedded Dex + TOTP default, zero-code `.env`/config cutover to external SSO) and **live NetBird REST API reads** in `Companion Portal` for `Posture Check` and `Admin`-only `Audit Event` visibility.

## Considered Options

- **Option A — Direct EC2 Control Plane (`:443/tcp` + `:3478/udp`) + Headless `Routing Peer` EC2 (Chosen)**: Terminates public DNS (`portal.<domain>`, `admin.<domain>`) with Let's Encrypt TLS directly on Nginx (`http2 on;`) alongside STUN `:3478/udp` on the Control-Plane EC2, while a separate `Routing Peer` EC2 (`MANGO-Routers`) routes overlay traffic into private VPC subnets. Keeps cost minimal and preserves the exact Docker Compose topology verified in Phase 2.
- **Option B — AWS ALB + NLB + Managed Multi-Tier Control Plane**: Rejected because AWS Application Load Balancers cannot forward UDP `:3478` STUN traffic and complicate NetBird's multiplexed HTTP/2 gRPC + WebSocket Relay + HTTPS routing without adding value for a single-node control plane.
- **Option C — Duplicate `posture_checks` / `audit_logs` Tables in Companion PostgreSQL**: Rejected because NetBird `v0.84.1` natively exposes `GET /api/posture-checks` and `GET /api/events/audit`; reading them live avoids dual-write drift when administrators update a `Posture Check` or revoke a `Device` in the `Admin Dashboard`.

## Key Architectural Decisions & Consequences

1. **Terraform VPC & Preserve-CIDR Routing (`infra/aws/`)**:
   - Provisions one VPC with a Public Subnet (Control-Plane EC2) and two Private Subnets (`10.10.20.0/24` Web/App, `10.10.10.0/24` Corporate) matching `infra/scripts/seed-policies.sh` so baseline `VPN Policy` rules carry over unchanged.
   - PostgreSQL (`vpn_sessions`) runs on persistent EBS storage with scheduled dump/snapshot backups by default, while `DATABASE_URL` remains drop-in compatible with Amazon RDS PostgreSQL.

2. **Dual-Profile OIDC SSO Cutover (Zero Blocking on Corporate Credentials)**:
   - AWS deployments boot and verify end-to-end out of the box using NetBird's embedded Dex IdP + TOTP MFA.
   - Switching to corporate SSO (e.g., Microsoft Entra ID) is strictly configuration-driven: register the external OIDC IdP in NetBird with `localAuthDisabled: true` and update `OIDC_ISSUER_URL`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`, and optional `AUTH_PROVIDER_LABEL` in `.env` — zero code edits in `apps/companion/`.

3. **Live `Posture Check` & `Admin`-Only `Audit Event` Contract (`apps/companion/`)**:
   - `Companion Portal` reads the active minimum Windows VPN Client version dynamically from NetBird `GET /api/posture-checks` (`checks.nb_version_check.min_version`, falling back to `MIN_WINDOWS_CLIENT_VERSION=0.35.0`) to warn users on outdated `Devices` and link directly to `WINDOWS_CLIENT_DOWNLOAD_URL`.
   - `Companion Portal` reads `GET /api/events/audit` (normalizing `id` to string) and enforces server-side RBAC so `Audit Event` records are returned strictly to authenticated `Admin` users, keeping tenant-wide administrative events isolated from regular `User` sessions and distinct from `vpn_sessions` (`VPN Session` history).
