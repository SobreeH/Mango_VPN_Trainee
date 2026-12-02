> 🌐 **Language / ภาษา**: **English** | [🇹🇭 ภาษาไทย](../../th/deploy/gns3.md)

# MANGO VPN Track B GNS3 Lab: Technical Reference

> Step-by-step instructions live in the tutorial: [Track B: GNS3 Mock Cloud Lab](../tutorial/02-track-b-gns3-mock-cloud.md). This page is the concise reference: the address plan, the templates, the provisioner and helper scripts, and the generated files. It does not repeat the Windows onboarding walkthrough.

This directory builds one local GNS3 lab project that imitates a small corporate network, two ISPs, and a cloud. The lab is a proof of concept. Its job is to show the full remote-access path end to end with a real WireGuard tunnel and real nftables role policies, on one Linux host.

## 1. One GNS3 project and the shared-versus-managed boundary

Track B is **one GNS3 project**, `Mango-VPN-TrackB` (15 nodes, 14 links). The project's cloud side is a single EC2-style Linux server (`cloud-ec2-server`) that runs the whole control plane in Docker Compose: Postgres, gateway, API, portal, and Caddy.

| Scope | Items |
|---|---|
| **Inside the GNS3 project** | MikroTik CHR routers (`isp-a-router`, `isp-b-router`, `vpc-router`). Ethernet switches (`internet-sw`, `isp-a-sw`, `isp-b-sw`). Linked-clone Windows desktops (`admin-win11`, `customer-win11`, `staff-win10`). Zone targets (`target-admin`, `target-staff`, `target-customer`). The database (`mango-gns3-postgres`) and everything in it: users, TOTP enrollments, and policies. |
| **Shared on the Linux host** | The `virbr-gns3` bridge (`203.0.113.1/24`), the `mango-inet0` TAP, and the `mango_pseudo_isp` nftables NAT (`host-pseudo-isp.sh`). The `203.0.113.0/24` addresses, so `provision-gns3-lab.py` closes any other open `Mango-VPN-*` project before it provisions. Generated files in `deploy/gns3/.local/`. QEMU base images and the seed ISO in `~/GNS3/images/QEMU/`. |

## 2. Design

- **Lean on purpose.** The lab has no monitoring stack, no vault, no git server, and no vendor firewall simulators such as FortiGate or Cisco images. Each node exists to prove one part of the MANGO VPN flow.
- **Real components where it matters.** The WireGuard gateway runs real WireGuard (`wg`), real nftables, and the real `vpn-daemon` image. The desktops install the real Windows agent (`mango-agent-setup-<version>.exe`), which runs the `MangoVpnAgent` service and brings up a real tunnel with `wireguard.exe`. Routers are MikroTik CHR running RouterOS 7, configured from checked-in `.rsc` files, and they do real NAT and forwarding.
- **Three Windows clients, one per role.** `admin-win11` (ADMIN), `staff-win10` (STAFF), and `customer-win11` (CUSTOMER / customer). Windows 11 desktops use the `tiny11-lite` image. The Windows 10 desktop uses the Windows 10 Edu/Pro image. Each client sits behind an ISP router.
- **Trust follows the peer, not the cable.** `admin-win11` and `customer-win11` share the ISP-A switch (`isp-a-sw`) and the NAT address `203.0.113.21`, and the lab still lets only the ADMIN peer reach the admin zone. The gateway decides by WireGuard peer key and nftables role, so two clients on the same network path get different access. `admin-win11` is a remote ADMIN-role desktop, distinct from the admin zone target `target-admin` (`10.99.0.10`) and from the portal control plane.
- **Pseudo-ISP outside the lab.** The host itself provides the public segment (`203.0.113.0/24`), so clients reach the lab over NAT the way they would reach a real cloud.

## 3. Topology and address plan

### ISP, client, and cloud nodes

