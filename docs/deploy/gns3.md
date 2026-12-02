# MANGO VPN Track B GNS3 labs

This directory builds a local GNS3 lab that imitates a small corporate network, an ISP, and an AWS cloud. It is a proof of concept. Its job is to show the full remote-access path end to end with a real WireGuard tunnel and real nftables role policies, on one Linux host.

Two labs share one pseudo-ISP and one set of Windows client desktops:

| Lab | Flag | What it models |
|---|---|---|
| Lab 1 (`Mango-VPN-TrackB1-SingleEC2`) | `--lab b1` | One EC2-style Linux server (`cloud-ec2-server`) that runs the whole control plane in Docker Compose (Postgres, gateway, API, portal, Caddy). |
| Lab 2 (`Mango-VPN-TrackB2-AWS-VPC`) | `--lab b2` | The managed AWS shape from [`deploy/aws-managed`](../aws-managed/README.md): a VPC, an ALB, a WireGuard gateway EC2 instance, ECS-style API and portal nodes, and an RDS-style Postgres node. |

## Design

- **Lean on purpose.** The lab has no monitoring stack, no vault, no git server, and no vendor firewall simulators such as FortiGate or Cisco images. Each node exists to prove one part of the MANGO VPN flow.
- **Real components where it matters.** The WireGuard gateway runs real WireGuard (`wg`), real nftables, and the real `vpn-daemon` image. The desktops install the real Windows agent (`mango-agent-setup-<version>.exe`), which runs the `MangoVpnAgent` service and brings up a real tunnel with `wireguard.exe`. Routers are MikroTik CHR running RouterOS 7, configured from checked-in `.rsc` files, and they do real NAT and forwarding.
- **Three Windows clients, one per role.** `admin-win11` (ADMIN), `staff-win10` (STAFF), and `client-win11` (CLIENT). Windows 11 desktops use the `tiny11-lite` image. The Windows 10 desktop uses the Windows 10 Edu/Pro image. Each client sits behind an ISP router.
- **Pseudo-ISP outside the lab.** The host itself provides the public Internet segment (`203.0.113.0/24`), so clients reach the lab over NAT the way they would reach a real cloud.

## Topology and address plan

### Shared pieces (both labs)

| Node | Kind | Address | Role |
|---|---|---|---|
| `host-isp` | GNS3 Cloud | bridged to `virbr-gns3` | Connects the lab to the host's pseudo-ISP bridge. |
| `internet-sw` | Ethernet switch | none | Public segment that `host-isp`, `isp-a-router`, `isp-b-router`, and the cloud nodes share. |
| `oob-nat` | NAT | none | Out-of-band management for the cloud VMs. |
| `isp-a-router` | MikroTik CHR (`mikrotik/isp-a.rsc`) | WAN `203.0.113.21` (`ether1`), LAN `192.168.10.1/24` (`ether2`) | ISP-A home or office. RouterOS DHCP server (`192.168.10.50-150`, 12h), masquerade NAT, forward filter, and static DNS overrides for the lab names. |
| `isp-b-router` | MikroTik CHR (`mikrotik/isp-b.rsc`) | WAN `203.0.113.22` (`ether1`), LAN `192.168.20.1/24` (`ether2`) | ISP-B remote or cafe. RouterOS DHCP server (`192.168.20.50-150`, 12h), masquerade NAT, forward filter, and static DNS overrides for the lab names. |
| `admin-win11` | Windows 11 (`tiny11-lite`) | DHCP on `192.168.10.0/24` (ISP-A) | ADMIN role. |
| `client-win11` | Windows 11 (`tiny11-lite`) | DHCP on `192.168.10.0/24` (ISP-A) | CLIENT role. |
| `staff-win10` | Windows 10 Edu/Pro | DHCP on `192.168.20.0/24` (ISP-B) | STAFF role. |

The ISP routers resolve these names for the client desktops:

| Name | Address |
|---|---|
| `vpn.mango.lab` | `203.0.113.10` (Lab 1 server, or Lab 2 ALB VIP) |
| `admin.internal.mango.lab` | `10.99.0.10` |
| `staff.internal.mango.lab` | `10.20.0.10` |
| `client.internal.mango.lab` | `10.30.0.10` |

### Lab 1 (`--lab b1`)

