> 🌐 **Language / ภาษา**: **English** | [🇹🇭 ภาษาไทย](../../th/deploy/gns3.md)

# MANGO VPN Track B GNS3 Labs: Technical Reference

> Step-by-step instructions live in the tutorial: [Track B: GNS3 Mock Cloud Labs (B1 & B2)](../tutorial/02-track-b-gns3-mock-cloud.md). This page is the concise reference: the address plan, the templates, the provisioner and helper scripts, and the generated files. It does not repeat the Windows onboarding walkthrough.

This directory builds two local GNS3 lab projects that imitate a small corporate network, two ISPs, and an AWS-style cloud. Each lab is a proof of concept. Its job is to show the full remote-access path end to end with a real WireGuard tunnel and real nftables role policies, on one Linux host.

## 1. Two GNS3 projects and the shared-versus-separate boundary

Track B is **two separate GNS3 lab projects**, not one lab. Each project has its own routers, desktops, targets, and database. Only one project runs at a time.

| Lab | GNS3 project name | Flag | What it models |
|---|---|---|---|
| Part B1 | `Mango-VPN-TrackB1-SingleEC2` | `--lab b1` (alias `c1`) | 15 nodes, 14 links. One EC2-style Linux server (`cloud-ec2-server`) runs the whole control plane in Docker Compose: Postgres, gateway, API, portal, and Caddy. |
| Part B2 | `Mango-VPN-TrackB2-AWS-VPC` | `--lab b2` (alias `c2`) | 22 nodes, 21 links. The managed AWS shape from [`deploy/aws-managed`](aws-managed.md): a VPC, an ALB, a WireGuard gateway EC2 instance, ECS-style API and portal nodes, and an RDS-style Postgres node. |

| Scope | Items |
|---|---|
| **Separate inside each GNS3 project** | MikroTik CHR routers (`isp-a-router`, `isp-b-router`, `vpc-router`, plus `aws-igw` in B2). Ethernet switches (`internet-sw`, `isp-a-sw`, `isp-b-sw`, plus `pub-sw` and `priv-sw` in B2). Linked-clone Windows desktops (`admin-win11`, `client-win11`, `staff-win10`). Zone targets (`target-admin`, `target-staff`, `target-client`). The database (`mango-b1-postgres` in B1, `rds-postgres` in B2) and everything in it: users, TOTP enrollments, and policies. |
| **Shared on the Linux host** | The `virbr-gns3` bridge (`203.0.113.1/24`), the `mango-inet0` TAP, and the `mango_pseudo_isp` nftables NAT (`host-pseudo-isp.sh`). The `203.0.113.0/24` addresses, which both labs bind. Therefore only one lab project runs at a time. `provision-gns3-lab.py` closes any other open `Mango-VPN-*` project before it provisions. Generated files in `deploy/gns3/.local/`. QEMU base images and seed ISOs in `~/GNS3/images/QEMU/`. |

A Windows desktop that is onboarded in one project has no trust, agent, or account in the other. Repeat onboarding for each lab.

## 2. Design

- **Lean on purpose.** The labs have no monitoring stack, no vault, no git server, and no vendor firewall simulators such as FortiGate or Cisco images. Each node exists to prove one part of the MANGO VPN flow.
- **Real components where it matters.** The WireGuard gateway runs real WireGuard (`wg`), real nftables, and the real `vpn-daemon` image. The desktops install the real Windows agent (`mango-agent-setup-<version>.exe`), which runs the `MangoVpnAgent` service and brings up a real tunnel with `wireguard.exe`. Routers are MikroTik CHR running RouterOS 7, configured from checked-in `.rsc` files, and they do real NAT and forwarding.
- **Three Windows clients, one per role.** `admin-win11` (ADMIN), `staff-win10` (STAFF), and `client-win11` (CLIENT). Windows 11 desktops use the `tiny11-lite` image. The Windows 10 desktop uses the Windows 10 Edu/Pro image. Each client sits behind an ISP router.
- **Pseudo-ISP outside the lab.** The host itself provides the public segment (`203.0.113.0/24`), so clients reach the lab over NAT the way they would reach a real cloud.

## 3. Topology and address plan

### Per-project ISP and client nodes

Each project creates its own copies of these nodes, using the same IP plan.