| Node | Kind | Address | Role |
|---|---|---|---|
| `host-isp` | GNS3 Cloud | bridged to `virbr-gns3` | Connects the project to the host's pseudo-ISP bridge (`203.0.113.1`). |
| `internet-sw` | Ethernet switch | none | Public segment that `host-isp`, `isp-a-router`, `isp-b-router`, and the cloud node share. |
| `oob-nat` | NAT | none | Out-of-band management for the cloud VM, through `virbr0`. |
| `isp-a-router` | MikroTik CHR (`mikrotik/isp-a.rsc`) | WAN `203.0.113.21` (`ether1`), LAN `192.168.10.1/24` (`ether2`) | ISP-A home or office. RouterOS DHCP server (`192.168.10.50-150`, 12h), masquerade NAT, forward filter, and static DNS overrides for the lab names. |
| `isp-a-sw` | Ethernet switch | none | ISP-A LAN segment for `admin-win11` and `customer-win11`. |
| `isp-b-router` | MikroTik CHR (`mikrotik/isp-b.rsc`) | WAN `203.0.113.22` (`ether1`), LAN `192.168.20.1/24` (`ether2`) | ISP-B remote or cafe. RouterOS DHCP server (`192.168.20.50-150`, 12h), masquerade NAT, forward filter, and static DNS overrides for the lab names. |
| `isp-b-sw` | Ethernet switch | none | ISP-B LAN segment for `staff-win10`. |
| `admin-win11` | Windows 11 (`tiny11-lite`) | DHCP on `192.168.10.0/24` (ISP-A) | ADMIN role, remote external endpoint. |
| `customer-win11` | Windows 11 (`tiny11-lite`) | DHCP on `192.168.10.0/24` (ISP-A) | CUSTOMER role, remote external endpoint on the same switch and NAT as `admin-win11`. |
| `staff-win10` | Windows 10 Edu/Pro | DHCP on `192.168.20.0/24` (ISP-B) | STAFF role. |
| `cloud-ec2-server` (QEMU) | QEMU template `Mango Cloud EC2 Server` | public `203.0.113.10` (`eth0`), `172.28.0.2/24` (`eth1`), DHCP via `oob-nat` (`eth2`) | Runs the Docker Compose stack `docker-compose.gns3.yml` on the `172.29.0.0/24` network. Containers: `mango-gns3-postgres`, `mango-gns3-vpn-gateway` (`172.29.0.10`), `mango-gns3-api`, `mango-gns3-portal`, and `mango-gns3-caddy`. |
| `vpc-router` | MikroTik CHR (`mikrotik/vpc.rsc`) | `172.28.0.1/24` (`ether1`), `10.99.0.1/24` (`ether2`), `10.20.0.1/16` (`ether3`), `10.30.0.1/24` (`ether4`) | Routes the three private zones. Returns `10.13.13.0/24` (VPN clients) through `172.28.0.2`. |
| `target-admin` | Docker guest | `10.99.0.10/24` | Admin zone web target (`ZONE=admin`). |
| `target-staff` | Docker guest | `10.20.0.10/16` | Staff zone web target (`ZONE=staff`). |
| `target-customer` | Docker guest | `10.30.0.10/24` | Customer zone web target (`ZONE=customer`). |

### Static names

Both ISP routers resolve these names for the client desktops:

| Name | Address |
|---|---|
| `vpn.mango.lab` | `203.0.113.10` |
| `admin.internal.mango.lab` | `10.99.0.10` |
| `staff.internal.mango.lab` | `10.20.0.10` |
| `customer.internal.mango.lab` | `10.30.0.10` |

### Zone web apps

Each zone target is an Nginx container (`mango-gns3-target`, built from `deploy/gns3/images/target/`). On start, `setup-target-node.sh` copies that zone's page from `test-targets/sites/<zone>/index.html` and serves it, with `/health.json`, on ports 80 and 443. The pages are visual internal apps, and you verify them in Microsoft Edge over HTTP.

The gateway's nftables rules allow an allowed role to reach a target on **both** ports 80 and 443, and every target listens on both. The browser checks use **HTTP port 80** because the lab CA signs only `vpn.mango.lab`; the `*.internal.mango.lab` names have no trusted certificate, so an HTTPS visit would warn. The HTTPS listener is kept so the RBAC matrix reflects the firewall policy for both ports.

| Zone (`ZONE`) | Page title | Internal URL | Address | Page accent | Badge | Allowed roles |
|---|---|---|---|---|---|---|
| `admin` | Admin Infrastructure Console | `http://admin.internal.mango.lab/` | `10.99.0.10` | Rose (`#fb7185`) | `ADMIN ONLY` | ADMIN |
| `staff` | Staff Internal Workspace | `http://staff.internal.mango.lab/` | `10.20.0.10` | Amber (`#f59e0b`) with sky (`#38bdf8`) highlights | `ADMIN + STAFF` | ADMIN, STAFF |
| `customer` | Customer Shared Portal | `http://customer.internal.mango.lab/` | `10.30.0.10` | Emerald (`#34d399`) with teal (`#2dd4bf`) highlights | `ALL VPN ROLES` | ADMIN, STAFF, CUSTOMER |