| Node | Address | Role |
|---|---|---|
| `cloud-ec2-server` (QEMU) | public `203.0.113.10`, private `172.28.0.2` | Runs the Docker Compose stack `docker-compose.gns3.yml`: containers `mango-b1-postgres`, `mango-b1-vpn-gateway`, `mango-b1-api`, `mango-b1-portal`, and `mango-b1-caddy`. |
| `vpc-router` (MikroTik CHR, `mikrotik/vpc-b1.rsc`) | `172.28.0.1`, `10.99.0.1/24`, `10.20.0.1/16`, `10.30.0.1/24` | Routes the three private zones. Returns `10.13.13.0/24` (VPN clients) through `172.28.0.2`. |
| `target-admin` | `10.99.0.10/24` | Admin zone web target (`ZONE=admin`). |
| `target-staff` | `10.20.0.10/16` | Staff zone web target (`ZONE=staff`). |
| `target-client` | `10.30.0.10/24` | Client zone web target (`ZONE=client`). |

### Lab 2 (`--lab b2`)

| Node | Address | Role |
|---|---|---|
| `aws-igw` (MikroTik CHR, `mikrotik/aws-igw.rsc`) | `203.0.113.2`, with VIPs `203.0.113.10` (ALB) and `203.0.113.20` (WireGuard EIP) on `ether1`. `ether2` is `10.50.1.1/24` (public subnet), `ether3` is `10.50.10.1/24` (private subnet), and `ether4` is `172.28.0.2/24` (link to `vpc-router`). | Stands in for the Internet gateway of the VPC. Runs dst-nat and src-nat for the ALB and WireGuard VIPs, plus a forward filter. It also holds the `vpc-internet-egress` rule that `vpc-internet.sh` toggles. |
| `aws-alb` (Caddy) | `10.50.1.10` in public subnet `10.50.1.0/24` | ALB stand-in. Terminates TLS for `vpn.mango.lab`, sends `/api/*` and `/health` to `10.50.10.11:4000`, and everything else to `10.50.10.12:3000`. |
| `ec2-wg-gateway` (QEMU) | `10.50.1.20` | WireGuard gateway, running container `mango-b2-vpn-gateway`. |
| `ecs-api` | `10.50.10.11` in private subnet `10.50.10.0/24` | API node. `SEED_ON_BOOT=true`. |
| `ecs-portal` | `10.50.10.12` | Portal node. |
| `rds-postgres` | `10.50.10.13` | Postgres node. |
| `vpc-router` (MikroTik CHR, `mikrotik/vpc-b2.rsc`) | `172.28.0.1`, `10.99.0.1/24`, `10.20.0.1/16`, `10.30.0.1/24` | Routes the three private zones. Returns `10.13.13.0/24` (VPN clients) and `10.50.0.0/16` (VPC) through `172.28.0.2`. |
| `target-admin`, `target-staff`, `target-client` | Same as Lab 1 | Same zone targets. |

Lab 2 uses the same ISP routers, clients, and zone targets as Lab 1. Only the cloud side changes.

## Prerequisites

