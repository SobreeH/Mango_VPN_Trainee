# Phase 2 GNS3 Lab — Mango-VPN-Lab (5-zone WAN)

This lab exercises the MANGO VPN Phase 2 architecture in a dedicated GNS3 project, **`Mango-VPN-Lab`**, with an in-topology NetBird control plane (`netbird-server` unmodified upstream image), Mango-branded **Admin Dashboard** ([ADR-0006](../docs/adr/0006-full-surface-mango-branding.md), serving its AGPLv3 Section 13 Corresponding Source at `/downloads/mango-dashboard-source.tar.gz`), internal HTTPS PKI, a realistic **5-zone WAN** layout (Cloud + Remote WFH + Mango HQ + Customer Branch A + Customer Branch B), three headless Routing Peers, Windows Devices running the Mango-branded Windows **VPN Client** (`mango-vpn-setup.exe`, `BSD-3-Clause`) plus a Chromium Admin Browser, and three isolated private target subnets. The pre-existing pure **`NetBird-Lab`** project is left untouched.

## Topology

```text
NAT1 (WAN)
  └─ WAN-Core-GW (Alpine, 6 NIC: eth0=WAN DHCP, eth1..eth5)
       ├─ eth1  Cloud-Switch         192.168.50.0/24  ── Mango-Server 192.168.50.10
       ├─ eth2  HQ transit           192.168.60.0/24  ── HQ-Routing-Peer 192.168.60.20
       │                                                    └─ HQ-LAN-Switch 10.10.10.0/24
       │                                                         ├─ Corp-Target    10.10.10.10
       │                                                         ├─ Win10-Client
       │                                                         └─ Admin-Browser (Chromium)
       ├─ eth3  ISP transit          198.51.100.0/24  ── Remote-NAT-GW 198.51.100.2
       │                                                    └─ Remote-Switch 172.16.10.0/24
       │                                                         └─ Win11-Client
       ├─ eth4  CustA transit        192.168.61.0/24  ── CustA-Routing-Peer 192.168.61.20
       │                                                    └─ CustA-LAN-Switch 10.10.20.0/24
       │                                                         ├─ Private-Target 10.10.20.10
       │                                                         └─ CustA-Employee (alpine:3.20)
       └─ eth5  CustB transit        192.168.62.0/24  ── CustB-Routing-Peer 192.168.62.20
                                                            └─ CustB-LAN-Switch 10.10.30.0/24
                                                                 └─ CustB-Target 10.10.30.10
```

- **Zone 1 (Cloud / Control Plane)** — `Cloud-Switch` (`192.168.50.0/24`) with `Mango-Server` (`192.168.50.10`, Ubuntu 24.04) running the control plane, Admin Dashboard, and Companion Portal.
- **Zone 2 (Remote WFH)** — `Remote-NAT-GW` (`198.51.100.2` on the ISP transit, `172.16.10.1` on the remote LAN) NATs the remote-user `Remote-Switch` (`172.16.10.0/24`) behind a real WAN hop so the lab exercises NAT traversal. It serves DHCP to `Win11-Client` and forwards DNS to `WAN-Core-GW`.
- **Zone 3 (Mango HQ)** — `HQ-Routing-Peer` (`192.168.60.20` on the HQ transit, `10.10.10.1/24` on `HQ-LAN-Switch`) forwards overlay traffic into the HQ private subnet hosting `Corp-Target` (`10.10.10.10`), `Win10-Client`, and the `Admin-Browser`. It can serve DHCP (`10.10.10.100–200`) and DNS forwarding on the HQ LAN via `--enable-lan-dhcp`.
- **Zone 4 (Customer Branch A)** — `CustA-Routing-Peer` (`192.168.61.20` on the CustA transit, `10.10.20.1/24` on `CustA-LAN-Switch`) forwards into `Private-Target` (`10.10.20.10`, serving the SC-ERP v4.2 demo site) and the lightweight `CustA-Employee` workstation (`alpine:3.20`).
- **Zone 5 (Customer Branch B)** — `CustB-Routing-Peer` (`192.168.62.20` on the CustB transit, `10.10.30.1/24` on `CustB-LAN-Switch`) forwards into `CustB-Target` (`10.10.30.10`, nginx on `:80` and `:8080`, serving the WMS-SKL demo site).
- **WAN Core** — `NAT1` connects `WAN-Core-GW` (Alpine, 6 NIC) to the outside world. It runs `dnsmasq` on `eth1..eth5` resolving `admin.mango.local` and `portal.mango.local` to `Mango-Server`, provides a toggleable WAN kill-switch (`wan-mode.sh on|off`), and deliberately holds **no route to `10.10.0.0/16`** (only the Routing Peers own those).