| Node | Kind | Address | Role |
|---|---|---|---|
| `host-isp` | GNS3 Cloud | bridged to `virbr-gns3` | Connects the project to the host's pseudo-ISP bridge (`203.0.113.1`). |
| `internet-sw` | Ethernet switch | none | Public segment that `host-isp`, `isp-a-router`, `isp-b-router`, and the cloud nodes share. |
| `oob-nat` | NAT | none | Out-of-band management for the cloud VMs, through `virbr0`. |
| `isp-a-router` | MikroTik CHR (`mikrotik/isp-a.rsc`) | WAN `203.0.113.21` (`ether1`), LAN `192.168.10.1/24` (`ether2`) | ISP-A home or office. RouterOS DHCP server (`192.168.10.50-150`, 12h), masquerade NAT, forward filter, and static DNS overrides for the lab names. |
| `isp-a-sw` | Ethernet switch | none | ISP-A LAN segment for `admin-win11` and `client-win11`. |
| `isp-b-router` | MikroTik CHR (`mikrotik/isp-b.rsc`) | WAN `203.0.113.22` (`ether1`), LAN `192.168.20.1/24` (`ether2`) | ISP-B remote or cafe. RouterOS DHCP server (`192.168.20.50-150`, 12h), masquerade NAT, forward filter, and static DNS overrides for the lab names. |
| `isp-b-sw` | Ethernet switch | none | ISP-B LAN segment for `staff-win10`. |
| `admin-win11` | Windows 11 (`tiny11-lite`) | DHCP on `192.168.10.0/24` (ISP-A) | ADMIN role. |
| `client-win11` | Windows 11 (`tiny11-lite`) | DHCP on `192.168.10.0/24` (ISP-A) | CLIENT role. |
| `staff-win10` | Windows 10 Edu/Pro | DHCP on `192.168.20.0/24` (ISP-B) | STAFF role. |

### Static names

Both ISP routers resolve these names for the client desktops:

| Name | Address |
|---|---|
| `vpn.mango.lab` | `203.0.113.10` (Lab 1 server, or the Lab 2 ALB VIP) |
| `admin.internal.mango.lab` | `10.99.0.10` |
| `staff.internal.mango.lab` | `10.20.0.10` |
| `client.internal.mango.lab` | `10.30.0.10` |

### Zone web apps

Each zone target is an Nginx container (`mango-gns3-target`, built from `deploy/gns3/images/target/`). On start, `setup-target-node.sh` copies that zone's page from `test-targets/sites/<zone>/index.html` and serves it, with `/health.json`, on ports 80 and 443. The pages are visual internal apps, and you verify them in Microsoft Edge over HTTP.

| Zone (`ZONE`) | Page title | Internal URL | Address | Page accent | Badge | Allowed roles |
|---|---|---|---|---|---|---|
| `admin` | Admin Infrastructure Console | `http://admin.internal.mango.lab/` | `10.99.0.10` | Rose (`#fb7185`) | `ADMIN ONLY` | ADMIN |
| `staff` | Staff Internal Workspace | `http://staff.internal.mango.lab/` | `10.20.0.10` | Amber (`#f59e0b`) with sky (`#38bdf8`) highlights | `ADMIN + STAFF` | ADMIN, STAFF |
| `client` | Client Shared Portal | `http://client.internal.mango.lab/` | `10.30.0.10` | Emerald (`#34d399`) with teal (`#2dd4bf`) highlights | `ALL VPN ROLES` | ADMIN, STAFF, CLIENT |

Every page has a static **Connected via Mango VPN** banner in the hero (text "WireGuard tunnel is active", no IP), a cross-zone switcher in the top bar (Admin, Staff, Client), and a **Live VPN diagnostics** card. The card's **Tunnel IP** value is the client VPN IP the target sees. Nginx writes it into the HTML, and the script refreshes it from `/health.json` (`clientVpnIp`) on load and on **Refresh Status**. The same JSON also reports `zone`, `title`, `targetIp`, `port`, `scheme`, and `timestamp`.

A denied zone behaves differently by entry point:
- **Typed in the address bar:** nftables drops the packets, and the browser shows `ERR_CONNECTION_TIMED_OUT`.
- **Clicked in the switcher:** the switcher's probe of the target's `/health.json` (2.2 s timeout) fails, so the page shows the **403 — Not Authorized** overlay. It states that the zone is restricted to **ADMIN only** (Admin) or **ADMIN and STAFF only** (Staff), and that Mango VPN's zero-trust WireGuard firewall blocked access.

