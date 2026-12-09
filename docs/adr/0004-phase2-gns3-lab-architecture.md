# Phase 2 GNS3 Lab Architecture: In-Topology HTTPS Control Plane, Internal PKI & Dual-Subnet Routing Peer

- **Status**: Accepted (2026-12-09)

In Phase 1, all MANGO VPN services ran on a single loopback origin (`http://*.mango.localhost:8080`), where browsers permit WebCrypto (`crypto.subtle` for OIDC PKCE) and Go gRPC accepts cleartext `h2c`. Moving to **Phase 2 (GNS3 Lab Simulation)** introduces distinct virtual machines over simulated LANs (`Switch1` `192.168.50.0/24` and `Switch2` `10.10.0.0/16`), where non-localhost plain HTTP breaks browser OIDC PKCE and the official NetBird Windows VPN Client requires trusted TLS for Management/Signal gRPC.

We decided to run the unmodified MANGO VPN Docker Compose stack **inside an in-topology Ubuntu 24.04 QEMU VM (`NetBird-Server`, `192.168.50.10`, `6144 MB` RAM)** behind an **internal Root CA + HTTPS `:443` Nginx overlay**, paired with an **`Alpine-GW` (`192.168.50.1`) DNS/NAT router** and a headless Linux **`Routing Peer` (`192.168.50.20`)** forwarding into two private target subnets (`10.10.20.0/24` and `10.10.10.0/24`).

## Considered Options

- **Option A — In-Topology Control-Plane VM (`NetBird-Server` inside GNS3 — Chosen)**: Runs the exact Docker Compose stack (`netbird-server`, `dashboard`, `postgres`, `nginx`, `companion`, `companion-poller`) inside the GNS3 Ubuntu 24.04 VM (`192.168.50.10`), mirroring Phase 3 AWS EC2 deployment and allowing realistic WAN cut-off drills at `Alpine-GW`.
- **Option B — Host-Bridged Docker Stack**: Runs containers directly on the Linux host bridged into GNS3 via `virbr-gns3`. Rejected because host networking hides firewall, DNS, and offline air-gap failure modes that Phase 2 exists to catch before AWS deployment.

## Key Architectural Decisions & Consequences

1. **Dual-Mode `infra/` (Preserving Phase 1 HTTP + Adding Composable TLS)**:
   - `infra/docker-compose.yml` and `infra/nginx/nginx.conf` keep `http://*.mango.localhost:8080` as the zero-certificate default so Track A local development and CI stay friction-free.
   - `infra/docker-compose.tls.yml` + `infra/nginx/nginx.tls.conf` layer HTTPS `:443` (`http2 on;` for NetBird gRPC + `:80 → https://` redirect) using runtime-generated certificates stored in untracked `infra/.certs/` (`ca.crt`, `tls.crt`, `tls.key` with SANs `admin.mango.local`, `portal.mango.local`, `192.168.50.10`).
   - Because Node.js does not use the container OS trust store by default, `infra/docker-compose.tls.yml` mounts `ca.crt` read-only into `companion` with `NODE_EXTRA_CA_CERTS=/etc/ssl/mango/ca.crt` so server-side OIDC discovery and token exchange against `https://admin.mango.local/oauth2` succeed with zero code changes in `apps/companion/`.
   - Windows 10/11 `Devices` (`Win11-Client`, `Win10-Client`) import `ca.crt` into `Cert:\LocalMachine\Root`.

2. **DNS, Offline Air-Gap Readiness & Local Installer Hosting**:
   - `Alpine-GW` (`192.168.50.1`) runs `dnsmasq` resolving `admin.mango.local` and `portal.mango.local` to `192.168.50.10` and provides a toggleable WAN cut-off (`wan-mode.sh on|off`) so initial image/package setup can run online and end-to-end verification can run 100% offline.
   - Before severing WAN, lab scripts pre-seed `/var/lib/netbird/` (`GeoLite2-City_*.mmdb`, `geonames_*.db`) so `netbird-server` boots offline without startup timeouts, and cache the official BSD-3-Clause NetBird Windows installer under Nginx `/downloads/` (`WINDOWS_CLIENT_DOWNLOAD_URL=https://admin.mango.local/downloads/...`).

3. **`Routing Peer` Boundary & Dual-Subnet Policy Isolation**:
   - A headless Ubuntu 24.04 **`Routing Peer`** (`192.168.50.20` on `Switch1`, `10.10.20.1/24` + `10.10.10.1/24` on `Switch2`) enrolls via a NetBird Setup Key auto-assigned to group `MANGO-Routers`, which `seed-policies.sh` binds as the Network Router (`masquerade: true`) for `MANGO-Private-Network`.
   - Two target containers on `Switch2` (`Web-Target` at `10.10.20.10` on `:80`/`:8080`, and `Corp-Target` at `10.10.10.10` on `:80`) allow empirical verification of both subnet and port/protocol `VPN Policy` isolation (`User` allowed `10.10.20.0/24` TCP `80/443` only; `Admin` allowed `10.10.0.0/16` all traffic).
   - Because Setup-Key `Routing Peer` nodes appear in NetBird `GET /api/peers` with `user_id: ""` and group `MANGO-Routers`, `contracts/netbird-integration.md` mandates excluding them from `vpn_sessions` and user `Device` views in `Companion Portal`.
