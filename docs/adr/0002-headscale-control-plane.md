# 0002: Headscale Control Plane & Official Tailscale Client Architecture

Status: accepted

Maintaining custom Go endpoint and gateway components (`Sobree/agent-windows`, `Sobree/vpn-daemon`), vendor-specific `FORTINET` and `CISCO` drivers, and local `mock-agent.js` / `mock-daemon.js` simulators created high operational overhead and duplicated WireGuard mesh coordination, NAT traversal, and cross-platform client packaging. We decided to replace those custom Go services, vendor drivers, and mock simulators with **Headscale** (`database.type: sqlite`, `policy.mode: database`) paired with official **Tailscale** clients across Windows, macOS, Linux, iOS, and Android.

`Sobree/api` (Fastify, Prisma, PostgreSQL 16, TOTP MFA, and rotating JWT sessions) remains the Zero-Trust Auth and Backend-for-Frontend (BFF) control plane. It drives the Headscale REST API v1 directly, maintaining a 1:1 MANGO User → Headscale User mapping and issuing short-lived, role-tagged Pre-Auth Keys (`tag:admin`, `tag:staff`, `tag:customer`) that bind enrolled Tailscale nodes to Headscale's database-backed HuJSON ACL policy. To decouple identity lookup from local storage, `Sobree/api` introduces a pluggable `UserDirectoryAdapter` seam (`local_prisma` for a simulated company database in development/testing, and `external_db` ready to integrate with the company's existing login database later). `Rain/portal` is repurposed around **Nodes**, **Pre-Auth Keys**, **Connect with Tailscale**, a **HuJSON ACL Policy Editor**, **Users**, **Audit Logs**, and **Analytics**.

## Considered Options

- **Headscale + BFF Pre-Auth Keys (chosen)**: Offloads WireGuard key exchange, DERP/NAT traversal, cross-platform clients, and ACL distribution to Headscale and official Tailscale clients while keeping MANGO's existing Fastify/Prisma TOTP MFA, RBAC, audit logging, and `UserDirectoryAdapter` seam as the single governance layer.
- **Keycloak / Authentik OIDC IdP Integration**: Rejected because operating a separate OIDC Identity Provider adds infrastructure complexity, duplicates MANGO's existing TOTP MFA and user provisioning flows, and complicates integration with the company's existing login database.
- **Keeping Custom Go Agent & Gateway Daemon (`Sobree/agent-windows` + `Sobree/vpn-daemon`)**: Rejected because maintaining custom Windows services, `nftables` enforcement, `openconnect` wrappers, and mock simulators slows delivery and lags behind official Tailscale client reliability and OS support.

## Consequences

- `Sobree/agent-windows`, `Sobree/vpn-daemon`, `FORTINET`/`CISCO` provider drivers, `scripts/mock-agent.js`, and `scripts/mock-daemon.js` are retired; Headscale is the sole source of truth for nodes, pre-auth keys, routes, and active ACL policies.
- `Sobree/api` owns authentication, TOTP MFA, audit trails, and 1:1 Headscale user synchronization, authenticating to Headscale with a server-side API key that is never exposed to browsers.
- `UserDirectoryAdapter` isolates credential and user-directory lookups behind a single interface, allowing a clean switch from `local_prisma` to `external_db` without rewriting auth or Headscale orchestration logic.
- `Rain/portal` and `Rain/admin` manage Headscale nodes, pre-auth keys, subnet routes, and HuJSON ACL policies through `Sobree/api` rather than legacy device/gateway/session tables.
