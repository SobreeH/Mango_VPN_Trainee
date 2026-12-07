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
> - [ADR-0002: Local Mock Identity Provider Behind an SSO-Ready Auth Boundary](../docs/adr/0002-mock-idp-for-future-sso.md)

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
- **Session & Audit Logging**: Log every connect/disconnect cycle in `vpn_sessions` and every administrative/auth action in `audit_logs`.
- **Agent Version Enforcement**: Track Windows client versions in `agent_versions`; warn or block outdated clients and provide a download link for the required version *(no silent auto-updater in v1)*.

---

## 3. Domain Model & Database Schema

Canonical terms are defined in [GLOSSARY.md](../GLOSSARY.md): **`Device`**, **`VPN Peer`**, **`VPN Session`**, **`VPN Policy`**.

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

### Phase 3 — AWS Cloud Deployment
**Goal**: Deploy MANGO VPN to AWS *(detailed AWS architecture to be designed in a dedicated future session after Phase 2 passes)*.

- Provision AWS VPC, Linux EC2 WireGuard VPN gateway, Portal/API hosting, managed PostgreSQL (or container DB), HTTPS/TLS, and security groups.
- Run smoke tests from real Windows laptops over the internet into private AWS VPC subnets.
- Prepare cutover plan from Mock IdP to company Microsoft Entra ID (SSO) when company tenant details are ready.

---

## 5. Recommended 2-Developer Work Split

Recommended stack for AI-assisted productivity (adjust if Phase 0 selects a fork with a fixed stack): **TypeScript (Next.js/React)** for Portal, **Go or TypeScript (Node.js)** + **PostgreSQL** for Management API & Mock IdP.

| Track | Primary Owner | Responsibilities |
| :--- | :--- | :--- |
| **Track A — Portal, Auth & Admin** | **Developer 1** | MANGO VPN Portal UI (User Connect view + Admin Dashboard); Mock OIDC/TOTP Identity Provider API; JWT issuance/refresh; `users`, `roles`, `audit_logs`, and `agent_versions` APIs & UI |
| **Track B — VPN Engine, Policies & Lab** | **Developer 2** | Phase 0 OSS VPN engine spike (Headscale/Defguard/etc.); WireGuard Server & `VPN Policy` enforcement; `devices`, `vpn_peers`, and `vpn_sessions` backend integration; Windows Client Agent setup; GNS3 VM lab topology |

### Shared Contracts (Define First in Phase 1)
To let both developers work in parallel with minimal merge conflicts:
1. **Database Schema (`migrations/`)**: Agree on the 8-table PostgreSQL schema upfront.
2. **OpenAPI / REST Spec**: Agree on the API contract between Portal ↔ Management API ↔ VPN Engine Adapter.
3. **Auth / OIDC Contract**: Agree on JWT claims (`sub`, `role`, `device_id`, `mfa_verified`) issued by the Mock IdP.

---

## 6. Open Decisions / Footnotes (Revisit After Phase 0)

1. **Session Expiry & Active Tunnel Termination**: Decide whether Admin revocation or a max session TTL (e.g., 8 hours) immediately tears down an active WireGuard tunnel and forces fresh TOTP MFA *(implementation depends on the Phase 0 OSS engine's node/key expiry mechanics)*.
2. **Portal ↔ Client Agent Connect Trigger**: Decide whether users click `VPN CONNECT` inside the browser Portal (via a local `127.0.0.1` Agent API) or connect via the OSS native Windows desktop client while using the browser Portal for auth/status/admin.
3. **AWS Deployment Topology (Phase 3)**: Finalize VPC layout, EC2/ECS sizing, DNS/TLS, and RDS vs. self-hosted Postgres in a dedicated AWS planning session after Phase 2.