The network names are canonical: each Routing Peer is infrastructure, not a user Device.

## Address plan

| Zone | Node / interface | Address | Purpose |
| --- | --- | --- | --- |
| WAN Core | NAT1 | DHCP (host) | External WAN uplink |
| WAN Core | WAN-Core-GW eth0 | DHCP (NAT1) | WAN uplink |
| WAN Core | WAN-Core-GW eth1 | `192.168.50.1/24` | Cloud gateway / DNS for Zone 1 |
| WAN Core | WAN-Core-GW eth2 | `192.168.60.1/24` | HQ transit gateway (Zone 3) |
| WAN Core | WAN-Core-GW eth3 | `198.51.100.1/24` | ISP transit gateway (Zone 2) |
| WAN Core | WAN-Core-GW eth4 | `192.168.61.1/24` | CustA transit gateway (Zone 4) |
| WAN Core | WAN-Core-GW eth5 | `192.168.62.1/24` | CustB transit gateway (Zone 5) |
| Zone 1 | Cloud subnet | `192.168.50.0/24` | `Cloud-Switch` network |
| Zone 1 | Mango-Server | `192.168.50.10` | Control plane, Admin Dashboard, Companion Portal |
| Zone 2 | ISP transit subnet | `198.51.100.0/24` | WAN hop between `WAN-Core-GW` and `Remote-NAT-GW` |
| Zone 2 | Remote-NAT-GW eth0 | `198.51.100.2/24` | Remote-NAT WAN address (gw `198.51.100.1`) |
| Zone 2 | Remote-NAT-GW eth1 | `172.16.10.1/24` | Remote LAN gateway + DHCP (`.100–.200`) + DNS forwarder |
| Zone 2 | Remote subnet | `172.16.10.0/24` | `Remote-Switch` network |
| Zone 2 | Win11-Client | DHCP `172.16.10.100–200` | Remote-WFH Windows 11 Device |
| Zone 3 | HQ transit subnet | `192.168.60.0/24` | Transit between `WAN-Core-GW` and `HQ-Routing-Peer` |
| Zone 3 | HQ-Routing-Peer eth0 | `192.168.60.20/24` | HQ transit address (gw/DNS `192.168.60.1`) |
| Zone 3 | HQ-Routing-Peer eth1 | `10.10.10.1/24` | HQ-LAN-Switch gateway (+ optional DHCP `.100–.200`) |
| Zone 3 | Corp-Target | `10.10.10.10` | Corporate test target (Admin-only), nginx `:80` serving the Mango Service Desk demo (`theme/demo-sites/mango-hq`) |
| Zone 3 | Win10-Client | DHCP `10.10.10.100–200` | HQ Windows 10 Device |
| Zone 3 | Admin-Browser | DHCP `10.10.10.100–200` | Chromium Docker node for scriptable UI/OIDC checks |
| Zone 4 | CustA transit subnet | `192.168.61.0/24` | Transit between `WAN-Core-GW` and `CustA-Routing-Peer` |
| Zone 4 | CustA-Routing-Peer eth0 | `192.168.61.20/24` | CustA transit address (gw/DNS `192.168.61.1`) |
| Zone 4 | CustA-Routing-Peer eth1 | `10.10.20.1/24` | CustA-LAN-Switch gateway |
| Zone 4 | Private-Target | `10.10.20.10` | Private web test target (User policy), nginx `:80`/`:8080` serving the SC-ERP v4.2 demo (`theme/demo-sites/customer-a`) |
| Zone 4 | CustA-Employee | `10.10.20.0/24` | Lightweight customer workstation (`alpine:3.20`) |
| Zone 5 | CustB transit subnet | `192.168.62.0/24` | Transit between `WAN-Core-GW` and `CustB-Routing-Peer` |
| Zone 5 | CustB-Routing-Peer eth0 | `192.168.62.20/24` | CustB transit address (gw/DNS `192.168.62.1`) |
| Zone 5 | CustB-Routing-Peer eth1 | `10.10.30.1/24` | CustB-LAN-Switch gateway |
| Zone 5 | CustB-Target | `10.10.30.10` | Customer Branch B test target, nginx `:80`/`:8080` serving the WMS-SKL demo (`theme/demo-sites/customer-b`) |