### Lab 1 (`--lab b1`, `Mango-VPN-TrackB1-SingleEC2`)

| Node | Address | Role |
|---|---|---|
| `cloud-ec2-server` (QEMU) | public `203.0.113.10` (`eth0`), `172.28.0.2/24` (`eth1`), DHCP via `oob-nat` (`eth2`) | Runs the Docker Compose stack `docker-compose.gns3.yml` on the `172.29.0.0/24` network. Containers: `mango-b1-postgres`, `mango-b1-vpn-gateway` (`172.29.0.10`), `mango-b1-api`, `mango-b1-portal`, and `mango-b1-caddy`. |
| `vpc-router` (MikroTik CHR, `mikrotik/vpc-b1.rsc`) | `172.28.0.1/24` (`ether1`), `10.99.0.1/24` (`ether2`), `10.20.0.1/16` (`ether3`), `10.30.0.1/24` (`ether4`) | Routes the three private zones. Returns `10.13.13.0/24` (VPN clients) through `172.28.0.2`. |
| `target-admin` | `10.99.0.10/24` | Admin zone web target (`ZONE=admin`). |
| `target-staff` | `10.20.0.10/16` | Staff zone web target (`ZONE=staff`). |
| `target-client` | `10.30.0.10/24` | Client zone web target (`ZONE=client`). |

### Lab 2 (`--lab b2`, `Mango-VPN-TrackB2-AWS-VPC`)

| Node | Address | Role |
|---|---|---|
| `aws-igw` (MikroTik CHR, `mikrotik/aws-igw.rsc`) | `203.0.113.2` on `ether1`, with VIPs `203.0.113.10` (ALB) and `203.0.113.20` (WireGuard EIP). `ether2` is `10.50.1.1/24` (public subnet), `ether3` is `10.50.10.1/24` (private subnet), and `ether4` is `172.28.0.2/24` (link to `vpc-router`). | Stands in for the VPC's Internet gateway. Runs dst-nat and src-nat for the ALB and WireGuard VIPs, plus a forward filter. It also holds the `vpc-internet-egress` rule that `vpc-internet.sh` toggles. |
| `pub-sw` | Ethernet switch, `10.50.1.0/24` | Public subnet for `aws-alb` and `ec2-wg-gateway`. |
| `aws-alb` (Caddy) | `10.50.1.10` | ALB stand-in. Terminates TLS for `vpn.mango.lab`, sends `/api/*` and `/health` to `10.50.10.11:4000`, and everything else to `10.50.10.12:3000`. |
| `ec2-wg-gateway` (QEMU) | `10.50.1.20` (`eth0`), management via `oob-nat` on `virbr0` (`eth1`) | WireGuard gateway, running container `mango-b2-vpn-gateway` (`172.29.0.10`). |
| `priv-sw` | Ethernet switch, `10.50.10.0/24` | Private subnet for the three nodes below. |
| `ecs-api` | `10.50.10.11` | API node. `SEED_ON_BOOT=true`. |
| `ecs-portal` | `10.50.10.12` | Portal node. |
| `rds-postgres` | `10.50.10.13` | Postgres node. |
| `vpc-router` (MikroTik CHR, `mikrotik/vpc-b2.rsc`) | `172.28.0.1/24` (`ether1`), `10.99.0.1/24` (`ether2`), `10.20.0.1/16` (`ether3`), `10.30.0.1/24` (`ether4`) | Routes the three private zones. Returns `10.13.13.0/24` (VPN clients) and `10.50.0.0/16` (VPC) through `172.28.0.2`. |
| `target-admin`, `target-staff`, `target-client` | Same as Lab 1 | Same zone targets, in their own project. |

Lab 2 uses the same IP plan for the ISP routers, desktops, and zone targets. Its cloud side is different, and its nodes are separate from Lab 1's.

## 4. GNS3 template specifications and auto-discovery

