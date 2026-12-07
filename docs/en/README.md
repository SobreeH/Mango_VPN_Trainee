# MANGO VPN v2

> 🌐 **Language / ภาษา**: **English** | [🇹🇭 ภาษาไทย](../th/README.md)

MANGO VPN is a Zero-Trust, role-based remote access and policy management system built on the **Headscale Control Plane** and official **Tailscale** clients. Admins provision accounts; users enroll Nodes with short-lived, role-tagged **Pre-Auth Keys**. The API handles identity, MFA, and governance, while Headscale owns network state and applies the HuJSON **ACL Policy**.

## Documentation

- [Architecture decision: Headscale Control Plane and official Tailscale clients](../adr/0002-headscale-control-plane.md)
- [Domain glossary](../../GLOSSARY.md)
- [AI development and scoping guide](../../AGENTS.md)

The retired v1 GNS3 lab is archived in [`archive/v1-gns3/`](../../archive/v1-gns3/); it is not part of the v2 runtime or setup.

## Architecture

The repository uses npm workspaces: `packages/*`, `Sobree/*`, and `Rain/*`.

| Workspace / path | Responsibility | Local address / data |
|---|---|---|
| [`packages/shared`](../../packages/shared) (`@mango/shared`) | Shared TypeScript API contracts, DTOs, and enums. | — |
| [`Sobree/api`](../../Sobree/api) (`@mango/api`) | Fastify API, Prisma persistence, pluggable **User Directory Adapter** (`local_prisma` or `external_db`), TOTP MFA, rotating JWT sessions, and the server-side Headscale REST API v1 client. | API `:4000`; PostgreSQL 16 |
| [`Rain/admin`](../../Rain/admin) (`@mango/rain-admin`) | Admin governance plugin and database seeder, mounted by the API. | Routes mounted under `/api` |
| [`Rain/portal`](../../Rain/portal) (`@mango/portal`) | React web portal for sign-in, role-based views, Node and Pre-Auth Key workflows, policy editing, audit logs, and analytics. | Dev role views `:3000` / `:3001` / `:3002`; Docker portal `:3000` |
| [`deploy/headscale`](../../deploy/headscale) | Headscale configuration and default HuJSON ACL Policy. Headscale uses SQLite and `policy.mode: database`. | Headscale Control Plane `:8080` |

```mermaid
flowchart LR
    Browser["Rain Portal<br/>:3000 / :3001 / :3002"] -->|"HTTPS / API"| API["Fastify API<br/>:4000"]
    API -->|"Prisma"| PG[("PostgreSQL 16<br/>identity and audit data")]
    API -->|"Headscale REST API v1<br/>server-side API key"| HS["Headscale Control Plane<br/>:8080, SQLite"]
    TS["Official Tailscale clients<br/>enrolled Nodes"] <-->|"coordination and policy"| HS
    HS -->|"advertised private routes"| SR["Subnet Router Node<br/>tag:router"]
```

### Connection lifecycle

1. The user signs in with a password. The **User Directory Adapter** verifies the credentials against the configured directory.
2. The user enrolls TOTP MFA or verifies a time-based code. The API then issues the authenticated session.
3. The API synchronizes the MANGO User to a Headscale user (one-to-one mapping) when preparing enrollment, and records the Headscale user ID on the MANGO User.
4. The API issues a short-lived Pre-Auth Key. The server derives its Role Tag from the authenticated user's role: `tag:admin`, `tag:staff`, or `tag:customer`.
5. The user enrolls an official Tailscale client as a Node. For a device that should accept advertised routes, the command shape is:

   ```sh
   tailscale up --login-server=<HEADSCALE_URL> --authkey=<PRE_AUTH_KEY> --accept-routes
   ```

6. A designated Node can be configured as a **Subnet Router** with Role Tag `tag:router`; it advertises private network routes. Admins approve its routes through the API.
7. Headscale distributes the HuJSON ACL Policy. The policy determines which Role Tags and Nodes can reach each other and advertised networks.