Every page has a static **Connected via Mango VPN** banner in the hero (text "WireGuard tunnel is active", no IP), a cross-zone switcher in the top bar (Admin, Staff, Customer), and a **Live VPN diagnostics** card. The card's **Tunnel IP** value is the client VPN IP the target sees. Nginx writes it into the HTML, and the script refreshes it from `/health.json` (`clientVpnIp`) on load and on **Refresh Status**. The same JSON also reports `zone`, `title`, `targetIp`, `port`, `scheme`, and `timestamp`.

A denied zone behaves differently by entry point:
- **Typed in the address bar:** nftables drops the packets, and the browser shows `ERR_CONNECTION_TIMED_OUT`.
- **Clicked in the switcher:** the switcher's probe of the target's `/health.json` (2.2 s timeout) fails, so the page shows the **403 — Not Authorized** overlay. It states that the zone is restricted to **ADMIN only** (Admin) or **ADMIN and STAFF only** (Staff), and that Mango VPN's zero-trust WireGuard firewall blocked access.

## 4. GNS3 template specifications and auto-discovery

| Template | Used by | Discovery rule | Override flag | Key settings |
|---|---|---|---|---|
| MikroTik CHR | `isp-a-router`, `isp-b-router`, `vpc-router` | Name contains `mikrotik` or `chr` | `--mikrotik-template` | RAM 256 MB, 1 vCPU, telnet console, 4 `virtio-net-pci` adapters, linked clone. |
| Windows 11 (`tiny11-lite`) | `admin-win11`, `customer-win11` | Name or `hda_disk_image` contains `tiny11` | `--win11-template` | RAM 4096 MB, 4 vCPUs (min 2), VNC console, 2 adapters, q35 with Hyper-V enlightenments. |
| Windows 10 Edu/Pro | `staff-win10` | Name contains `win10` or `windows 10` | `--win10-template` | RAM 4096 MB, 2 vCPUs, VNC console, 2 adapters, q35 with VirtIO. |
| `Mango Cloud EC2 Server` | `cloud-ec2-server` | QEMU template built on `mango-ubuntu-24.04-25g.qcow2` | none | Ubuntu 24.04 seed VM, resized to 25G, booting with `cloud-ec2-seed.iso`. |
| Docker guests | `target-*` | `:local` image built by `build-images.sh` | none | The one image `mango-gns3-target:local`, listed in section 7. |