| Template | Used by | Discovery rule | Override flag | Key settings |
|---|---|---|---|---|
| MikroTik CHR | `isp-a-router`, `isp-b-router`, `vpc-router`, `aws-igw` | Name contains `mikrotik` or `chr` | `--mikrotik-template` | RAM 256 MB, 1 vCPU, telnet console, 4 `virtio-net-pci` adapters, linked clone. |
| Windows 11 (`tiny11-lite`) | `admin-win11`, `client-win11` | Name or `hda_disk_image` contains `tiny11` | `--win11-template` | RAM 4096 MB, 4 vCPUs (min 2), VNC console, 2 adapters, q35 with Hyper-V enlightenments. |
| Windows 10 Edu/Pro | `staff-win10` | Name contains `win10` or `windows 10` | `--win10-template` | RAM 4096 MB, 2 vCPUs, VNC console, 2 adapters, q35 with VirtIO. |
| Ubuntu 24.04 seed | `cloud-ec2-server`, `ec2-wg-gateway` | Built by `build-control-seed.sh` as `mango-ubuntu-24.04-25g.qcow2` | none | Resized to 25G. Boots with `cloud-ec2-b1-seed.iso` or `ec2-wg-gateway-b2-seed.iso`. |
| Docker guests | `ecs-api`, `ecs-portal`, `aws-alb`, `rds-postgres`, `target-*` | `:local` images built by `build-images.sh` | none | Eight images in total, listed in section 7. |

