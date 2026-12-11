# Phase 2 GNS3 Lab — Mango-VPN-Lab (3-zone WAN)

This lab exercises the MANGO VPN Phase 2 architecture in a dedicated GNS3 project, **`Mango-VPN-Lab`**, with an in-topology NetBird control plane, internal HTTPS PKI, a 3-zone WAN layout, a headless Routing Peer, Windows Devices plus a Chromium Admin Browser, and two isolated private target subnets. The pre-existing pure **`NetBird-Lab`** project is left untouched. Keep the NetBird server and dashboard containers unmodified upstream images; use the NetBird HTTP API and supported configuration only.

## Topology

```text
NAT1 (WAN)
  └─ WAN-Core-GW (Alpine, 4 NIC: eth0=WAN DHCP, eth1/eth2/eth3)
       ├─ eth1  Cloud-Switch        192.168.50.0/24  ── Mango-Server 192.168.50.10
       ├─ eth3  ISP transit         198.51.100.0/24  ── Remote-NAT-GW 198.51.100.2
       │                                                   └─ Remote-Switch 172.16.10.0/24
       │                                                        ├─ Win11-Client
       │                                                        ├─ Win10-Client
       │                                                        └─ Admin-Browser (Chromium)
       └─ eth2  Corp transit        192.168.60.0/24  ── Routing-Peer 192.168.60.20
                                                            └─ Corp-LAN-Switch 10.10.{20,10}.0/24
                                                                 ├─ Private-Target 10.10.20.10
                                                                 └─ Corp-Target    10.10.10.10
```

- **Zone 1 (Cloud / Control Plane)** — `Cloud-Switch` (`192.168.50.0/24`) with `Mango-Server` (`192.168.50.10`, Ubuntu 24.04) running the control plane, Admin Dashboard, and Companion Portal.
- **Zone 2 (Remote Users NAT)** — `Remote-NAT-GW` (`198.51.100.2` on the ISP transit, `172.16.10.1` on the remote LAN) NATs the remote-user `Remote-Switch` (`172.16.10.0/24`) behind a real WAN hop so the lab exercises NAT traversal. It serves DHCP and forwards DNS to `WAN-Core-GW`.
- **Zone 3 (Corporate Branch)** — `Routing-Peer` (`192.168.60.20` on the corp transit, `10.10.20.1/24` + `10.10.10.1/24` on `Corp-LAN-Switch`) forwards overlay traffic into the two private target subnets.
- **WAN Core** — `NAT1` connects `WAN-Core-GW` (Alpine, 4 NIC) to the outside world. It runs `dnsmasq` resolving `admin.mango.local` and `portal.mango.local` to `Mango-Server`, provides a toggleable WAN kill-switch (`wan-mode.sh on|off`), and deliberately holds **no route to `10.10.0.0/16`** (only the Routing-Peer owns those).

The network names are canonical: the Routing Peer is infrastructure, not a user Device.

## Address plan

| Zone | Node / interface | Address | Purpose |
| --- | --- | --- | --- |
| WAN Core | NAT1 | DHCP (host) | External WAN uplink |
| WAN Core | WAN-Core-GW eth0 | DHCP (NAT1) | WAN uplink |
| WAN Core | WAN-Core-GW eth1 | `192.168.50.1/24` | Cloud gateway / DNS for Zone 1 |
| WAN Core | WAN-Core-GW eth2 | `192.168.60.1/24` | Corp transit gateway (Zone 3) |
| WAN Core | WAN-Core-GW eth3 | `198.51.100.1/24` | ISP transit gateway (Zone 2) |
| Zone 1 | Cloud subnet | `192.168.50.0/24` | `Cloud-Switch` network |
| Zone 1 | Mango-Server | `192.168.50.10` | Control plane, Admin Dashboard, Companion Portal |
| Zone 2 | ISP transit subnet | `198.51.100.0/24` | WAN hop between `WAN-Core-GW` and `Remote-NAT-GW` |
| Zone 2 | Remote-NAT-GW eth0 | `198.51.100.2/24` | Remote-NAT WAN address (gw `198.51.100.1`) |
| Zone 2 | Remote-NAT-GW eth1 | `172.16.10.1/24` | Remote LAN gateway + DHCP (`.100–.200`) + DNS forwarder |
| Zone 2 | Remote subnet | `172.16.10.0/24` | `Remote-Switch` network |
| Zone 2 | Remote-Switch clients | DHCP `172.16.10.100–200` | Win11-Client, Win10-Client, Admin-Browser |
| Zone 3 | Corp transit subnet | `192.168.60.0/24` | Transit between `WAN-Core-GW` and `Routing-Peer` |
| Zone 3 | Routing-Peer eth0 | `192.168.60.20/24` | Corp transit address (gw/DNS `192.168.60.1`) |
| Zone 3 | Routing-Peer eth1 | `10.10.20.1/24`, `10.10.10.1/24` | Corp-LAN-Switch gateways |
| Zone 3 | Private-Target | `10.10.20.10` | Private web test target (User policy) |
| Zone 3 | Corp-Target | `10.10.10.10` | Corporate test target (Admin-only) |