The subnets and gateways are represented by `CLOUD_SUBNET`, `CLOUD_GW_IP`, `NETBIRD_SERVER_IP`, `HQ_TRANSIT_SUBNET`, `HQ_TRANSIT_GW_IP`, `HQ_ROUTING_PEER_IP`, `HQ_SUBNET_GW`, `CORP_SUBNET_GW`, `CORP_TARGET_IP`, `ISP_TRANSIT_SUBNET`, `ISP_TRANSIT_GW_IP`, `REMOTE_NAT_WAN_IP`, `REMOTE_LAN_SUBNET`, `REMOTE_LAN_GW_IP`, `CUSTA_TRANSIT_SUBNET`, `CUSTA_TRANSIT_GW_IP`, `CUSTA_ROUTING_PEER_IP`, `CUSTA_SUBNET_GW`, `WEB_SUBNET_GW`, `WEB_TARGET_IP`, `CUSTB_TRANSIT_SUBNET`, `CUSTB_TRANSIT_GW_IP`, `CUSTB_ROUTING_PEER_IP`, `CUSTB_SUBNET_GW`, and `CUSTB_TARGET_IP` in `lab/.env`. The `GNS3_PROJECT_DIR` default in `lab/.env.example` is a local example; copy it to the untracked `lab/.env` and adjust for your host.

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

   The topology synchronizer backs up the `.gns3` file to `lab/.local/backups/` before writing. Close the project in GNS3 first; `--force-while-open` is an explicit override and risks GNS3 overwriting the file. When neither `--project-file` nor `GNS3_PROJECT_FILE` is set, the synchronizer auto-detects the project file inside `GNS3_PROJECT_DIR`, preferring `Mango-VPN-Lab.gns3` and otherwise requiring exactly one `*.gns3` file.

2. Start the GNS3 project, locate the GNS3 Docker container IDs (`docker ps`), and configure **`WAN-Core-GW`** while keeping WAN online for OS/package setup and bundle staging:

   ```bash
   lab/scripts/configure-alpine-gw.sh --role wan-core --container <wan-core-gw-container-id>
   lab/scripts/wan-mode.sh on --container <wan-core-gw-container-id>
   lab/scripts/stage-offline-bundle.sh
   # Optional fallback if skipping the Docker cross-build:
   # lab/scripts/stage-offline-bundle.sh --stock-fallback
   ```

   `--role wan-core` (the default) assigns `192.168.50.1/24` / `192.168.60.1/24` / `198.51.100.1/24` / `192.168.61.1/24` / `192.168.62.1/24` to `eth1`/`eth2`/`eth3`/`eth4`/`eth5`, enables forwarding + MASQUERADE on `eth0`, and starts `dnsmasq` on all five LAN/transit interfaces resolving `admin.mango.local` and `portal.mango.local` to `192.168.50.10` with no route to `10.10.0.0/16`. `stage-offline-bundle.sh` stages `infra/downloads/mango-vpn-setup.exe` (reusing an existing build or invoking `infra/scripts/build-vpn-client.sh` by default, or fetching upstream `pkgs.netbird.io` with `--stock-fallback`) alongside compatibility copy `netbird-installer.exe`, `SHA256SUMS.txt`, and `version.json`. Verify the Root CA, Windows installer artifacts, and NetBird GeoIP/geonames data needed by the offline lab are available before proceeding.

3. Configure **`Remote-NAT-GW`** (the Zone 2 NAT/DHCP router) against its container:

   ```bash
   lab/scripts/configure-alpine-gw.sh --role remote-nat --container <remote-nat-gw-container-id>
   ```

   This assigns `198.51.100.2/24` to `eth0` (default gateway `198.51.100.1`), `172.16.10.1/24` to `eth1`, writes `nameserver 198.51.100.1` to `/etc/resolv.conf` before any `apk add` (so a fresh container can resolve DNS), enables forwarding + MASQUERADE on `eth0`, and runs `dnsmasq` serving DHCP `172.16.10.100–200` on `eth1` while forwarding DNS to `198.51.100.1` (the WAN-Core-GW). `Win11-Client` receives its address here.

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

