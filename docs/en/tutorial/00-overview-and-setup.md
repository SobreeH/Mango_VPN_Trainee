# 00 · Overview & Setup

> 🌐 **Language / ภาษา**: **English** | [🇹🇭 ภาษาไทย](../../th/tutorial/00-overview-and-setup.md)
>
> 🏠 [Tutorial index](README.md) · **00 Overview & Setup** · [01 Local Development](01-track-a-local-dev.md) · [03 Cloud Deployment](03-track-c-cloud-deployment.md) · [04 Testing](04-testing-playbook.md) · [05 Reference](05-troubleshooting-and-reference.md) · [06 Docker Smoke Test](06-appendix-local-docker-smoke-test.md)

MANGO VPN v2 is a **Zero-Trust Role-Based Remote Access & Policy Management System** built on Headscale and official Tailscale clients. This chapter explains the components, how enrollment works, and how to prepare a development machine.

## 1. Architecture at a glance

- **MANGO API** authenticates Users, verifies TOTP, enforces role-based permissions, audits governance actions, and calls Headscale’s API. The Headscale API key stays server-side.
- **User Directory Adapter** is the API boundary for credential and identity lookup. Local development uses `local_prisma`; an external company directory can be integrated through the adapter.
- **Headscale Control Plane** coordinates the tailnet, distributes WireGuard keys, manages Nodes and routes, and applies the active HuJSON ACL Policy.
- **Official Tailscale clients** run on each enrolled device. Each enrolled device is a **Node** associated with a Headscale User.
- **Pre-Auth Keys** are short-lived enrollment credentials. MANGO derives the key’s **Role Tag** from the target User’s server-side role; the browser cannot choose a different tag.
- **Subnet Router** is a designated Node that advertises internal corporate IP ranges into the tailnet when access to non-tailnet resources is needed.
- **Portal** is the user-facing interface for authentication, Tailscale enrollment, and Admin governance.

```mermaid
flowchart LR
    User[User] --> Portal[Web Portal]
    Portal -->|HTTPS/API| API[MANGO API]
    API -->|Headscale REST API v1| HS[Headscale Control Plane]
    API --> DB[(PostgreSQL: MANGO identity, sessions, audit)]
    Tailscale[Official Tailscale Client] -->|Enrollment via Pre-Auth Key| HS
    HS -->|Node state, routes, ACL Policy| Tailscale
    Router[Subnet Router Node] -->|Advertised internal routes| HS
```

**Source of truth:** Headscale owns network state: Nodes, Pre-Auth Keys, approved routes, and the active ACL Policy. PostgreSQL stores MANGO identity, role, sessions, and audit records; it is not the authority for tailnet state.

## 2. Enrollment lifecycle

1. An Admin provisions a User with one of the roles `ADMIN`, `STAFF`, or `CUSTOMER`.
2. The User signs in to the portal and completes TOTP enrollment or verification.
3. The portal asks the MANGO API for a Pre-Auth Key. The API ensures the corresponding Headscale User exists and derives the Role Tag from the authenticated User’s role.
4. The user installs the official Tailscale client, then uses the displayed enrollment command on the device. The command includes the Headscale login-server URL and the one-time key.
5. Headscale registers the device as a Node. The active ACL Policy determines which Nodes and advertised networks it can reach.
6. Admins review Nodes, expire unused Pre-Auth Keys, manage route approvals, edit the HuJSON ACL Policy, and review Audit Logs from the portal.

A Pre-Auth Key is a credential: treat it like a password, use the shortest practical lifetime, and do not paste it into tickets, logs, or chat. Expire it after enrollment if it remains valid and is no longer needed.

## 3. Prerequisites

For local development, install:

| Tool | Purpose |
|---|---|
| Git `>=2.30` | Clone and manage the repository. |
| Node.js `>=18` (20 LTS recommended) and npm `>=9` | Install workspaces, run the API/portal, and build/test. |
| Docker Engine with Compose v2, or Docker Desktop | Run local PostgreSQL and Headscale. |
| Authenticator app | Generate TOTP codes for sign-in. |
| Official Tailscale client | Enroll a test device as a Node. Download from [tailscale.com/download](https://tailscale.com/download). |

Run repository readiness checks:

```bash
npm run check:env
```

Docker should be running before continuing. Verify with:

```bash
docker info
docker compose version
```

## 4. Install dependencies and initialize secrets

From the repository root:

```bash
npm install
npm run build
npm run env:init
```

The initializer creates a private `.env` based on `.env.example`, generates fresh database/JWT/TOTP secrets, and sets Headscale defaults. It does not create the Headscale API key. If `.env` already exists, it leaves it unchanged unless `--force` is supplied. Do not use `--force` on a working environment unless you intend to rotate its secrets.

Create a Headscale API key after starting Headscale, as described in [chapter 01](01-track-a-local-dev.md). Store it only in the server-side `HEADSCALE_API_KEY` setting in `.env`; never put it in portal build-time variables or browser code.

## 5. Important configuration

| Setting | Purpose |
|---|---|
| `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`, `POSTGRES_PORT` | Local PostgreSQL identity and published host port. |
| `DATABASE_URL` | Prisma connection string for host-run API and migration commands. Keep its database credentials aligned with the PostgreSQL settings. |
| `JWT_SECRET`, `REFRESH_SECRET` | Sign rotating MANGO access and refresh sessions. Use independent random values. |
| `TOTP_ENCRYPTION_KEY` | Encrypt stored TOTP secrets; the application expects 64 hexadecimal characters. |
| `HEADSCALE_URL` | API-to-Headscale URL. In Compose, the service address is `http://headscale:8080`; for host-run development, use `http://127.0.0.1:8080`. |
| `HEADSCALE_PUBLIC_URL` | Login-server URL placed in the Tailscale enrollment command. It must be reachable from the client device. |
| `HEADSCALE_API_KEY` | Server-side credential used by the MANGO API. Keep it private. |
| `AUTH_DIRECTORY_MODE` | Selects the User Directory Adapter; local development defaults to `local_prisma`. |
| `CORS_ORIGIN`, `VITE_API_URL` | Browser origin allowed by the API and the API base URL used by the portal. |

Use the [environment reference](05-troubleshooting-and-reference.md#environment-reference) for the settings most relevant to this handbook. The repository `.env.example` may also contain settings for older, retired components; do not configure or rely on those for the v2 Headscale flow.

---

**Next:** [01 Local Development](01-track-a-local-dev.md) →
