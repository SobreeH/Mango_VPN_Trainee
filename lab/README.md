# Phase 2 GNS3 Lab

This lab exercises the MANGO VPN Phase 2 architecture with an in-topology NetBird control plane, internal HTTPS PKI, a WAN-capable Alpine gateway, a headless Routing Peer, Windows Devices, and two isolated private target subnets. Keep NetBird server and dashboard containers unmodified upstream images; use the NetBird HTTP API and supported configuration only.

## Topology

```text
NAT1 -> Alpine-GW -> Switch1 -> {NetBird-Server, Win11-Client, Win10-Client, Routing-Peer} -> Switch2 -> {Private-Target, Corp-Target}
```

`Alpine-GW` provides WAN access during setup and DNS for `admin.mango.local` and `portal.mango.local`; `wan-mode.sh off` cuts the lab off from WAN after required software and offline data are staged. `Routing-Peer` connects the VPN overlay to both target networks. The network names are canonical: the Routing Peer is infrastructure, not a user Device.

## Address plan

| Node / interface | Address | Purpose |
| --- | --- | --- |
| Alpine-GW LAN | `192.168.50.1` | Default gateway, DNS, WAN control |
| NetBird-Server | `192.168.50.10` | Control plane, Admin Dashboard, Companion Portal |
| Routing-Peer LAN | `192.168.50.20` | VPN subnet router on Switch1 |
| LAB LAN | `192.168.50.0/24` | Switch1 network |
| Routing-Peer web interface | `10.10.20.1/24` | Web target subnet gateway |
| Web-Target | `10.10.20.10` | Private web test target |
| Routing-Peer corp interface | `10.10.10.1/24` | Corporate target subnet gateway |
| Corp-Target | `10.10.10.10` | Corporate test target |
| Web subnet | `10.10.20.0/24` | User policy web-resource network |
| Corp subnet | `10.10.10.0/24` | Admin-only corporate network |

The two routed subnets are represented by `WEB_SUBNET_GW`, `WEB_TARGET_IP`, `CORP_SUBNET_GW`, and `CORP_TARGET_IP` in `lab/.env`. The `GNS3_PROJECT_DIR` default in `lab/.env.example` is a local example; copy it to the untracked `lab/.env` and adjust for your host.

## Domain terminology

- **Device**: a physical or virtual Windows machine registered to a user with the VPN Client installed.
- **VPN Peer**: the WireGuard identity bound one-to-one to a registered Device.
- **Routing Peer**: a headless Linux infrastructure node forwarding traffic to private subnets; it is not a user Device.
- **VPN Session**: one logged connection lifecycle for a Device.
- **VPN Policy**: named private CIDRs and optional port/protocol rules assigned to a role or user.
- **Companion Portal**: branded end-user app for onboarding, connection status, client download, and VPN Session history.
- **Admin Dashboard**: internal IT interface for users, roles, Devices, VPN Policies, audit logs, and minimum client versions.

## Online setup to offline verification

Run from the repository root unless a step specifies otherwise. Never commit runtime `.env` files, private keys, certificates, machine images, or GNS3 project files. Generated PKI and setup-key materials remain in ignored local paths.

1. Prepare the GNS3 project while GNS3 is closed. Set `GNS3_PROJECT_DIR` in local `lab/.env` (copy from `.env.example`), then inspect planned changes and apply them:

   ```bash
   cp lab/.env.example lab/.env
   # Edit lab/.env for this host if needed.
   lab/scripts/sync-gns3-topology.py --check
   lab/scripts/sync-gns3-topology.py --apply
   ```

   The topology synchronizer backs up the `.gns3` file to `lab/.local/backups/` before writing. Close the project in GNS3 first; `--force-while-open` is an explicit override and risks GNS3 overwriting the file.

2. Start the GNS3 project, locate the GNS3 Docker container IDs (`docker ps`), and configure `Alpine-GW` while keeping WAN online for OS/package setup and bundle staging:

   ```bash
   lab/scripts/configure-alpine-gw.sh --container <alpine-gw-container-id>
   lab/scripts/wan-mode.sh on --container <alpine-gw-container-id>
   lab/scripts/stage-offline-bundle.sh
   ```

   Verify that the Root CA, Windows installer, and NetBird GeoIP/geonames data needed by the offline lab are available in their documented staging locations before proceeding.

3. Generate the internal lab PKI, configure Phase 2 HTTPS settings in the local `infra/.env`, then build and start the in-topology stack with its TLS overlay and Companion Portal:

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

4. Bootstrap the Routing Peer (inside the `Routing-Peer` Ubuntu 24.04 VM) and configure the private target Docker containers from the host:

   ```bash
   # Inside Routing-Peer VM:
   sudo lab/scripts/bootstrap-routing-peer.sh --ca-cert /tmp/mango-root-ca.crt --setup-key-file /run/mango/router-setup-key

   # On the Linux host (against GNS3's Private-Target and Corp-Target containers):
   lab/scripts/configure-targets.sh --web-container <private-target-container-id> --corp-container <corp-target-container-id>
   ```

5. On both Windows 11 and Windows 10 Devices (elevated Administrator PowerShell), install the Root CA and official NetBird Windows VPN Client, configure the Management URL, and run the policy smoke tests:

   ```powershell
   .\lab\windows\Install-MangoVpnLab.ps1 -CaCertPath C:\Lab\mango-root-ca.crt
   .\lab\windows\Test-MangoVpnPolicies.ps1 -ExpectedRole User
   .\lab\windows\Test-MangoVpnPolicies.ps1 -ExpectedRole Admin
   ```

6. Verify `https://admin.mango.local` (Admin Dashboard) and `https://portal.mango.local` (Companion Portal), then test the User and Admin VPN Policies while WAN remains available. User access should be limited to the allowed web subnet/ports; Admin access should include both private subnets.

7. Cut off WAN on `Alpine-GW` and repeat verification to prove the lab is self-contained:

   ```bash
   lab/scripts/wan-mode.sh off --container <alpine-gw-container-id>
   ```

   From Windows Devices, confirm HTTPS and OIDC work without trust errors, the installer is served locally, and the Routing Peer continues to route according to VPN Policy. Verify that the NetBird control plane starts using the staged offline data. Restore WAN only when required for maintenance:

   ```bash
   lab/scripts/wan-mode.sh on --container <alpine-gw-container-id>
   ```

Review `docs/adr/0004-phase2-gns3-lab-architecture.md` and `infra/README.md` as the architectural source of truth for implementation details and expected policy behavior.