- A Linux host with GNS3 Server and GUI, Docker, QEMU/KVM, `xorriso`, `qemu-img`, `ssh-keygen`, `openssl`, and `rsync`.
- A GNS3 built-in set of templates: `Cloud`, `Ethernet switch`, and `NAT`.
- A MikroTik CHR QEMU template in GNS3 (`mikrotik-chr-*.qcow2`, with 4 `virtio-net-pci` adapters). The provisioner finds it by name, matching `mikrotik` or `chr`. If auto-discovery fails or picks the wrong template, pass `--mikrotik-template`. All routers (`isp-a-router`, `isp-b-router`, `vpc-router`, and Lab 2's `aws-igw`) use this template.
- A Ubuntu 24.04 cloud image at `~/GNS3/images/QEMU/ubuntu-24.04-cloudimg-amd64.qcow2`. `build-control-seed.sh` builds the lab disk from it.
- Two Windows QEMU templates in GNS3: Windows 11 (`tiny11-lite`) and Windows 10 (`Windows 10 Edu/Pro`). The provisioner matches `tiny11` for Windows 11 and `win10` or `windows 10` for Windows 10. If auto-discovery fails or picks the wrong template, pass `--win11-template` or `--win10-template`.
- The host bridge `virbr-gns3`, created by GNS3's Cloud node for the pseudo-ISP.
- Root access to run `host-pseudo-isp.sh`.

## Build sequence

Run these from the repository root. Each step assumes the previous one succeeded.

1. **Build the container images.** `build-images.sh` builds the `:local` images: `mango-gns3-gateway`, `mango-gns3-api`, `mango-gns3-portal`, `mango-gns3-target`, `mango-gns3-alb-caddy`, `mango-gns3-ecs-api`, `mango-gns3-ecs-portal`, and `mango-gns3-rds-postgres`. The routers do not use a container image. They run MikroTik CHR. It refreshes the lab assets through `build-lab-assets.sh` and keeps the existing lab CA certificates.

   ```bash
   ./deploy/gns3/build-images.sh
   ```

2. **Build the lab assets.** `build-lab-assets.sh` writes these into `deploy/gns3/.local/`:
   - A lab root CA and a `vpn.mango.lab` server certificate (SAN `vpn.mango.lab` and IP `203.0.113.10`). The CA is created only if it is missing. Pass `--force-ca` to replace it, which means every desktop must trust the new CA again.
   - `lab-setup/`: the Windows agent installer `mango-agent-setup-<version>.exe`, `SHA256SUMS.txt`, the CA (`lab-ca.crt`), the bootstrap script `setup-windows.ps1`, `agent-release.env`, and a small `index.html`. The GNS3 Caddy serves this folder at `/lab-setup/`, and the installer is also served at `/downloads/`.

   ```bash
   ./deploy/gns3/build-lab-assets.sh
   ```

3. **Build the cloud VM seeds.** `build-control-seed.sh` builds the seed ISOs `cloud-ec2-b1-seed.iso` (Lab 1), `ec2-wg-gateway-b2-seed.iso` (Lab 2), and the disk `mango-ubuntu-24.04-25g.qcow2`. It also writes the SSH key `deploy/gns3/.local/lab_ed25519`.

   ```bash
   ./deploy/gns3/build-control-seed.sh
   ```

4. **Bring up the pseudo-ISP on the host.** The GNS3 Cloud node `host-isp` attaches to this bridge. Run it before you start the lab:

   ```bash
   sudo ./deploy/gns3/host-pseudo-isp.sh up
   sudo ./deploy/gns3/host-pseudo-isp.sh status
   ```

   `up` sets `203.0.113.1/24` on `virbr-gns3`, creates the TAP `mango-inet0`, enables IPv4 forwarding, and installs the `mango_pseudo_isp` nftables table to NAT the lab out through the host's default interface. `status` also pings `203.0.113.10`, `.21`, and `.22`. Those addresses only answer once the lab is running.

5. **Provision the GNS3 project.** `provision-gns3-lab.py` talks to the GNS3 API. It creates the Docker and QEMU templates, places and links every node, and writes lab secrets and env files into `deploy/gns3/.local/`.

   ```bash
   python3 deploy/gns3/provision-gns3-lab.py --lab b1 --recreate --start-core --start-clients
   ```

   Useful flags:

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
   | `--dry-run` | Prints the plan without changing GNS3. |

   The provisioner prints the seed admin username. The password is in `deploy/gns3/.local/lab-secrets.json`. It also prints the MikroTik console username (`admin`). That password is stored in the same file as `mikrotik_admin_password`.

   **MikroTik CHR configuration.** On creation or `--recreate`, the script configures the CHR routers over each node's GNS3 telnet console. For each router it:

   1. Boots the router and handles first-boot setup: the license prompt and the initial password, which is set to `mikrotik_admin_password`.
   2. Logs in as `admin+ct` (no colors, dumb terminal) and pushes the role's `.rsc` file line by line.
   3. Verifies the system identity and interface addresses.
   4. Disables the unused IP services `telnet`, `ftp`, `www`, `api`, and `api-ssl`. The serial console, `ssh`, `winbox`, and ICMP stay enabled.

   If you pass neither `--start-core` nor `--start-clients`, the script stops the configured CHR routers and closes the project. The saved configs are then ready for a later start in the GUI. Use `--configure-routers` to re-apply the `.rsc` configs to an existing lab, for example after editing a file in `deploy/gns3/mikrotik/`.

6. **Push the configuration to the cloud VMs.** `sync-lab.sh` discovers the cloud VM address on `virbr0` (or accepts an address), then copies its files over SSH with the lab key.

   ```bash
   ./deploy/gns3/sync-lab.sh b1          # copies b1.env, certs, and lab-setup, then runs compose
   ./deploy/gns3/sync-lab.sh b2          # installs b2-gateway.env and loads the gateway image
   ```

   For Lab 1 the script copies `b1.env` to the repository `.env` on the server, syncs the certificates and `lab-setup/`, runs `docker compose -f deploy/gns3/docker-compose.gns3.yml up -d --build`, waits for `mango-b1-api` to report healthy, and then runs `seed.js` and `seed-test-targets.js` inside the API container. The seed also registers the lab installer as an agent release (`SEED_AGENT_PLATFORM=windows-x64`, `SEED_AGENT_REQUIRED=false`, and a download URL of `https://vpn.mango.lab/downloads/<filename>`).

   For Lab 2 the script installs `/opt/mango-gateway/.env` with mode 600, loads the `mango-gns3-gateway:local` image, and runs `/opt/mango-gateway/docker-compose.yml`. It waits for `http://10.50.1.20:50051/health` to respond.

   The `ecs-api` node in Lab 2 seeds itself on boot (`SEED_ON_BOOT=true`), so `sync-lab.sh b2` does not run a seed step.

7. **Start the lab nodes.** Use the GNS3 GUI, or run `provision-gns3-lab.py` with `--start-core` and `--start-clients` as in step 5.

## Lab 1 `b1` vs Lab 2 `b2`

Only one lab project runs at a time, because both use the same ISP nodes and the same host bridge. To switch:

1. Stop the running project in the GNS3 GUI.
2. Provision the other lab, for example `python3 deploy/gns3/provision-gns3-lab.py --lab b2 --recreate --start-core --start-clients`.
3. Run `./deploy/gns3/sync-lab.sh b2`.

## Install the agent on the client desktops

The desktops follow the same path as a real user. Each one needs the lab CA and the Windows agent.

> **MikroTik CHR Free license limit.** The default unlicensed CHR Free tier limits each interface to 1 Mbps. That is enough for PoC RBAC and WireGuard verification. Downloading the agent installer (about 10 MB) takes roughly one minute over 1 Mbps.

On each desktop (`admin-win11`, `staff-win10`, `client-win11`), open **PowerShell as Administrator** and run:

```powershell
irm http://vpn.mango.lab/lab-setup/setup-windows.ps1 -OutFile setup-windows.ps1
.\setup-windows.ps1
```

`setup-windows.ps1` installs `lab-ca.crt` into the **LocalMachine\Root** store. With `-InstallAgent` it also downloads the installer from `https://vpn.mango.lab/downloads/` and runs it silently with `/S`. The silent install skips the API URL page, so the wizard is the recommended path. Then run the installer from `https://vpn.mango.lab/downloads/mango-agent-setup-<version>.exe`, and on the **API URL** page enter `https://vpn.mango.lab`.

After install, the tray icon starts and the `MangoVpnAgent` service runs. Sign in to the portal, click **Pair Agent (One Click)**, approve the request on the agent's pairing page, and click **Connect VPN**. The [chapter 00 tray reference](../../docs/tutorial/00-overview-and-setup.md#15-the-windows-agent-and-tray) lists each tray item.

If the browser cannot reach `https://vpn.mango.lab`, check the DNS override on the client's ISP router and that the lab server's Caddy container is running.

## Outbound internet and DNS

- **Internet access.** Internet access is on by default for the desktops and the VPC subnets. `vpc-internet.sh` toggles it:

  ```bash
  ./deploy/gns3/vpc-internet.sh <b1|b2> <on|off|status>
  ```

  - Lab 1 (`b1`): the script runs `mango-vpc-internet.sh` on `cloud-ec2-server` over SSH with the lab key.
  - Lab 2 (`b2`): the script toggles the MikroTik filter `vpc-internet-egress` on `aws-igw`.
- **Split-tunnel DNS.** The lab sets `WG_DNS=""`, so the agent does not push a DNS server into the tunnel. Desktops keep their own resolver. Only the private zones are routed through WireGuard.
- **Lateral block.** `aws-igw` drops traffic from the VPC to the private targets `10.50.0.0/16`. On `cloud-ec2-server`, forwarding to `203.0.113.0/24` and `172.29.0.0/24` is dropped.

## Verification

Run these checks in order. Each one proves a layer before the next layer depends on it.

### 1. Check the pseudo-ISP and the lab server

From the host:

```bash
sudo ./deploy/gns3/host-pseudo-isp.sh status
```

`ping 203.0.113.10`, `203.0.113.21`, and `203.0.113.22` should each report `ok`. Then open `https://vpn.mango.lab` from a desktop. The browser needs the lab CA, which `setup-windows.ps1` installs.

### 2. Confirm pre-tunnel isolation

Before you connect any agent, the zone targets must be unreachable from the desktops. From `client-win11`, open PowerShell and run:

```powershell
Test-NetConnection 10.99.0.10 -Port 80
Test-NetConnection 10.20.0.10 -Port 80
Test-NetConnection 10.30.0.10 -Port 80
```

All three should report `TcpTestSucceeded : False`. The private zones are reachable only through the VPN.

### 3. Connect from the three desktops

Sign in to the portal from each desktop and connect it through its agent. Use one account per role. The agent identifies as `windows-x64` and brings the tunnel up with `wireguard.exe`. Run these on the VM that hosts the gateway container (`cloud-ec2-server` in Lab 1, `ec2-wg-gateway` in Lab 2), to confirm the handshake:

```bash
docker exec mango-b1-vpn-gateway wg show            # Lab 1
sudo docker exec mango-b2-vpn-gateway wg show        # Lab 2 gateway
```

Each agent generates its own key pair, so you should see one peer per connected desktop. Each peer shows a recent handshake.

Confirm the gateway's UDP listener from the host, while a client is connecting:

```bash
sudo tcpdump -ni virbr-gns3 udp port 51820
```

In `wg show`, a peer behind ISP-A shows an `endpoint` of `203.0.113.21:<port>`, and a peer behind ISP-B shows `203.0.113.22:<port>`.

### 4. Check RBAC through the tunnel

With the role policies seeded by `seed-test-targets.ts`, the expected results are:

| Desktop (role) | `10.99.0.10` (admin zone) | `10.20.0.10` (staff zone) | `10.30.0.10` (client zone) |
|---|---|---|---|
| `admin-win11` (ADMIN) | Allowed | Allowed | Allowed |
| `staff-win10` (STAFF) | Denied | Allowed on HTTP and HTTPS | Allowed on HTTP and HTTPS |
| `client-win11` (CLIENT) | Denied | Denied | Allowed on HTTP and HTTPS |

Open the zone targets in a browser from each desktop, for example `http://10.99.0.10/`, `http://10.20.0.10/`, and `http://10.30.0.10/`. Each page shows its zone title. The target's health endpoint is `http://<target>/health.json`.

On the gateway, the nftables rules show the same policy:

```bash
sudo docker exec mango-b2-vpn-gateway nft list table inet mango_vpn   # Lab 2
docker exec mango-b1-vpn-gateway nft list table inet mango_vpn       # Lab 1
```

### 5. Check the lab state from the host

```bash
sudo ./deploy/gns3/host-pseudo-isp.sh status
```

Run it again while the lab is up. All three pings should now succeed.

## Teardown

1. Stop the GNS3 project, or use `--recreate` the next time you provision.
2. Remove the pseudo-ISP from the host:

   ```bash
   sudo ./deploy/gns3/host-pseudo-isp.sh down
   ```

   `down` removes the `mango_pseudo_isp` table, removes `203.0.113.1/24` from `virbr-gns3`, and deletes the TAP `mango-inet0`.

Generated secrets and certificates remain in `deploy/gns3/.local/`. Delete that directory when you no longer need the lab, because it holds the lab CA key, the seed admin password, the MikroTik admin password (`mikrotik_admin_password`), and the WireGuard keys.

## Scripts and files

| Path | Purpose |
|---|---|
| `build-images.sh` | Builds the eight `:local` images and refreshes the lab assets. |
| `build-lab-assets.sh` | Creates the lab CA (if missing), server certificate, and `lab-setup/` bundle with the Windows installer and `setup-windows.ps1`. |
| `build-control-seed.sh` | Builds the cloud VM seed ISOs, the lab disk, and the SSH key. |
| `provision-gns3-lab.py` | Creates the GNS3 templates, project, nodes, and links, and writes the lab secrets. |
| `host-pseudo-isp.sh` | Brings the host-side `203.0.113.0/24` pseudo-ISP up, down, or reports its status. |
| `sync-lab.sh` | Copies env files, certificates, and `lab-setup/` to the cloud VMs, then starts them. |
| `vpc-internet.sh` | Toggles outbound internet for the VPC subnets (`b1` or `b2`, `on`, `off`, or `status`). |
| `docker-compose.gns3.yml` | Lab 1 compose stack on `cloud-ec2-server`. |
| `Caddyfile.gns3` | Lab 1 Caddy config: TLS on `vpn.mango.lab`, `/api/*` and `/health` to the API, everything else to the portal, and `/downloads` and `/lab-setup` from the lab bundle. |
| `setup-target-node.sh` | Configures a zone target (`ZONE=admin`, `staff`, or `client`) with its page and `/health.json`. |
| `mikrotik/*.rsc` | RouterOS 7 configs for the CHR routers: `isp-a.rsc`, `isp-b.rsc`, `vpc-b1.rsc`, `vpc-b2.rsc`, and `aws-igw.rsc`. `provision-gns3-lab.py` pushes them over the telnet console. |
| `images/alb-caddy/`, `images/ecs-api/`, `images/ecs-portal/`, `images/rds-postgres/` | Lab 2 node images. |
| `images/target/` | Zone target image. |