The subnets and gateways are represented by `CLOUD_SUBNET`, `CLOUD_GW_IP`, `NETBIRD_SERVER_IP`, `CORP_TRANSIT_SUBNET`, `CORP_TRANSIT_GW_IP`, `ROUTING_PEER_LAN_IP`, `ISP_TRANSIT_SUBNET`, `ISP_TRANSIT_GW_IP`, `REMOTE_NAT_WAN_IP`, `REMOTE_LAN_SUBNET`, `REMOTE_LAN_GW_IP`, `WEB_SUBNET_GW`, `WEB_TARGET_IP`, `CORP_SUBNET_GW`, and `CORP_TARGET_IP` in `lab/.env`. The `GNS3_PROJECT_DIR` default in `lab/.env.example` is a local example; copy it to the untracked `lab/.env` and adjust for your host.

## Domain terminology

- **Device**: a physical or virtual Windows machine registered to a user with the VPN Client installed.
- **VPN Peer**: the WireGuard identity bound one-to-one to a registered Device.
- **Routing Peer**: a headless Linux infrastructure node forwarding traffic to private subnets; it is not a user Device.
- **VPN Session**: one logged connection lifecycle for a Device.
- **VPN Policy**: named private CIDRs and optional port/protocol rules assigned to a role or user.
- **Companion Portal**: branded end-user app for onboarding, connection status, client download, and VPN Session history.
- **Admin Dashboard**: internal IT interface for users, roles, Devices, VPN Policies, audit logs, and minimum client versions.

## Online setup to offline verification

Run from the repository root unless a step specifies otherwise. Never commit runtime `.env` files, private keys, certificates, machine images, or GNS3 project files. Generated PKI and setup-key materials remain in ignored local paths. The dedicated `Mango-VPN-Lab` project is fully independent of the pure `NetBird-Lab` project — never point these steps at `NetBird-Lab`.

1. Prepare the GNS3 project while GNS3 is closed. Set `GNS3_PROJECT_DIR` in local `lab/.env` (copy from `.env.example`) to the dedicated `Mango-VPN-Lab` project directory, then inspect planned changes and apply them:

   ```bash
   cp lab/.env.example lab/.env
   # Edit lab/.env for this host if needed (GNS3_PROJECT_DIR points at Mango-VPN-Lab).
   lab/scripts/sync-gns3-topology.py --check
   lab/scripts/sync-gns3-topology.py --apply
   ```

   The topology synchronizer backs up the `.gns3` file to `lab/.local/backups/` before writing. Close the project in GNS3 first; `--force-while-open` is an explicit override and risks GNS3 overwriting the file.

2. Start the GNS3 project, locate the GNS3 Docker container IDs (`docker ps`), and configure **`WAN-Core-GW`** while keeping WAN online for OS/package setup and bundle staging:

   ```bash
   lab/scripts/configure-alpine-gw.sh --role wan-core --container <wan-core-gw-container-id>
   lab/scripts/wan-mode.sh on --container <wan-core-gw-container-id>
   lab/scripts/stage-offline-bundle.sh
   ```

   `--role wan-core` (the default) assigns `192.168.50.1/24` / `192.168.60.1/24` / `198.51.100.1/24` to `eth1`/`eth2`/`eth3`, enables forwarding + MASQUERADE on `eth0`, and starts `dnsmasq` on all three LAN/transit interfaces resolving `admin.mango.local` and `portal.mango.local` to `192.168.50.10` with no route to `10.10.0.0/16`. Verify the Root CA, Windows installer, and NetBird GeoIP/geonames data needed by the offline lab are available in their documented staging locations before proceeding.

