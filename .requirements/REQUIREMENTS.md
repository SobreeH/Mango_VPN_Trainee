# MANGO VPN — Project Requirements & Implementation Summary

> **Audience**: Development team (2 developers, AI-assisted workflow)  
> **Repository**: Single monorepo (`Mango_VPN_Trainee`)  
> **Target Client OS (v1)**: Windows 10/11 only  
> **Source Diagrams**:
> - [1796628906418.jpg](./1796628906418.jpg) — System Overview (`1. ภาพรวมระบบ MANGO VPN`)
> - [1796628906417.jpg](./1796628906417.jpg) — End-User Workflow & Portal UI Mockup (`2. ขั้นตอนการใช้งานจริง`)
> - [1796628906411.jpg](./1796628906411.jpg) — JWT + MFA Authentication Flow (`1. รูปแบบการทำงาน`)
> - [1796628906420.jpg](./1796628906420.jpg) — Database Schema Overview (`4. โครงสร้างฐานข้อมูล`)
>
> **Related Project Docs**:
> - [Thai Version (REQUIREMENTS.th.md)](./REQUIREMENTS.th.md)
> - [Domain Glossary](../GLOSSARY.md)
> - [ADR-0001: Use Standard TOTP Authenticator Instead of SMS OTP](../docs/adr/0001-totp-mfa-over-sms.md)
> - [ADR-0002: Local Mock Identity Provider (Superseded by ADR-0003)](../docs/adr/0002-mock-idp-for-future-sso.md)
> - [ADR-0003: Adopt NetBird Self-Hosted as the Open-Source WireGuard VPN Foundation (Accepted)](../docs/adr/0003-open-source-vpn-foundation.md)
> - [ADR-0004: Phase 2 GNS3 Lab Architecture — In-Topology HTTPS Control Plane, Internal PKI & Dual-Subnet Routing Peer (Accepted)](../docs/adr/0004-phase2-gns3-lab-architecture.md)
> - [ADR-0005: Phase 3 AWS Cloud Architecture, Dual-Profile OIDC SSO Cutover & Live Posture/Audit Read Boundary (Accepted)](../docs/adr/0005-phase3-aws-and-sso-architecture.md)
> - [Shared Integration Contract](../contracts/netbird-integration.md)

> **Phase 0 Outcome (Accepted 2026-12-08)**: [ADR-0003](../docs/adr/0003-open-source-vpn-foundation.md) selected **NetBird Self-Hosted (v0.62+ unified architecture) + Option B1 (Thin MANGO Companion App + Nginx Theme Overlay)**. NetBird natively owns `users`, `roles`, `devices`, `vpn_peers`, `vpn_policies`, `audit_logs`, `agent_versions` (`nb_version_check`), embedded Dex OIDC/TOTP IdP, and the official BSD-3-Clause Windows VPN Client. Our custom code is scoped strictly to `apps/companion/` (Next.js App Router + PostgreSQL `vpn_sessions` 30s poller), `theme/` (`/mango-theme/` CSS overlay), and `infra/` (Docker Compose + Nginx). Where earlier Phase 0 notes below mention building a custom Mock IdP, custom 8-table schema, or Headscale, **ADR-0003 takes precedence**.

---

## 1. System Overview

MANGO VPN is a self-hosted WireGuard VPN management platform that authenticates users with **JWT + TOTP MFA**, enforces network-level **VPN Policies**, logs every **VPN Session**, and connects Windows machines to a private internal network.

```mermaid
flowchart TD
    Portal["MANGO VPN Portal\n(Web Dashboard / Auth / User & Admin UI)"]
    API["VPN Management API + Mock OIDC/TOTP IdP\n(Session / Device / VPN Config / Policy / Audit)"]
    Agent["Client Agent\n(Windows 10/11 Service or OSS Windows Client)"]
    WG["VPN Server\n(WireGuard / OSS VPN Engine)"]
    Net["Private Network\n(Internal Servers / Database / Applications)"]

    Portal -- "HTTPS + JWT API" --> API
    API <--> Agent
    API <--> WG
    Agent -- "Encrypted WireGuard Tunnel" --> WG
    WG --> Net
```

