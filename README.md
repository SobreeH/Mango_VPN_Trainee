# MANGO VPN — Self-Hosted WireGuard VPN Platform

**MANGO VPN** is a self-hosted WireGuard VPN management platform for **Mango Consultant Co., Ltd.** built on unmodified **NetBird Self-Hosted** (`netbirdio/netbird-server:0.84.1` + `netbirdio/dashboard:v2.100.0`), paired with the company-branded **Companion Portal** (`apps/companion/`, Next.js App Router + PostgreSQL) and a non-invasive Nginx `/mango-theme/` CSS overlay (`theme/`) per [ADR-0003](docs/adr/0003-open-source-vpn-foundation.md), [ADR-0004](docs/adr/0004-phase2-gns3-lab-architecture.md), and [ADR-0005](docs/adr/0005-phase3-aws-and-sso-architecture.md).

It provides **OIDC + TOTP MFA** authentication (with zero-code cutover from embedded Dex to corporate OIDC SSO such as Microsoft Entra ID), role-based **VPN Policies**, persistent static **VPN Peer** IPs for multi-**Device** Windows 10/11 users, live **Posture Check** minimum-version warnings, **VPN Session** history logging (`vpn_sessions` via a standalone 30s poller), and **Admin**-only **Audit Event** visibility.

---

## System Architecture (Phases 1 → 3)

```mermaid
flowchart TB
    subgraph Clients["Windows 10/11 Devices"]
        W11["Windows 10/11 Device\nNetBird VPN Client (BSD-3-Clause)\nStatic VPN Peer IP"]
        Browser["User / IT Admin Browser\nTH / EN · Light & Dark Mode"]
    end

    subgraph ControlPlane["Control Plane — Phase 1 Local HTTP · Phase 2 GNS3 HTTPS · Phase 3 AWS EC2"]
        Nginx["Nginx Reverse Proxy\n:8080 (Phase 1) / :443 HTTP/2 (Phase 2–3)\nInjects /mango-theme/theme.css"]
        Companion["Companion Portal (apps/companion)\nNext.js App Router · OIDC PKCE\nDevices · Posture Check · Audit Events"]
        Poller["Standalone 30s Poller\nnpm run poller\nExcludes Routing Peers"]
        PG[("PostgreSQL 16\nvpn_sessions")]
        NB["NetBird Server (Unmodified AGPLv3)\nManagement API · Signal · Relay · STUN :3478/udp\nEmbedded Dex + TOTP / External OIDC SSO"]
        Dash["NetBird Admin Dashboard\n(Unmodified AGPLv3)\nUsers · VPN Policies · Posture Checks"]
    end

    subgraph PrivateNet["Private Company Network — GNS3 Switch2 / AWS Private Subnets"]
        RP["Headless Linux Routing Peer\nGroup: MANGO-Routers (Setup Key)\nNot logged in vpn_sessions"]
        Web["Web Subnet (10.10.20.0/24)\nUser: TCP 80/443 · Admin: All"]
        Corp["Corp Subnet (10.10.10.0/24)\nAdmin Only"]
    end

    Browser -- "HTTPS / HTTP" --> Nginx
    Nginx -- "portal.*" --> Companion
    Nginx -- "admin.* (+ /mango-theme/)" --> Dash
    Nginx -- "/api/* & /oauth2/*" --> NB
    Companion -- "REST API (PAT) + OIDC" --> NB
    Companion --> PG
    Poller -- "GET /api/peers (30s)" --> NB
    Poller --> PG
    W11 -- "Management gRPC + STUN" --> NB
    W11 -- "Encrypted WireGuard Tunnel" --> RP
    RP --> Web
    RP --> Corp
```

### Deployment Modes
1. **Phase 1 — Local HTTP (`*.mango.localhost:8080`)**: Zero-certificate local Docker Compose stack (`infra/docker-compose.yml`) and standalone `NETBIRD_API_MODE=mock` mode in `apps/companion/`.
2. **Phase 2 — GNS3 Lab HTTPS (`https://*.mango.local`)**: In-topology Ubuntu 24.04 control-plane VM with Internal Root CA (`infra/docker-compose.tls.yml`), offline GeoIP/installer staging, `Alpine-GW` WAN cut-off, and headless `Routing Peer` (`lab/`).
3. **Phase 3 — AWS Cloud Production (`https://*.<company-domain>`)**: Terraform VPC (`infra/aws/`), Let's Encrypt `:443` + `:3478/udp` STUN (`infra/docker-compose.prod.yml`), automated PostgreSQL + NetBird backups, dual-profile Dex ↔ Microsoft Entra ID SSO cutover, and cost-guard teardown (`infra/scripts/teardown-aws.sh`).

---

## Quickstart (Linux & Windows)

### Option A — Full-Stack Local Mode (Linux & Windows Docker Desktop)

**Linux (Bash):**
```bash
cp infra/.env.example infra/.env && docker compose -f infra/docker-compose.yml --profile companion up -d --build
```

**Windows (PowerShell 5.1+ with Docker Desktop):**
```powershell
Copy-Item infra\.env.example infra\.env; docker compose -f infra/docker-compose.yml --profile companion up -d --build
```

- **Companion Portal**: `http://portal.mango.localhost:8080`
- **Admin Dashboard** (with `/mango-theme/theme.css`): `http://admin.mango.localhost:8080`

**Cross-OS `infra/scripts/*` Verification on Windows Docker Desktop (zero host Bash/Python/OpenSSL required):**
```powershell
docker compose -f infra/docker-compose.yml --profile tools run --rm infra-tools ./scripts/smoke-e2e.sh --help
```

### Option B — Standalone Companion Portal Offline Mock Mode (Track A)

