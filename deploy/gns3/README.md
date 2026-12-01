# MANGO VPN Track B GNS3 labs

This directory builds a local GNS3 lab that imitates a small corporate network, an ISP, and an AWS cloud. It is a proof of concept. Its job is to show the full remote-access path end to end with a real WireGuard tunnel and real nftables role policies, on one Linux host.

Two labs share one pseudo-ISP and one set of client desktops:

| Lab | Flag | What it models |
|---|---|---|
| Lab 1 (`Mango-VPN-TrackB1-SingleEC2`) | `--lab b1` | One EC2-style Linux server (`cloud-ec2-server`) that runs the whole control plane in Docker Compose (Postgres, gateway, API, portal, Caddy). |
| Lab 2 (`Mango-VPN-TrackB2-AWS-VPC`) | `--lab b2` | The managed AWS shape from [`deploy/aws-managed`](../aws-managed/README.md): a VPC, an ALB, a WireGuard gateway EC2 instance, ECS-style API and portal nodes, and an RDS-style Postgres node. |

## Design

- **Lean on purpose.** The lab has no monitoring stack, no vault, no git server, and no vendor firewall simulators such as FortiGate or Cisco images. Each node exists to prove one part of the MANGO VPN flow.
- **Real components where it matters.** The WireGuard gateway runs real WireGuard (`wg`), real nftables, and the real `vpn-daemon` image. The Windows agent builds and runs a real tunnel. Routers are MikroTik CHR running RouterOS 7, configured from checked-in `.rsc` files, and they do real NAT and forwarding.
- **Six multi-OS clients.** Track B has six plain desktops: two ADMIN, two STAFF, and two CLIENT. Each role has one Windows desktop and one Linux desktop, split across both ISPs. Windows desktops use Tiny 11 (`tiny11-lite`) or Windows 10 images. Linux desktops use Debian 13.7, Lubuntu 26.04, or Linux Mint 22.3 images. Each client sits behind an ISP router.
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
| `admin-win11` | Windows 11 (`tiny11-lite`) | DHCP on `192.168.10.0/24` (ISP-A) | ADMIN role, Windows. |
| `staff-lubuntu` | Lubuntu 26.04 Desktop | DHCP on `192.168.10.0/24` (ISP-A) | STAFF role, Linux. |
| `client-win11` | Windows 11 (`tiny11-lite`) | DHCP on `192.168.10.0/24` (ISP-A) | CLIENT role, Windows. |
| `admin-debian` | Debian 13.7 Desktop | DHCP on `192.168.20.0/24` (ISP-B) | ADMIN role, Linux. |
| `staff-win10` | Windows 10 Edu/Pro | DHCP on `192.168.20.0/24` (ISP-B) | STAFF role, Windows. |
| `client-mint` | Linux Mint 22.3 Cinnamon | DHCP on `192.168.20.0/24` (ISP-B) | CLIENT role, Linux. |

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
| `aws-igw` (MikroTik CHR, `mikrotik/aws-igw.rsc`) | `203.0.113.2`, with VIPs `203.0.113.10` (ALB) and `203.0.113.20` (WireGuard EIP) on `ether1`. `ether2` is `10.50.1.1/24` (public subnet), `ether3` is `10.50.10.1/24` (private subnet), and `ether4` is `172.28.0.2/24` (link to `vpc-router`). | Stands in for the Internet gateway of the VPC. Runs dst-nat and src-nat for the ALB and WireGuard VIPs, plus a forward filter. |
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
- Six QEMU desktop templates in GNS3: Windows 11 (`tiny11-lite`), Windows 10 (`Windows 10 Edu/Pro`), Debian 13.7 Desktop, Lubuntu 26.04 Desktop, and Linux Mint 22.3 Cinnamon. The provisioner finds each one by name. It matches `tiny11` for Windows 11, `win10` or `windows 10` for Windows 10, `debian` plus `desktop` for Debian, `lubuntu` for Lubuntu, and `mint` for Linux Mint. If auto-discovery fails or picks the wrong template, pass the matching override flag.
- The host bridge `virbr-gns3`, created by GNS3's Cloud node for the pseudo-ISP.
- Root access to run `host-pseudo-isp.sh`.