### Core Components
1. **MANGO VPN Portal (Web)**: End-user login/MFA/connection status dashboard and Admin management UI (users, roles, devices, policies, sessions, audit logs, agent versions).
2. **VPN Management API + Mock Identity Provider**: Backend REST API managing authentication (JWT + TOTP behind an OIDC-compatible boundary), device & peer records, session/audit logging, network policies, and integration with the VPN server.
3. **Client Agent (Windows 10/11)**: Runs on the user's Windows machine to establish and tear down the WireGuard tunnel and report client version/status.
4. **VPN Server (WireGuard)**: Linux gateway running WireGuard (via the selected open-source VPN engine from Phase 0) routing authorized traffic into the Private Network.

---

## 2. Core Functional Requirements

### 2.1 Authentication, MFA & Future SSO
*From [1796628906411.jpg](./1796628906411.jpg), [ADR-0001](../docs/adr/0001-totp-mfa-over-sms.md), and [ADR-0002](../docs/adr/0002-mock-idp-for-future-sso.md):*

1. **Step 1 — Login**: User submits Username + Password to the Portal/Mock IdP.
2. **Step 2 — MFA Verification**:
   - **First-time login**: Portal displays a QR code (RFC 6238 TOTP) for the user to scan into any standard authenticator app (Microsoft Authenticator, Google Authenticator, etc.) and confirm a 6-digit code to activate MFA.
   - **Subsequent logins**: User enters the current 6-digit TOTP code from their authenticator app.
   - **Lost-device recovery**: Admins can reset a user's MFA secret from the Portal, requiring re-enrollment on next login.
3. **Step 3 — Verify OTP**: Backend validates the 6-digit TOTP code against the user's secret.
4. **Step 4 — Issue JWT**: Backend issues short-lived **Access Token** and **Refresh Token** (JWT).
5. **Step 5 — VPN Connect**: Authenticated user is authorized to connect their registered `Device` to the VPN.
6. **Future SSO Readiness**: Local accounts live in MANGO VPN's database behind an **OIDC-compatible Mock Identity Provider API**, so company SSO (e.g., Microsoft Entra ID) can replace the mock provider later without rewriting the Portal or VPN Management API.

### 2.2 End-User Connection Workflow
*From [1796628906417.jpg](./1796628906417.jpg):*

1. User installs the Windows Client Agent for the first time and registers their `Device`.
2. User opens the browser and navigates to the **MANGO VPN Portal** (shows `Portal Online`, `Agent Status`, and `Connection` status).
3. User signs in with Username + Password and completes TOTP MFA.
4. User triggers **VPN Connect** *(exact trigger mechanism — browser-to-agent vs. native Windows client — will be finalized in Phase 0 based on the chosen OSS VPN engine)*.
5. Backend verifies account status, role, `Device`, `agent_versions` minimum version, and assigned `VPN Policy`.
6. Client Agent receives verified configuration/authorization and brings up the WireGuard tunnel.
7. Backend logs a new `VPN Session` and `audit_logs` entry.
8. Portal displays `Connected` status and the assigned `VPN IP`.

### 2.3 Admin & Governance Features
- **User & Role Management**: Create, edit, disable users; assign `Admin` or `User` roles; reset user MFA.
- **Device & Peer Management**: View registered Windows `Devices` (multiple per user), view each device's static `VPN Peer` (public key + VPN IP), approve/revoke devices.
- **VPN Policy Management**: Define named `VPN Policies` (allowed private network CIDRs and optional port/protocol rules) assigned to roles or users, enforced via WireGuard `AllowedIPs` and VPN server firewall rules.
- **Session & Audit Logging**: Log every connect/disconnect cycle as a `VPN Session` in `vpn_sessions` and every administrative/auth action as an `Audit Event` (`GET /api/events/audit`).
- **`Posture Check` (Minimum Client Version Enforcement)**: Enforce minimum Windows VPN Client versions via NetBird `Posture Check` (`nb_version_check`); warn users on outdated `Devices` in `Companion Portal` and provide a download link for the required version *(no silent auto-updater in v1)*.

---

## 3. Domain Model & Database Schema

Canonical terms are defined in [GLOSSARY.md](../GLOSSARY.md): **`Device`**, **`VPN Peer`**, **`Routing Peer`**, **`VPN Session`**, **`VPN Policy`**, **`Posture Check`**, **`Audit Event`**, **`Companion Portal`**, **`Admin Dashboard`**.

*All 8 tables from [1796628906420.jpg](./1796628906420.jpg):*