```mermaid
sequenceDiagram
    autonumber
    actor User
    participant Portal as "Rain Portal"
    participant API as "Fastify API (:4000)"
    participant DB as "PostgreSQL 16"
    participant HS as "Headscale Control Plane (:8080)"
    participant TS as "Official Tailscale client"
    User->>Portal: Password sign-in
    Portal->>API: /api/auth/login
    API->>DB: User Directory Adapter + rate limit data
    API-->>Portal: MFA setup or verification challenge
    User->>Portal: TOTP code
    Portal->>API: /api/auth/verify-otp
    API-->>Portal: Authenticated session
    Portal->>API: Create Pre-Auth Key
    API->>HS: Ensure mapped user; create key with server-derived Role Tag
    API->>DB: Store mapping and audit record
    API-->>Portal: Pre-Auth Key and enrollment command
    User->>TS: tailscale up with Headscale URL and key
    TS->>HS: Enroll Node
    HS-->>TS: Node configuration and ACL Policy
    Note over HS: Subnet Router routes are approved and filtered by the ACL Policy
```

### Network roles and default policy

The canonical roles are **Admin** (`ADMIN`), **Staff** (`STAFF`), and **Customer** (`CUSTOMER`). Their Role Tags are assigned server-side from the authenticated account; clients cannot choose a different tag when requesting a key. The default policy in [`deploy/headscale/default-policy.hujson`](../../deploy/headscale/default-policy.hujson) declares `tag:router` as the route approver and allows:

- `tag:admin` to `10.99.0.0/24`;
- `tag:admin` and `tag:staff` to `10.20.0.0/16`;
- `tag:admin`, `tag:staff`, and `tag:customer` to `10.30.0.0/24`.

The deployed policy is held in Headscale's database policy store and can be managed through the Admin API and portal.

## Data ownership

The Prisma schema contains exactly five models:

| Prisma model | Purpose |
|---|---|
| `Role` | Defines the `ADMIN`, `STAFF`, and `CUSTOMER` roles. |
| `User` | Account and authentication metadata, TOTP state, directory identity, role, and the one-to-one Headscale user ID mapping. |
| `AuditLog` | Records governance and security actions. |
| `RefreshToken` | Stores hashed refresh-token records for rotation, family revocation, and expiry. |
| `AuthRateLimit` | Tracks failed authentication attempts and temporary lockouts. |

**Headscale is the sole source of truth** for Nodes, Pre-Auth Keys, Subnet Routes, and active ACL Policies. PostgreSQL stores MANGO identity, the Headscale user mapping, authentication/session metadata, and audit history; it does not own authoritative network state. The Headscale API key stays on the server and is never sent to the portal.

## API overview

All endpoints are served by `Sobree/api` on `:4000`. Authentication and user self-service routes are grouped under `/api/auth/*` and `/api/vpn/me/*`:

| Area | Representative endpoints | Purpose |
|---|---|---|
| Authentication | `/api/auth/login`, `/api/auth/verify-otp`, `/api/auth/refresh`, `/api/auth/logout`, `/api/auth/me` | Password sign-in, TOTP MFA, rotating sessions, sign-out, and current-user details. |
| User self-service | `/api/vpn/me/nodes`, `/api/vpn/me/preauth-keys`, `/api/vpn/me/preauth-keys/expire` | List a user's Nodes and Pre-Auth Keys, issue a role-tagged key, or expire one. |
| Admin: users | `/api/users`, `/api/users/:id/status` | Provision and manage accounts. |
| Admin: Nodes | `/api/nodes`, `/api/nodes/:id/expire`, `/api/nodes/:id`, `/api/nodes/:id/routes` | Inspect, expire, delete Nodes, and approve Subnet Router routes. |
| Admin: Pre-Auth Keys | `/api/preauth-keys`, `/api/preauth-keys/expire` | List, issue, and expire keys. |
| Admin: ACL Policy | `/api/policy`, `/api/policy/templates` | Read and update the HuJSON ACL Policy and list policy templates. |
| Admin: audit and analytics | `/api/audit-logs`, `/api/analytics/summary` | Review audit history and analytics. |

The `@mango/rain-admin` plugin is protected by authentication and an Admin role check. In the current implementation it is mounted at `/api`, so the Admin endpoints above do **not** add a separate `/api/admin` path segment. See the route modules under [`Rain/admin/src`](../../Rain/admin/src) for request details.