## Build sequence

Run these from the repository root. Each step assumes the previous one succeeded.

1. **Build the container images.** `build-images.sh` builds eight `:local` images: `mango-gns3-gateway`, `mango-gns3-api`, `mango-gns3-portal`, `mango-gns3-target`, `mango-gns3-alb-caddy`, `mango-gns3-ecs-api`, `mango-gns3-ecs-portal`, and `mango-gns3-rds-postgres`. The routers do not use a container image. They run MikroTik CHR. If the lab certificate or agent bundle is missing, it runs `build-lab-assets.sh` first.

   ```bash
   ./deploy/gns3/build-images.sh
   ```

2. **Build the lab assets.** `build-lab-assets.sh` writes these into `deploy/gns3/.local/`:
   - A lab root CA and a `vpn.mango.lab` server certificate (SAN `vpn.mango.lab` and IP `203.0.113.10`).
   - `lab-setup/`: the Windows and Linux agent binaries, the CA, and the bootstrap scripts `setup-windows.ps1` and `setup-linux.sh`. The portal's `/lab-setup/` path serves them.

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
   | `--start-clients` | Starts all six desktops. |
   | `--win11-template`, `--win10-template` | Override the Windows 11 and Windows 10 template names. |
   | `--debian-template`, `--lubuntu-template`, `--mint-template` | Override the Debian, Lubuntu, and Linux Mint template names. |
   | `--mikrotik-template` | Override the MikroTik CHR template name. |
   | `--admin-password` | Set the seeded portal ADMIN password, at least 12 characters. The `SEED_ADMIN_PASSWORD` env var works too. It persists in `deploy/gns3/.local/lab-secrets.json` across runs. |
   | `--mikrotik-password` | Set the MikroTik CHR `admin` console password. The `MIKROTIK_ADMIN_PASSWORD` env var works too. It persists in `deploy/gns3/.local/lab-secrets.json` across runs. |
   | `--configure-routers` | Re-applies the `.rsc` configs to an existing project without rebuilding it. |
   | `--dry-run` | Prints the plan without changing GNS3. |

   A fresh build prints `Provisioned Mango-VPN-TrackB1-SingleEC2: 18 nodes, 17 links` for `--lab b1`, and `Provisioned Mango-VPN-TrackB2-AWS-VPC: 25 nodes, 24 links` for `--lab b2`.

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

   For Lab 1 the script copies `b1.env` to the repository `.env` on the server, syncs the certificates and `lab-setup/`, runs `docker compose -f deploy/gns3/docker-compose.gns3.yml up -d --build`, waits for `mango-b1-api` to report healthy, and then runs `seed.js` and `seed-test-targets.js` inside the API container.

   For Lab 2 the script installs `/opt/mango-gateway/.env` with mode 600, loads the `mango-gns3-gateway:local` image, and runs `/opt/mango-gateway/docker-compose.yml`. It waits for `http://10.50.1.20:50051/health` to respond.

   The `ecs-api` node in Lab 2 seeds itself on boot (`SEED_ON_BOOT=true`), so `sync-lab.sh b2` does not run a seed step.

7. **Start the lab nodes.** Use the GNS3 GUI, or run `provision-gns3-lab.py` with `--start-core` and `--start-clients` as in step 5.

## Lab 1 `b1` vs Lab 2 `b2`

Only one lab project runs at a time, because both use the same ISP nodes and the same host bridge. To switch:

1. Stop the running project in the GNS3 GUI.
2. Provision the other lab, for example `python3 deploy/gns3/provision-gns3-lab.py --lab b2 --recreate --start-core --start-clients`.
3. Run `./deploy/gns3/sync-lab.sh b2`.

## Bootstrap the client desktops