| Table | Purpose | Key Relationships & Notes |
| :--- | :--- | :--- |
| `users` | User accounts | Stores username, password hash (local mock IdP), TOTP secret/enabled flag, active status, `role_id` |
| `roles` | Access roles (`Admin` / `User`) | Defines Portal permissions and default `VPN Policy` bindings |
| `devices` | Registered Windows machines | Many `devices` per `user`; tracks hostname/OS version, status, installed agent version |
| `vpn_peers` | WireGuard cryptographic identity & IP | **1-to-1 with `devices`**; stores WireGuard public key and static assigned VPN IP |
| `vpn_sessions` | Connection history log | New row on **every** connect/disconnect cycle (`connected_at`, `disconnected_at`, bytes/status, `device_id`, `user_id`) |
| `vpn_policies` | Network access rules | Named sets of allowed private CIDRs (and optional port/protocol rules) assigned to roles or users |
| `audit_logs` | Action & security trail | Immutable log of logins, MFA resets, connect/disconnects, user/device/policy changes |
| `agent_versions` | Client version registry | Tracks released Windows client versions, minimum required version flag, and installer download URL |

---

## 4. Phased Implementation Roadmap

### Phase 0 — Open-Source Foundation Evaluation (Spike / PoC)
**Goal**: Select the most stable open-source WireGuard foundation before building full features.

| Candidate | Core Stack | Pros | Cons |
| :--- | :--- | :--- | :--- |
| **Headscale** *(Leading Recommendation)* | Go (Tailscale OSS control server) | Rock-solid official Tailscale Windows client; lightweight; easy to run in GNS3 & AWS; native OIDC support (fits Mock IdP → Microsoft SSO cleanly); lets us build our own MANGO Portal + Mock IdP around it | No built-in Web Portal or TOTP (we build MANGO Portal + Mock IdP); uses Tailscale Windows client instead of a custom Windows Service |
| **Defguard** | Rust + React/TS + Postgres | Hub-and-spoke pure WireGuard; native connection-level TOTP MFA; built-in OIDC/Entra ID; Windows client, ACLs & audit logs included | Some enterprise features are commercial-tier; Rust backend harder to heavily customize; Connect happens in desktop app |
| **NetBird** | Go + TS | All-in-one (dashboard, policies, Windows client, OIDC); BSD-3 license; polished UX | Heavier multi-container stack (Management, Signal, Relay, IdP) for GNS3 lab; relies on external IdP for MFA |
| **wg-portal** | Go + Vue/TS + Postgres | Pure standard WireGuard; simple codebase to fork/modify; easiest to match exact 8-table schema & browser-triggered connect UX | No Windows Client Agent and no connection-level MFA out of the box (must build both) |

**Phase 0 Exit Criteria**:
- Spin up top 1–2 candidates locally (starting with **Headscale** and optionally **Defguard**).
- Verify: Windows client connection, OIDC auth hook, network policy enforcement, and API control for session/peer state.
- Record the final selection in `docs/adr/0003-open-source-vpn-foundation.md`.

---

### Phase 1 — Local Implementation (Portal + API + Mock IdP)
**Goal**: Build and verify the full application stack locally before introducing VM networking.

- **MVP Core**:
  - Monorepo scaffolding + PostgreSQL schema migrations for all 8 tables.
  - Mock OIDC/TOTP Identity Provider API (login, QR TOTP enrollment, OTP verify, JWT issue/refresh, Admin MFA reset).
  - MANGO VPN Portal UI: End-user sign-in, MFA prompt, status view (`Portal Online`, `Agent Status`, `Connection`, `VPN IP`), and basic Admin CRUD for `users`, `roles`, `devices`, and `vpn_peers`.
  - Mock/local VPN engine adapter so the frontend & API can be tested end-to-end without a live WireGuard tunnel.
- **Admin Governance (Phase 1b)**:
  - `vpn_policies` CRUD UI & API.
  - `vpn_sessions` history view & `audit_logs` viewer.
  - `agent_versions` registry UI + minimum-version check endpoint.

---

### Phase 2 — GNS3 Lab Simulation (Pseudo-Production Testing)
**Goal**: Validate real WireGuard tunnels, Windows clients, and network policies in a simulated infrastructure.

- Build GNS3 topology:
  - **Windows 10/11 VM(s)** running the Windows Client Agent.
  - **Linux VPN Server VM** running WireGuard + the chosen OSS VPN engine.
  - **Private Network Target VM(s)** (simulated internal app/database subnets) to prove `VPN Policy` allow/deny isolation.