## Quick start

Prerequisites: Node.js 18 or newer and npm. For the full local stack, install Docker with Docker Compose v2.

1. Install workspace dependencies and build:

   ```sh
   npm install
   npm run build
   ```

2. Create the root `.env` from `.env.example` with `npm run env:init`, then set the required PostgreSQL credentials, API secrets, `HEADSCALE_API_KEY`, and the public Headscale URL reachable by enrolling devices. Keep `.env` private.
3. Start the local stack:

   ```sh
   npm run docker:up
   ```

   Compose starts PostgreSQL 16, Headscale, the API, and the portal. Defaults expose PostgreSQL on host `:15432`, Headscale on `:8080`, the API on `:4000`, and the portal on `:3000`.
4. Set `SEED_ADMIN_USERNAME` and `SEED_ADMIN_PASSWORD` in your shell, then seed the initial Admin account:

   ```sh
   npm run db:seed
   ```

5. Open `http://localhost:3000`, sign in, and enroll TOTP MFA. Check API, database, and Headscale status at `http://localhost:4000/health`.

To stop the stack, run `npm run docker:down`. Follow container output with `npm run docker:logs`.

### Host-run development

The root scripts also support running the API and portal outside Docker. `npm run db:start` starts the embedded PostgreSQL 16 development database; `npm run db:generate` generates Prisma Client and `npm run db:migrate` applies migrations. Start the API with `npm run dev:api`, and a portal with `npm run dev:portal`. Headscale must also be available and configured for API and enrollment flows.

`npm run dev:portal:all` starts the Admin, Staff, and Customer portal views together on `:3000`, `:3001`, and `:3002`. The individual `dev:portal:admin`, `dev:portal:staff`, and `dev:portal:customer` scripts start one role view.

## Docker and role test targets

The standard `docker-compose.yml` runs `postgres`, `headscale`, `api`, and `portal`. An optional `derper` service is available through the `derper` Compose profile.

The `docker-compose.test-targets.yml` overlay adds a `tag:router` Tailscale Node, isolated sample networks for Admin, Staff, and Customer access, and a local test harness at `http://localhost:3090`. Start and stop that environment with:

```sh
npm run docker:test-targets:up
npm run docker:test-targets:down
```

The overlay is for testing route advertisement and ACL Policy behavior; it does not replace Headscale as network-state authority.

## Root npm scripts

| Command | Action |
|---|---|
| `npm run check:env` | Check local tool readiness. |
| `npm run env:init` | Initialize the root `.env` from the example. |
| `npm run dev:api` | Run the API in development mode. |
| `npm run dev:portal` | Run the default Admin portal view. |
| `npm run dev:portal:admin` / `:staff` / `:customer` | Run one role-specific portal view. |
| `npm run dev:portal:all` | Run all three portal views together. |
| `npm run dev:demo` | Start the three role portals; PostgreSQL, Headscale, and the API must be started separately. |
| `npm run build` | Build `@mango/shared` and each workspace with a build script. |
| `npm run lint` | Run lint scripts in workspaces that define one. |
| `npm test` | Run test scripts in workspaces that define one. |
| `npm run db:start` | Start embedded PostgreSQL 16 for local development. |
| `npm run db:reset-local` | Reset the local embedded database. |
| `npm run db:generate` | Generate Prisma Client. |
| `npm run db:migrate` | Apply Prisma migrations in development. |
| `npm run db:seed` | Seed the roles and initial Admin account. |
| `npm run docker:up` / `docker:down` / `docker:logs` | Start, stop, or follow logs for the standard Compose stack. |
| `npm run docker:test-targets:up` / `docker:test-targets:down` | Start or stop the optional role test-target overlay. |

## Further reading

- [ADR 0002](../adr/0002-headscale-control-plane.md) explains the architecture decision and its consequences.
- [`deploy/headscale/config.yaml`](../../deploy/headscale/config.yaml) configures the local Headscale Control Plane.
- [`deploy/headscale/default-policy.hujson`](../../deploy/headscale/default-policy.hujson) is the starter ACL Policy.
- [`Sobree/api/prisma/schema.prisma`](../../Sobree/api/prisma/schema.prisma) defines the five PostgreSQL models.