**Windows (PowerShell):**
```powershell
cd apps/companion; Copy-Item .env.example .env; npm ci; npm run dev
```

**Linux / macOS (Bash):**
```bash
cd apps/companion && cp .env.example .env && npm ci && npm run dev
```

Open `http://localhost:3000` (includes a dev-only `Alice (User)` / `Admin` / `Signed Out` switcher with deterministic mock fixtures including an outdated Windows `Device` and a filtered-out `Routing Peer`).

---

## Repository Directory Map

| Path | Owner | Purpose | Documentation |
| :--- | :--- | :--- | :--- |
| [`apps/companion/`](apps/companion/README.md) | Track A (Rain) | Next.js **Companion Portal**, standalone 30s `vpn_sessions` poller, Drizzle ORM migrations, OIDC PKCE, `Posture Check` & `Audit Event` views, 90 unit/scenario tests | [`apps/companion/README.md`](apps/companion/README.md) |
| [`theme/`](theme/README.md) | Track A (Rain) | Mango Consultant design tokens (`tokens.css`) and non-invasive `/mango-theme/theme.css` overlay for **Admin Dashboard** | [`theme/README.md`](theme/README.md) |
| [`infra/`](infra/README.md) | Track B (Sobree) | NetBird Self-Hosted Docker Compose (HTTP / Lab TLS / AWS Prod), Nginx reverse proxy, Terraform AWS VPC (`infra/aws/`), backup/restore, SSO cutover, smoke/demo & cost-guard teardown scripts | [`infra/README.md`](infra/README.md) · [`infra/aws/README.md`](infra/aws/README.md) |
| [`lab/`](lab/README.md) | Track B (Sobree) | Phase 2 GNS3 topology synchronizer, offline GeoIP/installer staging, `Alpine-GW`, `Routing Peer`, and Windows 10/11 verification scripts | [`lab/README.md`](lab/README.md) |
| [`contracts/`](contracts/netbird-integration.md) | Shared | Cross-track Nginx URL routing, env vars, NetBird REST API shapes, `vpn_sessions` schema, and `Routing Peer` filter rules | [`contracts/netbird-integration.md`](contracts/netbird-integration.md) |
| [`docs/adr/`](docs/adr/0003-open-source-vpn-foundation.md) | Shared | Accepted Architecture Decision Records (`ADR-0001` – `ADR-0005`) | [ADR-0001](docs/adr/0001-totp-mfa-over-sms.md) · [ADR-0002](docs/adr/0002-mock-idp-for-future-sso.md) · [ADR-0003](docs/adr/0003-open-source-vpn-foundation.md) · [ADR-0004](docs/adr/0004-phase2-gns3-lab-architecture.md) · [ADR-0005](docs/adr/0005-phase3-aws-and-sso-architecture.md) |
| [`docs/capstone/`](docs/capstone/TRACEABILITY-MATRIX.md) | Shared | Capstone submission handover package: 4-diagram + 8-table traceability matrix and bilingual (`en` + `th`) User & IT Admin Operations Guide | [`TRACEABILITY-MATRIX.md`](docs/capstone/TRACEABILITY-MATRIX.md) · [`OPERATIONS-GUIDE.md`](docs/capstone/OPERATIONS-GUIDE.md) |
| [`.requirements/`](.requirements/REQUIREMENTS.md) | Shared | Original project requirements specification (English & Thai) and 4 source architecture/schema diagrams | [`REQUIREMENTS.md`](.requirements/REQUIREMENTS.md) · [`REQUIREMENTS.th.md`](.requirements/REQUIREMENTS.th.md) |
| [`GLOSSARY.md`](GLOSSARY.md) | Shared | Canonical domain terminology (`Device`, `VPN Peer`, `Routing Peer`, `VPN Session`, `VPN Policy`, `Posture Check`, `Audit Event`, `Companion Portal`, `Admin Dashboard`) | [`GLOSSARY.md`](GLOSSARY.md) |

---

## Capstone Handover Documentation

- **[Requirements & 8-Table Traceability Matrix](docs/capstone/TRACEABILITY-MATRIX.md)**: Maps all 4 original requirement diagrams, all 8 conceptual tables, and `ADR-0001`–`ADR-0005` to delivered files, APIs, and automated verification tests.
- **[Bilingual Operations Guide — End-User & IT Admin (EN / TH)](docs/capstone/OPERATIONS-GUIDE.md)**: Step-by-step onboarding, TOTP MFA enrollment, `login_expired` re-authentication, lost-device MFA reset, `VPN Policy` / `Posture Check` administration, backups, SSO cutover, and AWS cost-clean teardown.

---

## License & Upstream Attribution (AGPLv3 / BSD-3-Clause)

MANGO VPN respects all upstream open-source licenses and enforces a strict **zero-modification boundary** on NetBird server components:

- **NetBird Control Plane & Admin Dashboard** (`netbirdio/netbird-server:0.84.1` and `netbirdio/dashboard:v2.100.0`) are deployed as **unmodified upstream container images** licensed under the **GNU Affero General Public License v3.0 (AGPLv3)** (Copyright © NetBird GmbH — <https://github.com/netbirdio/netbird>). No upstream NetBird source code is cloned, forked, vendored, or modified in this repository.
- **NetBird Windows VPN Client** is distributed as the unmodified official binary licensed under the **BSD 3-Clause License**.
- **MANGO Companion Portal (`apps/companion/`)**, **Theme Overlay (`theme/`)**, and **Infrastructure/Lab Automation (`infra/`, `lab/`)** communicate with NetBird strictly over documented HTTP REST APIs and CSS stylesheet injection, preserving all upstream NetBird copyright and license notices.