- End-to-end test scenarios:
  - New user TOTP enrollment → login → connect → ping/access allowed internal subnet → blocked from unauthorized subnet.
  - Multiple `Devices` per user; confirm static `VPN Peer` IP persistence across reconnects.
  - Confirm every connect/disconnect writes to `vpn_sessions` and `audit_logs`.
  - Outdated client version check triggers warning/block + download link.
  - Admin disables user / revokes device → access is blocked.

---

### Phase 3 — AWS Cloud Deployment & Enterprise SSO Readiness *(Unlocked under Rolling Phase Window via [ADR-0005](../docs/adr/0005-phase3-aws-and-sso-architecture.md))*
**Goal**: Deploy MANGO VPN to AWS with Terraform, Let's Encrypt HTTPS/STUN, dual-profile corporate SSO readiness, and live `Posture Check` & `Admin`-only `Audit Event` visibility — developed in parallel across Track A and Track B without waiting on Phase 2 lab close-out (`#110`).

- **Track B (`infra/**`, `lab/**`)**:
  - Terraform AWS VPC (`infra/aws/`) with Public Subnet Control-Plane EC2 (`:443/tcp` Let's Encrypt Nginx HTTP/2 + `:3478/udp` STUN + EBS-backed PostgreSQL, RDS-compatible `DATABASE_URL`), Private Subnets (`10.10.20.0/24`, `10.10.10.0/24`), and headless `Routing Peer` EC2 (`MANGO-Routers`).
  - Production ACME/HTTPS compose overlay + automated PostgreSQL (`vpn_sessions`) & NetBird data backup/restore scripts.
  - Dual-profile OIDC configuration: embedded Dex + TOTP default out-of-the-box on AWS + zero-code `.env`/config cutover (`localAuthDisabled: true`) to Microsoft Entra ID or external corporate OIDC.
- **Track A (`apps/companion/**`, `theme/**`)**:
  - Live `Posture Check` minimum Windows VPN Client version warning banner & installer upgrade CTA (`GET /api/posture-checks` with `MIN_WINDOWS_CLIENT_VERSION` fallback).
  - External SSO provider label (`AUTH_PROVIDER_LABEL`), `login_expired` re-authentication UX, and safe least-privilege fallback for newly authenticated SSO users.
  - `Admin`-only `Audit Event` feed (`GET /api/events/audit`), deep `/api/companion/health` readiness probes, secret-safe structured JSON logging, and `/mango-theme/` CSS polish.
- **Phase-Closing Milestone**: Run smoke tests from real Windows laptops over the internet into private AWS VPC subnets (`#124` gates closing the Phase 3 Map `#116` only).

---

### Phase 4 — Capstone Hardening, Demo/Cost Automation & Handover Package *(Map `#127`)*
**Goal**: Complete all capstone submission, demonstration, resilience, and cloud cost-hygiene deliverables in parallel across both tracks via `/mango-autopilot`.

- **Track B (`infra/**`, `lab/**`)**:
  - Reproducible capstone demo-seeding (`infra/scripts/demo-seed.sh`) and automated full-stack HTTP/HTTPS verification (`infra/scripts/smoke-e2e.sh`).
  - Pre-destroy backup verification, Terraform teardown, and `$0` orphaned-resource AWS cost-guard automation (`infra/scripts/teardown-aws.sh`).
- **Track A (`apps/companion/**`, `theme/**`)**:
  - `Companion Portal` upstream-outage degraded state resilience, accessibility (`ARIA`/keyboard focus), and `apps/companion/README.md`.
  - Comprehensive 6-scenario capstone regression test suite covering multi-`Device` persistence, `Routing Peer` exclusion, `Posture Check` UX, `login_expired`, SSO fallback, and `Admin`-only `Audit Event` RBAC.
- **Shared Handover & Final Sign-Off**:
  - Root `README.md`, bilingual (`th` + `en`) User & IT Admin Operations Guide (`docs/capstone/OPERATIONS-GUIDE.md`), and 8-table + 4-diagram Traceability Matrix (`docs/capstone/TRACEABILITY-MATRIX.md`).
  - Final Capstone Demo Dry-Run, AWS Cost-Clean Teardown & Project Completion Sign-Off (`#134`).

---

## 5. Active 2-Developer Work Split (Post-ADR-0003)

Stack locked by [ADR-0003](../docs/adr/0003-open-source-vpn-foundation.md): **Next.js App Router (TypeScript) + PostgreSQL** for `apps/companion/`, **NetBird Self-Hosted (`netbird-server` + unmodified `netbirdio/dashboard`) + Nginx** for `infra/`.

| Track | Primary Owner | Directories | Responsibilities |
| :--- | :--- | :--- | :--- |
| **Track A (`track:a`) — Companion App & Branding** | **Rain** (`@Muhammadfarid09`) | `apps/companion/`, `theme/` | **Companion Portal** UI (OIDC login, end-user onboarding/status, Windows VPN Client download, `VPN Session` history), Companion API + 30s NetBird `GET /api/peers` poller + PostgreSQL `vpn_sessions` schema, local `NETBIRD_API_MODE=mock` mode, and shared company design tokens + `/mango-theme/theme.css` overlay for the **Admin Dashboard** |
| **Track B (`track:b`) — NetBird Infra, Policies & Lab** | **Sobree** (`@SobreeH`) | `infra/`, `lab/` | NetBird Self-Hosted Docker Compose (`netbird-server`, `dashboard`, `nginx`, `postgres`), Nginx reverse-proxy routing & `/mango-theme/` read-only mount, embedded Dex IdP + TOTP MFA setup, `VPN Policy` & `nb_version_check` posture check configuration, Windows VPN Client verification, and Phase 2 GNS3 lab topology |

### Shared Contracts (`contracts/`, `GLOSSARY.md`, `docs/adr/`)
Defined in [contracts/netbird-integration.md](../contracts/netbird-integration.md) so Rain and Sobree work in parallel with zero file overlap:
1. **Nginx URL Routing & `/mango-theme/` Mount Contract**: Exact path/host routing between Companion Portal, Admin Dashboard, Dex OIDC, and static theme assets.
2. **NetBird REST API & OIDC Contract**: Exact NetBird API endpoints/JSON shapes (`GET /api/peers`, `GET /api/users/current`) and OIDC client/env var contract (with `NETBIRD_API_MODE=mock` for offline Track A development).

---

## 6. Post-Phase 0 Decisions & Remaining Open Items

1. **Session Expiry & Active Tunnel Termination *(Resolved in ADR-0003)*:** Configured via NetBird Account **Peer Session Expiration (`peer_login_expiration: 28800` = 8 hours)** so tunnels automatically expire and require fresh TOTP MFA, while Admin `Device` revocation or user block immediately terminates active access.
2. **Portal ↔ Client Agent Connect Trigger *(Resolved in ADR-0003)*:** End users connect via the unmodified official BSD-3-Clause **NetBird Windows VPN Client** (which opens the browser OIDC + TOTP flow), while using the **Companion Portal** for onboarding, live connection/`VPN Peer` status, installer download, and `VPN Session` history.
3. **Phase 2 GNS3 Lab Topology *(Resolved in ADR-0004)*:** Full Docker Compose control plane runs inside an in-topology `NetBird-Server` Ubuntu 24.04 VM (`192.168.50.10`) over HTTPS (`https://*.mango.local`) with an internal Root CA, `Alpine-GW` DNS/WAN cut-off, offline GeoIP/installer hosting, and a headless Linux **`Routing Peer`** (`192.168.50.20`, group `MANGO-Routers`) forwarding into dual private target subnets (`10.10.20.0/24` and `10.10.10.0/24`).
4. **AWS Deployment Topology & Decoupled Rolling Phase Delivery *(Resolved in ADR-0005)*:** Terraform single-VPC AWS deployment (`infra/aws/`) with direct Let's Encrypt `:443/tcp` + `:3478/udp` Control-Plane EC2 (EBS-backed Postgres, RDS-compatible `DATABASE_URL`) and private-subnet `Routing Peer` EC2 (`10.10.20.0/24` + `10.10.10.0/24`), dual-profile Dex/Entra ID OIDC cutover (`localAuthDisabled: true`, `AUTH_PROVIDER_LABEL`), live `GET /api/posture-checks` & `Admin`-only `GET /api/events/audit` reads in `Companion Portal`, and a Rolling Phase Window + cross-OS CI/`infra-tools` setup so Rain (Windows) and Sobree (Linux) develop and check each other's work without waiting.