Each of the six desktops installs the lab CA and the agent with one command.

> **MikroTik CHR Free license limit.** The default unlicensed CHR Free tier limits each interface to 1 Mbps. That is enough for PoC RBAC and WireGuard verification. Downloading the client bootstrap agent binaries (about 10 MB) takes roughly one minute over 1 Mbps.

**Windows desktops** (`admin-win11`, `staff-win10`, `client-win11`). Open **PowerShell as Administrator** inside the desktop and run:

```powershell
irm http://vpn.mango.lab/lab-setup/setup-windows.ps1 | iex
```

The script installs the lab CA, downloads `mango-agent.exe`, and runs it. It prints `AGENT_PAIRING_TOKEN`. Keep that token: the portal's Connect flow and the agent use it, and a wrong or stale token returns `401`.

**Linux desktops** (`admin-debian`, `staff-lubuntu`, `client-mint`). Open a terminal and run:

```bash
curl -fsSL http://vpn.mango.lab/lab-setup/setup-linux.sh | bash
```

`setup-linux.sh` does the following:

1. Installs the missing packages on apt-based distributions: `wireguard-tools` (`wg`, `wg-quick`), `openresolv` (`resolvconf`), `libnss3-tools` (`certutil`), and `openssl`. It uses `sudo`.
2. Installs `lab-ca.crt` into the system CA store (`/usr/local/share/ca-certificates/mango-lab-ca.crt`) and runs `update-ca-certificates`.
3. Adds the lab CA to the NSS trust store used by Chromium (`~/.pki/nssdb`) and by each Firefox profile it finds, so the browser trusts `https://vpn.mango.lab`.
4. Downloads the agent to `/usr/local/bin/mango-agent`.
5. Prints `AGENT_PAIRING_TOKEN` and starts the agent with `sudo --preserve-env=...`, so `wg-quick` runs as root.

The agent runs in the foreground. Keep the terminal open while you test.

If the browser cannot reach `http://vpn.mango.lab/lab-setup/`, check the DNS override on the client's ISP router and that the lab server's Caddy container is running.

## Verification

Run these checks in order. Each one proves a layer before the next layer depends on it.

### 1. Check the pseudo-ISP and the lab server

From the host:

```bash
sudo ./deploy/gns3/host-pseudo-isp.sh status
```

`ping 203.0.113.10`, `203.0.113.21`, and `203.0.113.22` should each report `ok`. Then open `https://vpn.mango.lab` from a client. The browser needs the lab CA, which the bootstrap installs.

### 2. Confirm pre-tunnel isolation

Before you connect any agent, the zone targets must be unreachable from the clients. From `client-win11`, open PowerShell and run:

```powershell
Test-NetConnection 10.99.0.10 -Port 80
Test-NetConnection 10.20.0.10 -Port 80
Test-NetConnection 10.30.0.10 -Port 80
```

All three should report `TcpTestSucceeded : False`. The private zones are reachable only through the VPN. On the Linux desktops (`admin-debian`, `staff-lubuntu`, `client-mint`), run the same check with bash:

```bash
for ip in 10.99.0.10 10.20.0.10 10.30.0.10; do timeout 3 bash -c "</dev/tcp/$ip/80" && echo "$ip reachable" || echo "$ip unreachable"; done
```

Every line should report `unreachable`.

### 3. Connect from all six desktops

Test each role on both operating systems. Each role has one Windows desktop and one Linux desktop, on different ISPs. Use either of these methods:

- **Two accounts per role.** Create a second account for each role in the admin console. Sign in to the Windows desktop with one account and to the Linux desktop with the other.
- **One account per role.** Sign in to both desktops of a role with the same account.

Connect each desktop through its agent and check that the tunnel comes up. The agent identifies as `windows-x64` on Windows and brings the tunnel up with `wireguard.exe`. It identifies as `linux-x64` on Linux and brings the tunnel up with `wg-quick`. Run these on the VM that hosts the gateway container (`cloud-ec2-server` in Lab 1, `ec2-wg-gateway` in Lab 2), to confirm the handshake:

```bash
docker exec mango-b1-vpn-gateway wg show            # Lab 1
sudo docker exec mango-b2-vpn-gateway wg show        # Lab 2 gateway
```

Each agent generates its own key pair, so you should see one peer per connected desktop. Each peer shows a recent handshake.

Confirm the gateway's UDP listener from the host, while a client is connecting:

```bash
sudo tcpdump -ni virbr-gns3 udp port 51820
```

In `wg show`, a peer behind ISP-A shows an `endpoint` of `203.0.113.21:<port>`, and a peer behind ISP-B shows `203.0.113.22:<port>`. This shows that Windows and Linux clients from both ISP sides reach the same gateway.

### 4. Check RBAC through the tunnel

With the role policies seeded by `seed-test-targets.ts`, the expected results are:

| Desktop (role, OS) | `10.99.0.10` (admin zone) | `10.20.0.10` (staff zone) | `10.30.0.10` (client zone) |
|---|---|---|---|
| `admin-win11` (ADMIN, Windows) | Allowed | Allowed | Allowed |
| `admin-debian` (ADMIN, Linux) | Allowed | Allowed | Allowed |
| `staff-win10` (STAFF, Windows) | Denied | Allowed on HTTP and HTTPS | Allowed on HTTP and HTTPS |
| `staff-lubuntu` (STAFF, Linux) | Denied | Allowed on HTTP and HTTPS | Allowed on HTTP and HTTPS |
| `client-win11` (CLIENT, Windows) | Denied | Denied | Allowed on HTTP and HTTPS |
| `client-mint` (CLIENT, Linux) | Denied | Denied | Allowed on HTTP and HTTPS |

The policy follows the role, not the operating system. The Windows and Linux desktops of one role must give the same results.

Open the zone targets in a browser from each desktop, for example `http://10.99.0.10/`, `http://10.20.0.10/`, and `http://10.30.0.10/`. Each page shows its zone title. The target's health endpoint is `http://<target>/health.json`.

On the gateway, the nftables rules show the same policy:

```bash
sudo docker exec mango-b2-vpn-gateway nft list table inet mango_vpn   # Lab 2
docker exec mango-b1-vpn-gateway nft list table inet mango_vpn     # Lab 1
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
| `build-images.sh` | Builds the eight `:local` images. |
| `build-lab-assets.sh` | Creates the lab CA, server certificate, `lab-setup/` bundle, and bootstrap scripts. |
| `build-control-seed.sh` | Builds the cloud VM seed ISOs, the lab disk, and the SSH key. |
| `provision-gns3-lab.py` | Creates the GNS3 templates, project, nodes, and links, and writes the lab secrets. |
| `host-pseudo-isp.sh` | Brings the host-side `203.0.113.0/24` pseudo-ISP up, down, or reports its status. |
| `sync-lab.sh` | Copies env files, certificates, and `lab-setup/` to the cloud VMs, then starts them. |
| `docker-compose.gns3.yml` | Lab 1 compose stack on `cloud-ec2-server`. |
| `Caddyfile.gns3` | Lab 1 Caddy config: TLS on `vpn.mango.lab`, `/api/*` and `/health` to the API, everything else to the portal. |
| `setup-target-node.sh` | Configures a zone target (`ZONE=admin`, `staff`, or `client`) with its page and `/health.json`. |
| `mikrotik/*.rsc` | RouterOS 7 configs for the CHR routers: `isp-a.rsc`, `isp-b.rsc`, `vpc-b1.rsc`, `vpc-b2.rsc`, and `aws-igw.rsc`. `provision-gns3-lab.py` pushes them over the telnet console. |
| `images/alb-caddy/`, `images/ecs-api/`, `images/ecs-portal/`, `images/rds-postgres/` | Lab 2 node images. |
| `images/target/` | Zone target image. |
</content>