The GNS3 built-in templates `Cloud`, `Ethernet switch`, and `NAT` are also required. The Windows and MikroTik templates are imported once in the GNS3 GUI. See [the tutorial's Part B0](../tutorial/02-track-b-gns3-mock-cloud.md#part-b0-shared-linux-host--first-time-gns3-setup) for the exact settings.

## 5. Provisioning, sync, and helper CLI reference

### Build and host scripts

| Script | Purpose | Typical call |
|---|---|---|
| `build-images.sh` | Calls `build-lab-assets.sh` first, then builds the eight `:local` images. | `./deploy/gns3/build-images.sh` |
| `build-lab-assets.sh` | Creates the lab CA (if missing), the `vpn.mango.lab` server certificate, and the `lab-setup/` bundle. Pass `--force-ca` only to rotate the CA. Rebuild images after a rotation. | `./deploy/gns3/build-lab-assets.sh` |
| `build-control-seed.sh` | Builds the cloud seed ISOs, the 25G lab disk, and the SSH key. | `./deploy/gns3/build-control-seed.sh` |
| `host-pseudo-isp.sh` | Brings the host-side `203.0.113.0/24` pseudo-ISP up, down, or reports its status. It needs root. | `sudo ./deploy/gns3/host-pseudo-isp.sh up\|down\|status` |
| `provision-gns3-lab.py` | Creates templates, the project, nodes, and links. Configures the CHR routers and writes the lab secrets. | See the flags table below. |
| `sync-lab.sh` | Copies env files, certificates, and `lab-setup/` to a cloud VM, then starts it. | `./deploy/gns3/sync-lab.sh <b1\|b2> [ssh-host]` |
| `vpc-internet.sh` | Toggles or inspects outbound internet for the VPC subnets. | `./deploy/gns3/vpc-internet.sh <b1\|b2> <on\|off\|status>` |

### `provision-gns3-lab.py` flags

| Flag | Effect |
|---|---|
| `--lab b1` or `--lab b2` | Selects the lab. `c1` and `c2` are accepted as aliases for `b1` and `b2`. |
| `--recreate` | Deletes and rebuilds the project with that name. |
| `--start-core` | Starts the cloud and router nodes. |
| `--start-clients` | Starts the three Windows desktops. |
| `--win11-template`, `--win10-template` | Override the Windows 11 and Windows 10 template names. |
| `--mikrotik-template` | Override the MikroTik CHR template name. |
| `--admin-password` | Set the seeded portal ADMIN password, at least 12 characters. The `SEED_ADMIN_PASSWORD` env var works too. It persists in `deploy/gns3/.local/lab-secrets.json` across runs. |
| `--mikrotik-password` | Set the MikroTik CHR `admin` console password. The `MIKROTIK_ADMIN_PASSWORD` env var works too. It persists in `deploy/gns3/.local/lab-secrets.json` across runs. |
| `--configure-routers` | Re-applies the `.rsc` configs to an existing project without rebuilding it. |
| `--vpc-internet` | Toggles or inspects Lab 2 `aws-igw` egress (`on`, `off`, or `status`). |
| `--dry-run` | Prints the plan without changing GNS3. It reports `Dry run OK for <project> (lab=<b1\|b2>):` with the node and link counts. |

The provisioner also needs the GNS3 controller credentials, which come from `GNS3_URL`, `GNS3_USERNAME`, and `GNS3_PASSWORD`, or from `~/.config/GNS3/3.1/gns3_gui.conf`.

The provisioner prints the seed admin username. The password is in `deploy/gns3/.local/lab-secrets.json` as `seed_admin_password`. The MikroTik console password is `mikrotik_admin_password` in the same file.

**MikroTik CHR configuration.** On creation or `--recreate`, the script configures each CHR router over its GNS3 telnet console:

1. It boots the router and handles first-boot setup: the license prompt and the initial password, which is set to `mikrotik_admin_password`.
2. It logs in as `admin+ct` (no colors, dumb terminal) and pushes the role's `.rsc` file line by line.
3. It verifies the system identity and interface addresses.
4. It disables the unused IP services `telnet`, `ftp`, `www`, `api`, and `api-ssl`. The serial console, `ssh`, `winbox`, and ICMP stay enabled.

If you pass neither `--start-core` nor `--start-clients`, the script stops the configured CHR routers and closes the project, so the saved configs are ready for a later GUI start. Use `--configure-routers` to re-apply the `.rsc` configs to an existing lab, for example after you edit a file in `deploy/gns3/mikrotik/`.

### `sync-lab.sh`

`sync-lab.sh` takes `<b1|b2> [ssh-host]`. `b1` defaults to host `203.0.113.10`. `b2` auto-discovers the `ec2-wg-gateway` address on `virbr0`. Both accept an optional `[ssh-host]` second argument to override that default. It then copies its files over SSH with the lab key.

- **`b1`:** copies `b1.env` to the repository `.env` on the server, syncs the certificates and `lab-setup/`, and runs `docker compose -f deploy/gns3/docker-compose.gns3.yml up -d --build`. It waits for `mango-b1-api` to report healthy, then runs `seed.js` and `seed-test-targets.js` inside the API container. The seed also registers the lab installer as an agent release (`SEED_AGENT_PLATFORM=windows-x64`, `SEED_AGENT_REQUIRED=false`, and a download URL of `https://vpn.mango.lab/downloads/<filename>`).
- **`b2`:** installs `/opt/mango-gateway/.env` with mode `0600`, loads the `mango-gns3-gateway:local` image over SSH, and runs `/opt/mango-gateway/docker-compose.yml`. It waits for `http://10.50.1.20:50051/health` to respond. It runs no seed step, because `ecs-api` seeds `rds-postgres` on boot (`SEED_ON_BOOT=true`).

## 6. Routing, egress, split-tunnel DNS, and lateral isolation

- **Internet access.** Internet access is on by default for the desktops and the VPC subnets. `vpc-internet.sh` toggles it:
  - Lab 1 (`b1`): the script runs `mango-vpc-internet.sh` on `cloud-ec2-server` over SSH with the lab key.
  - Lab 2 (`b2`): the script toggles the MikroTik filter `vpc-internet-egress` on `aws-igw`.
- **Split-tunnel DNS.** The labs set `WG_DNS=""`, so the agent does not push a DNS server into the tunnel. Desktops keep their own resolver. Only the private zones are routed through WireGuard.
- **Blocked traffic is silent.** The gateway's `inet mango_vpn` forward chain has the policy `drop`, and every peer gets an explicit per-peer `drop` after its role rules (`Sobree/vpn-daemon/main.go`). A denied connection therefore times out (`ERR_CONNECTION_TIMED_OUT` in Edge) and never gets a refusal page from the gateway. The **403 — Not Authorized** overlay in the zone pages is client-side only. It appears when the switcher's probe fails, and it does not replace the nftables drop.
- **Lateral block.** `aws-igw` drops traffic from the private targets (`172.28.0.0/24`, `10.99.0.0/24`, `10.20.0.0/16`, `10.30.0.0/24`) to the VPC (`10.50.0.0/16`). On `cloud-ec2-server`, forwarding to `203.0.113.0/24` and `172.29.0.0/24` is dropped.

## 7. Repository files and generated artifacts

### Tracked files

| Path | Purpose |
|---|---|
| `docker-compose.gns3.yml` | Lab 1 Compose stack on `cloud-ec2-server`. |
| `Caddyfile.gns3` | Lab 1 Caddy config: TLS on `vpn.mango.lab`, `/api/*` and `/health` to the API, everything else to the portal, and `/downloads` and `/lab-setup` from the lab bundle. |
| `setup-target-node.sh` | Configures a zone target (`ZONE=admin`, `staff`, or `client`) with its page and `/health.json`. |
| `mikrotik/*.rsc` | RouterOS 7 configs for the CHR routers: `isp-a.rsc`, `isp-b.rsc`, `vpc-b1.rsc`, `vpc-b2.rsc`, and `aws-igw.rsc`. `provision-gns3-lab.py` pushes them over the telnet console. |
| `images/alb-caddy/`, `images/ecs-api/`, `images/ecs-portal/`, `images/rds-postgres/` | Lab 2 node images. |
| `images/target/` | Zone target image. |
| `host-pseudo-isp.sh`, `build-*.sh`, `sync-lab.sh`, `vpc-internet.sh`, `provision-gns3-lab.py` | Host and provisioning scripts listed in section 5. |

The eight `:local` images built by `build-images.sh` are `mango-gns3-gateway`, `mango-gns3-api`, `mango-gns3-portal`, `mango-gns3-target`, `mango-gns3-alb-caddy`, `mango-gns3-ecs-api`, `mango-gns3-ecs-portal`, and `mango-gns3-rds-postgres`.

### Generated artifacts in `deploy/gns3/.local/` (not committed)

| File | Created by | Contents |
|---|---|---|
| `lab-ca.crt`, `lab-ca.key` | `build-lab-assets.sh` | The lab root CA. The key is sensitive. |
| `lab-server.crt`, `lab-server.key` | `build-lab-assets.sh` | The `vpn.mango.lab` server certificate (SAN `vpn.mango.lab` and `203.0.113.10`). |
| `lab-setup/` | `build-lab-assets.sh` | The agent installer, `SHA256SUMS.txt`, `lab-ca.crt`, `setup-windows.ps1`, and `index.html`. |
| `lab_ed25519`, `lab_ed25519.pub` | `build-control-seed.sh` | The SSH key for the cloud VMs. |
| `lab-secrets.json` | `provision-gns3-lab.py` | Seed admin password, MikroTik admin password, and other generated secrets. |
| `agent-release.env` | `build-lab-assets.sh` | Release metadata for the installer. |
| `b1.env` | `provision-gns3-lab.py` | Lab 1 `.env`. Sets `WG_SERVER_ENDPOINT=203.0.113.10:51820` and `WG_DNS=""`. |
| `b2-gateway.env` | `provision-gns3-lab.py` | Lab 2 gateway environment: `DAEMON_LISTEN_ADDR=0.0.0.0:50051`, `DAEMON_SHARED_SECRET`, `WG_PRIVATE_KEY`, `WG_INTERFACE=wg0`, `WG_LISTEN_PORT=51820`, and `WG_GATEWAY_CIDR=10.13.13.1/24`. `WG_SERVER_ENDPOINT=203.0.113.20:51820` and `VPN_DAEMON_URL=http://10.50.1.20:50051` are set in the `ecs-api` GNS3 node environment instead. |

Delete `deploy/gns3/.local/` when you no longer need the labs. It holds private keys and passwords.

## Verification

For the step-by-step checks, see the tutorial: [Part B1](../tutorial/02-track-b-gns3-mock-cloud.md#part-b1-single-ec2-lab-mango-vpn-trackb1-singleec2) and [Part B2](../tutorial/02-track-b-gns3-mock-cloud.md#part-b2-aws-split-vpc-lab-mango-vpn-trackb2-aws-vpc). Both parts check, in order:

1. The pseudo-ISP answers on `203.0.113.10`, `.21`, and `.22` (`sudo ./deploy/gns3/host-pseudo-isp.sh status`).
2. Zone targets are unreachable before a tunnel exists.
3. Each desktop has a WireGuard peer with a recent handshake (`wg show` on the gateway), and the UDP traffic arrives from the ISP addresses.
4. The RBAC matrix matches the seeded policies, and `nft list table inet mango_vpn` on the gateway shows the same rules. Check it visually first: open the three `*.internal.mango.lab` URLs in Microsoft Edge (see [Zone web apps](#zone-web-apps)). Allowed zones render. Denied zones time out when typed in the address bar, and show the 403 overlay when clicked in the switcher. `/health.json` through PowerShell is the optional automated check.