The GNS3 built-in templates `Cloud`, `Ethernet switch`, and `NAT` are also required. The Windows and MikroTik templates are imported once in the GNS3 GUI. See [the tutorial's Part 0](../tutorial/02-track-b-gns3-mock-cloud.md#part-0-shared-linux-host--first-time-gns3-setup) for the exact settings.

## 5. Provisioning, sync, and helper CLI reference

### Build and host scripts

| Script | Purpose | Typical call |
|---|---|---|
| `build-images.sh` | Calls `build-lab-assets.sh` first, then builds the one `:local` image (`mango-gns3-target`). | `./deploy/gns3/build-images.sh` |
| `build-lab-assets.sh` | Creates the lab CA (if missing), the `vpn.mango.lab` server certificate, and the `lab-setup/` bundle. Pass `--force-ca` only to rotate the CA. Rebuild images after a rotation. | `./deploy/gns3/build-lab-assets.sh` |
| `build-control-seed.sh` | Builds the cloud seed ISO, the 25G lab disk, and the SSH key. | `./deploy/gns3/build-control-seed.sh` |
| `host-pseudo-isp.sh` | Brings the host-side `203.0.113.0/24` pseudo-ISP up, down, or reports its status. It needs root. | `sudo ./deploy/gns3/host-pseudo-isp.sh up\|down\|status` |
| `provision-gns3-lab.py` | Creates templates, the project, nodes, and links. Configures the CHR routers and writes the lab secrets. | See the flags table below. |
| `sync-lab.sh` | Copies env files, certificates, and `lab-setup/` to `cloud-ec2-server`, then builds and starts the stack. | `./deploy/gns3/sync-lab.sh [ssh-host]` |
| `vpc-internet.sh` | Toggles or inspects outbound internet for the VPC subnets. | `./deploy/gns3/vpc-internet.sh <on\|off\|status> [ssh-host]` |

### `provision-gns3-lab.py` flags

| Flag | Effect |
|---|---|
| `--recreate` | Deletes and rebuilds the project with that name. |
| `--start-core` | Starts the cloud and router nodes. |
| `--start-clients` | Starts the three Windows desktops. |
| `--win11-template`, `--win10-template` | Override the Windows 11 and Windows 10 template names. |
| `--mikrotik-template` | Override the MikroTik CHR template name. |
| `--admin-password` | Set the seeded portal ADMIN password, at least 12 characters. The `SEED_ADMIN_PASSWORD` env var works too. It persists in `deploy/gns3/.local/lab-secrets.json` across runs. |
| `--mikrotik-password` | Set the MikroTik CHR `admin` console password. The `MIKROTIK_ADMIN_PASSWORD` env var works too. It persists in `deploy/gns3/.local/lab-secrets.json` across runs. |
| `--configure-routers` | Re-applies the `.rsc` configs to an existing project without rebuilding it. |
| `--dry-run` | Prints the plan without changing GNS3. It reports `Dry run OK for Mango-VPN-TrackB:` with the node and link counts. |

The provisioner also needs the GNS3 controller credentials, which come from `GNS3_URL`, `GNS3_USERNAME`, and `GNS3_PASSWORD`, or from `~/.config/GNS3/3.1/gns3_gui.conf`.

The provisioner prints the seed admin username. The password is in `deploy/gns3/.local/lab-secrets.json` as `seed_admin_password`. The MikroTik console password is `mikrotik_admin_password` in the same file.

**MikroTik CHR configuration.** On creation or `--recreate`, the script configures each CHR router over its GNS3 telnet console:

1. It boots the router and handles first-boot setup: the license prompt and the initial password, which is set to `mikrotik_admin_password`.
2. It logs in as `admin+ct` (no colors, dumb terminal) and pushes the role's `.rsc` file line by line.
3. It verifies the system identity and interface addresses.
4. It disables the unused IP services `telnet`, `ftp`, `www`, `api`, and `api-ssl`. The serial console, `ssh`, `winbox`, and ICMP stay enabled.

If you pass neither `--start-core` nor `--start-clients`, the script stops the configured CHR routers and closes the project, so the saved configs are ready for a later GUI start. Use `--configure-routers` to re-apply the `.rsc` configs to an existing lab, for example after you edit a file in `deploy/gns3/mikrotik/`.

### `sync-lab.sh`

`sync-lab.sh` copies its files over SSH with the lab key to `cloud-ec2-server`. It defaults to host `203.0.113.10` and accepts an optional `[ssh-host]` first argument to override that default. It:

- Copies `lab.env` to the repository `.env` on the server.
- Syncs the certificates and `lab-setup/`.
- Runs `docker compose -f deploy/gns3/docker-compose.gns3.yml --env-file .env up -d --build` (the control-plane containers build from source here).
- Waits for `mango-gns3-api` to report healthy, then runs `seed.js` and `seed-test-targets.js` inside the API container. The seed also registers the lab installer as an agent release (`SEED_AGENT_PLATFORM=windows-x64`, `SEED_AGENT_REQUIRED=false`, and a download URL of `https://vpn.mango.lab/downloads/<filename>`).

## 6. Routing, egress, split-tunnel DNS, and lateral isolation

- **Internet access.** Internet access is on by default for the desktops and the VPC subnets. `vpc-internet.sh` toggles it by running `mango-vpc-internet.sh` on `cloud-ec2-server` over SSH with the lab key.
- **Split-tunnel DNS.** The lab sets `WG_DNS=""`, so the agent does not push a DNS server into the tunnel. Desktops keep their own resolver. Only the private zones are routed through WireGuard.
- **Blocked traffic is silent.** The gateway's `inet mango_vpn` forward chain has the policy `drop`, and every peer gets an explicit per-peer `drop` after its role rules (`Sobree/vpn-daemon/main.go`). A denied connection therefore times out (`ERR_CONNECTION_TIMED_OUT` in Edge) and never gets a refusal page from the gateway. The **403 — Not Authorized** overlay in the zone pages is client-side only. It appears when the switcher's probe fails, and it does not replace the nftables drop.
- **Lateral block.** On `cloud-ec2-server`, a forward rule drops traffic that arrives on `eth1` (`172.28.0.0/24`, the private-zone side) and is destined for `203.0.113.0/24` or `172.29.0.0/24`. The rule is source-scoped to `eth1`, so it isolates the zone targets from the public segment and from the control-plane network while leaving the WireGuard tunnel path untouched. Tunnel traffic reaches the gateway container at `172.29.0.10` over the WireGuard interface, not from `eth1`, so role-based access to the zones still works.

## 7. Repository files and generated artifacts

### Tracked files

| Path | Purpose |
|---|---|
| `docker-compose.gns3.yml` | Compose stack on `cloud-ec2-server`. |
| `Caddyfile.gns3` | Caddy config: TLS on `vpn.mango.lab`, `/api/*` and `/health` to the API, everything else to the portal, and `/downloads` and `/lab-setup` from the lab bundle. |
| `setup-target-node.sh` | Configures a zone target (`ZONE=admin`, `staff`, or `customer`) with its page and `/health.json`. |
| `mikrotik/*.rsc` | RouterOS 7 configs for the CHR routers: `isp-a.rsc`, `isp-b.rsc`, and `vpc.rsc`. `provision-gns3-lab.py` pushes them over the telnet console. |
| `images/target/` | Zone target image. |
| `host-pseudo-isp.sh`, `build-*.sh`, `sync-lab.sh`, `vpc-internet.sh`, `provision-gns3-lab.py` | Host and provisioning scripts listed in section 5. |

The one `:local` image built by `build-images.sh` is `mango-gns3-target`. The control-plane images (`mango-gns3-postgres`, `mango-gns3-vpn-gateway`, `mango-gns3-api`, `mango-gns3-portal`, and `mango-gns3-caddy`) are built on `cloud-ec2-server` when `sync-lab.sh` runs `docker compose up --build`.

### Generated artifacts in `deploy/gns3/.local/` (not committed)

| File | Created by | Contents |
|---|---|---|
| `lab-ca.crt`, `lab-ca.key` | `build-lab-assets.sh` | The lab root CA. The key is sensitive. |
| `lab-server.crt`, `lab-server.key` | `build-lab-assets.sh` | The `vpn.mango.lab` server certificate (SAN `vpn.mango.lab` and `203.0.113.10`). |
| `lab-setup/` | `build-lab-assets.sh` | The agent installer, `SHA256SUMS.txt`, `lab-ca.crt`, `setup-windows.ps1`, and `index.html`. |
| `lab_ed25519`, `lab_ed25519.pub` | `build-control-seed.sh` | The SSH key for `cloud-ec2-server`. |
| `lab-secrets.json` | `provision-gns3-lab.py` | Seed admin password, MikroTik admin password, and other generated secrets. |
| `agent-release.env` | `build-lab-assets.sh` | Release metadata for the installer. |
| `lab.env` | `provision-gns3-lab.py` | The Compose `.env`. Sets `WG_SERVER_ENDPOINT=203.0.113.10:51820` and `WG_DNS=""`. |

Delete `deploy/gns3/.local/` when you no longer need the lab. It holds private keys and passwords.

## Verification

For the step-by-step checks, see the tutorial: [Part 1](../tutorial/02-track-b-gns3-mock-cloud.md#part-1-the-lab-mango-vpn-trackb). The lab checks, in order:

1. The pseudo-ISP answers on `203.0.113.10`, `.21`, and `.22` (`sudo ./deploy/gns3/host-pseudo-isp.sh status`).
2. Zone targets are unreachable before a tunnel exists.
3. Each desktop has a WireGuard peer with a recent handshake (`wg show` on the gateway), and the UDP traffic arrives from the ISP addresses.
4. The RBAC matrix matches the seeded policies, and `nft list table inet mango_vpn` on the gateway shows the same rules. Check it visually first: open the three `*.internal.mango.lab` URLs in Microsoft Edge (see [Zone web apps](#zone-web-apps)). Allowed zones render. Denied zones time out when typed in the address bar, and show the 403 overlay when clicked in the switcher. `/health.json` through PowerShell is the optional automated check.
