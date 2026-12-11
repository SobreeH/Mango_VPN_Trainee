# Phase 2 GNS3 Lab Architecture: Five-Zone WAN Topology, In-Topology HTTPS Control Plane & Internal PKI

- **Status**: Accepted (2026-12-09)

In Phase 1, all MANGO VPN services ran on a single loopback origin (`http://*.mango.localhost:8080`), where browsers permit WebCrypto (`crypto.subtle` for OIDC PKCE) and Go gRPC accepts cleartext `h2c`. Moving to **Phase 2 (GNS3 Lab Simulation)** introduces distinct virtual machines and routed network zones. Non-localhost plain HTTP breaks browser OIDC PKCE, and the official NetBird Windows VPN Client requires trusted TLS for Management/Signal gRPC.

The dedicated **`Mango-VPN-Lab`** is a realistic five-zone topology behind a six-NIC Alpine **WAN-Core-GW**. It keeps the control plane on the Cloud LAN, puts the remote WFH Device behind a separate NAT, and gives HQ plus two customer sites separate transit links, LANs, and Routing Peers. WAN-Core-GW provides name resolution and a controllable WAN boundary, but has **zero routes to `10.10.0.0/16`**: private networks are reachable only through enrolled Routing Peers and authorized VPN Policies, never through the WAN router.

## Considered Options

- **Option A — Dedicated Five-Zone WAN `Mango-VPN-Lab` (Chosen)**: Runs the unmodified MANGO VPN Docker Compose stack inside an in-topology Ubuntu 24.04 QEMU VM (`Mango-Server`, `192.168.50.10`, `6144 MB` RAM), behind an internal Root CA + HTTPS `:443` Nginx overlay. Separate remote, HQ, and customer LANs exercise NAT traversal and multi-customer VPN Policy isolation while allowing realistic WAN cut-off drills.
- **Option B — Host-Bridged Docker Stack**: Runs containers directly on the Linux host bridged into GNS3 via `virbr-gns3`. Rejected because host networking hides firewall, DNS, routing, and offline air-gap failure modes that Phase 2 exists to catch before AWS deployment.
- **Option C — One shared private LAN / one Routing Peer**: Rejected because it cannot demonstrate independent customer boundaries or verify that a Routing Peer does not grant cross-customer access.

## Topology

`NAT1` connects to WAN-Core-GW `eth0`. The core router's other interfaces attach to independent transit segments; it does not bridge the private LANs or install routes to their `10.10.0.0/16` prefixes.

| Zone | Segment and nodes | Addressing and purpose |
|---|---|---|
| WAN Core | `NAT1` ↔ `WAN-Core-GW`, a six-NIC Alpine router | `eth0`: WAN DHCP; `eth1`: Cloud `192.168.50.1/24`; `eth2`: HQ transit `192.168.60.1/24`; `eth3`: ISP/Remote transit `198.51.100.1/24`; `eth4`: Customer Branch A transit `192.168.61.1/24`; `eth5`: Customer Branch B transit `192.168.62.1/24`. Runs `dnsmasq` for the lab names and `wan-mode.sh on|off` kill-switch. No routes to `10.10.0.0/16`. |
| Zone 1 — Cloud | `Cloud-Switch` + `Mango-Server` | `192.168.50.0/24`; server at `192.168.50.10`, Ubuntu 24.04, 6144 MB RAM. Hosts the unmodified MANGO VPN stack, HTTPS endpoints, and internal PKI services. |
| Zone 2 — Remote WFH NAT | WAN-Core-GW Remote transit ↔ `Remote-NAT-GW` ↔ `Remote-Switch` + `Win11-Client` | `Remote-NAT-GW` transit address `198.51.100.2`; Remote LAN `172.16.10.0/24`. Alpine DHCP, NAT masquerade, and DNS forwarding isolate the remote WFH Device behind NAT. |
| Zone 3 — Mango HQ Admin Office | WAN-Core-GW HQ transit ↔ `HQ-Routing-Peer` ↔ `HQ-LAN-Switch` + `Corp-Target`, `Win10-Client`, `Admin-Browser` | Routing Peer transit `192.168.60.20`; HQ LAN `10.10.10.0/24`; `Corp-Target` `10.10.10.10`; `Win10-Client` is the in-office HQ Device; `Admin-Browser` runs Chromium for Admin Dashboard verification. |
| Zone 4 — Customer Branch A | WAN-Core-GW Branch A transit ↔ `CustA-Routing-Peer` ↔ `CustA-LAN-Switch` + `Private-Target`, `CustA-Employee` | Routing Peer transit `192.168.61.20`; Customer A LAN `10.10.20.0/24`; `Private-Target` `10.10.20.10` exposes `:80` and `:8080`; `CustA-Employee` is a lightweight workstation. |
| Zone 5 — Customer Branch B | WAN-Core-GW Branch B transit ↔ `CustB-Routing-Peer` ↔ `CustB-LAN-Switch` + `CustB-Target` | Routing Peer transit `192.168.62.20`; Customer B LAN `10.10.30.0/24`; `CustB-Target` `10.10.30.10` exposes `:80` and `:8080`. |