5. Bootstrap the three Routing Peers (inside each Ubuntu 24.04 VM) and configure the private target containers from the host. HQ also serves DHCP + DNS on its LAN so `Win10-Client` and `Admin-Browser` get addresses:

   ```bash
   # Inside HQ-Routing-Peer VM (transit eth0 192.168.60.20 -> gateway/DNS 192.168.60.1):
   sudo lab/scripts/bootstrap-routing-peer.sh --site hq --enable-lan-dhcp \
     --ca-cert /tmp/mango-root-ca.crt --setup-key-file /run/mango/router-setup-key

   # Inside CustA-Routing-Peer VM (transit eth0 192.168.61.20 -> gateway/DNS 192.168.61.1):
   sudo lab/scripts/bootstrap-routing-peer.sh --site custa \
     --ca-cert /tmp/mango-root-ca.crt --setup-key-file /run/mango/router-setup-key

   # Inside CustB-Routing-Peer VM (transit eth0 192.168.62.20 -> gateway/DNS 192.168.62.1):
   sudo lab/scripts/bootstrap-routing-peer.sh --site custb \
     --ca-cert /tmp/mango-root-ca.crt --setup-key-file /run/mango/router-setup-key

   # On the Linux host (against GNS3's Private-Target, Corp-Target and CustB-Target containers).
   # Each container gets its offline demo site from theme/demo-sites/ (override with --demo-sites-dir <dir>):
   lab/scripts/configure-targets.sh \
     --web-container <private-target-container-id> \
     --corp-container <corp-target-container-id> \
     --custb-container <custb-target-container-id>
   ```

6. On both Windows 11 (Remote WFH) and Windows 10 (Mango HQ) Devices (elevated Administrator PowerShell), install the Root CA and Mango-branded Windows **VPN Client** (`mango-vpn-setup.exe`, falling back to `netbird-installer.exe` if only legacy is staged), verify `SHA256SUMS.txt`, configure the Management URL, and run the policy smoke tests:

   ```powershell
   # Fast-path unsigned "Run anyway" test-drive mode (default: strict SHA-256 verified, logs [WARN] if unsigned)
   .\lab\windows\Install-MangoVpnLab.ps1 -CaCertPath C:\Lab\mango-root-ca.crt
   # Optional: enforce Authenticode signature (-RequireAuthenticode) or trust lab-CA signing (-TrustLabCodeSigning)
   .\lab\windows\Test-MangoVpnPolicies.ps1 -ExpectedRole User
   .\lab\windows\Test-MangoVpnPolicies.ps1 -ExpectedRole Admin
   ```

   *(If installing `mango-vpn-setup.exe` manually via browser in test-drive mode, verify its hash against `https://admin.mango.local/downloads/SHA256SUMS.txt` and choose Windows SmartScreen **"More info" -> "Run anyway"**.)*

7. Use the **Admin-Browser** (Chromium Docker node on `HQ-LAN-Switch`) for fast, scriptable UI and OIDC checks without waiting for Windows boot: open `https://admin.mango.local` (Admin Dashboard) and `https://portal.mango.local` (Companion Portal), confirm the internal Root CA is trusted, and complete an OIDC login. Then verify the User and Admin VPN Policies while WAN remains available. User access should be limited to the allowed web subnets/ports; Admin access should include all private subnets.

8. Cut off WAN on `WAN-Core-GW` and repeat verification to prove the lab is self-contained:

   ```bash
   lab/scripts/wan-mode.sh off --container <wan-core-gw-container-id>
   ```

   From the Windows Devices and Admin-Browser, confirm HTTPS and OIDC work without trust errors, the installer is served locally, and the Routing Peers continue to route according to VPN Policy. Verify that the NetBird control plane starts using the staged offline data. Restore WAN only when required for maintenance:

   ```bash
   lab/scripts/wan-mode.sh on --container <wan-core-gw-container-id>
   ```

Review `docs/adr/0004-phase2-gns3-lab-architecture.md`, `docs/adr/0006-full-surface-mango-branding.md`, and `infra/README.md` as the architectural source of truth for implementation details and expected policy behavior.