3. Configure **`Remote-NAT-GW`** (the Zone 2 NAT/DHCP router) against its container:

   ```bash
   lab/scripts/configure-alpine-gw.sh --role remote-nat --container <remote-nat-gw-container-id>
   ```

   This assigns `198.51.100.2/24` to `eth0` (default gateway `198.51.100.1`), `172.16.10.1/24` to `eth1`, enables forwarding + MASQUERADE on `eth0`, and runs `dnsmasq` serving DHCP `172.16.10.100–200` on `eth1` while forwarding DNS to `198.51.100.1` (the WAN-Core-GW). The Windows Devices and Admin-Browser receive their addresses here.

4. Generate the internal lab PKI, configure Phase 2 HTTPS settings in the local `infra/.env`, then build and start the in-topology stack on `Mango-Server` with its TLS overlay and Companion Portal:

   ```bash
   infra/scripts/generate-lab-pki.sh
   docker compose -f infra/docker-compose.yml -f infra/docker-compose.tls.yml --profile companion up -d --build
   ```

   Complete the one-time Admin Dashboard user setup, sign in, and configure `NETBIRD_API_TOKEN` in local `infra/.env` as described in `infra/README.md`. Then bootstrap authentication and policies, including a Routing Peer setup key:

   ```bash
   infra/scripts/bootstrap-auth.sh
   infra/scripts/seed-policies.sh --write-router-setup-key infra/.certs/router-setup-key
   ```

   Keep `infra/.certs/router-setup-key` secret and never print or commit it.

5. Bootstrap the Routing Peer (inside the `Routing-Peer` Ubuntu 24.04 VM) and configure the private target containers from the host:

   ```bash
   # Inside Routing-Peer VM (transit eth0 192.168.60.20 -> gateway/DNS 192.168.60.1):
   sudo lab/scripts/bootstrap-routing-peer.sh --ca-cert /tmp/mango-root-ca.crt --setup-key-file /run/mango/router-setup-key

   # On the Linux host (against GNS3's Private-Target and Corp-Target containers):
   lab/scripts/configure-targets.sh --web-container <private-target-container-id> --corp-container <corp-target-container-id>
   ```

6. On both Windows 11 and Windows 10 Devices (elevated Administrator PowerShell), install the Root CA and official NetBird Windows VPN Client, configure the Management URL, and run the policy smoke tests:

   ```powershell
   .\lab\windows\Install-MangoVpnLab.ps1 -CaCertPath C:\Lab\mango-root-ca.crt
   .\lab\windows\Test-MangoVpnPolicies.ps1 -ExpectedRole User
   .\lab\windows\Test-MangoVpnPolicies.ps1 -ExpectedRole Admin
   ```

7. Use the **Admin-Browser** (Chromium Docker node on `Remote-Switch`) for fast, scriptable UI and OIDC checks without waiting for Windows boot: open `https://admin.mango.local` (Admin Dashboard) and `https://portal.mango.local` (Companion Portal), confirm the internal Root CA is trusted, and complete an OIDC login. Then verify the User and Admin VPN Policies while WAN remains available. User access should be limited to the allowed web subnet/ports; Admin access should include both private subnets.

8. Cut off WAN on `WAN-Core-GW` and repeat verification to prove the lab is self-contained:

   ```bash
   lab/scripts/wan-mode.sh off --container <wan-core-gw-container-id>
   ```

   From the Windows Devices and Admin-Browser, confirm HTTPS and OIDC work without trust errors, the installer is served locally, and the Routing Peer continues to route according to VPN Policy. Verify that the NetBird control plane starts using the staged offline data. Restore WAN only when required for maintenance:

   ```bash
   lab/scripts/wan-mode.sh on --container <wan-core-gw-container-id>
   ```

Review `docs/adr/0004-phase2-gns3-lab-architecture.md` and `infra/README.md` as the architectural source of truth for implementation details and expected policy behavior.