The branch and HQ Routing Peers each forward only their own LAN prefix into the VPN overlay. Zone 2's NAT gateway provides remote egress and DNS forwarding; it is not a Routing Peer and does not route private customer or HQ subnets. WAN-Core-GW's `dnsmasq` resolves `admin.mango.local` and `portal.mango.local` to `192.168.50.10`. Its kill-switch controls WAN connectivity without adding a path around the VPN Policies.

## Key Architectural Decisions & Consequences

1. **Dual-Mode `infra/` (Preserving Phase 1 HTTP + Adding Composable TLS)**:
   - `infra/docker-compose.yml` and `infra/nginx/nginx.conf` keep `http://*.mango.localhost:8080` as the zero-certificate default so Track A local development and CI stay friction-free.
   - `infra/docker-compose.tls.yml` + `infra/nginx/nginx.tls.conf` layer HTTPS `:443` (`http2 on;` for NetBird gRPC + `:80 → https://` redirect) using runtime-generated certificates stored in untracked `infra/.certs/` (`ca.crt`, `tls.crt`, `tls.key` with SANs `admin.mango.local`, `portal.mango.local`, `192.168.50.10`).
   - Because Node.js does not use the container OS trust store by default, `infra/docker-compose.tls.yml` mounts `ca.crt` read-only into `companion` with `NODE_EXTRA_CA_CERTS=/etc/ssl/mango/ca.crt` so server-side OIDC discovery and token exchange against `https://admin.mango.local/oauth2` succeed with zero code changes in `apps/companion/`.
   - Windows 10/11 `Devices` (`Win11-Client`, `Win10-Client`) import `ca.crt` into `Cert:\LocalMachine\Root`; Chromium in `Admin-Browser` trusts the lab CA for Admin Dashboard checks.

2. **DNS, Offline Air-Gap Readiness & Local Installer Hosting**:
   - WAN-Core-GW runs `dnsmasq` resolving `admin.mango.local` and `portal.mango.local` to `192.168.50.10` and provides a toggleable WAN cut-off (`wan-mode.sh on|off`) so initial image/package setup can run online and end-to-end verification can run 100% offline. The `off` mode is a kill-switch; it must not add or retain any route to `10.10.0.0/16`.
   - Configure NetBird with `disableGeoliteUpdate: true` and persist `server.store.encryptionKey` across restarts and air-gap runs; losing or regenerating this key is not an acceptable recovery strategy. Before severing WAN, lab scripts pre-seed `/var/lib/netbird/` (`GeoLite2-City_*.mmdb`, `geonames_*.db`) so `netbird-server` starts without external downloads or startup timeouts, and cache the official BSD-3-Clause NetBird Windows installer under Nginx `/downloads/` (`WINDOWS_CLIENT_DOWNLOAD_URL=https://admin.mango.local/downloads/...`). No runtime dependency on public DNS, geolocation updates, or the public Internet is permitted during offline verification.

3. **Multi-Customer `VPN Policy` Isolation**:
   - `HQ-Routing-Peer` advertises only `10.10.10.0/24`, `CustA-Routing-Peer` only `10.10.20.0/24`, and `CustB-Routing-Peer` only `10.10.30.0/24`. Enroll each headless Linux node via a NetBird Setup Key in the router group and bind it as a Network Router with masquerading enabled only for its own prefix. Do not merge these LANs into a shared route or use WAN-Core-GW as a private-network router.
   - Seed role-scoped `VPN Policies` and verify both allowed and denied traffic end to end: **Admin** may reach HQ (`10.10.10.0/24`), Customer A (`10.10.20.0/24`), and Customer B (`10.10.30.0/24`); **User** may reach Customer A only, on TCP `:80` and `:443`; **Customer-B** may reach Customer B only, on TCP `:80` and `:443`. Neither User nor Customer-B may reach the other customer LAN or HQ. The targets' lab `:8080` listener is not implicitly authorized by the `:80`/`:443` policies. Confirm that connectivity to any `10.10.0.0/16` destination fails when the corresponding VPN Policy is absent, even though an unrelated zone is online.

4. **`Routing Peer` Boundary & Visibility Invariants**:
   - The three site routers are headless Linux infrastructure nodes enrolled with Setup Keys and canonical group membership; they are **Routing Peers**, not human `Device`s. Their LAN forwarding role does not grant them user identity or bypass VPN Policy enforcement.
   - Because Setup-Key Routing Peers appear in NetBird `GET /api/peers` with `user_id: ""` and router group membership, `contracts/netbird-integration.md` mandates excluding them from `VPN Session` records and user `Device` views in the `Companion Portal`. Keep the distinct `Win11-Client` remote WFH Device and `Win10-Client` in-office HQ Device visible as user Devices; do not count a Routing Peer as a Device or VPN Session.
