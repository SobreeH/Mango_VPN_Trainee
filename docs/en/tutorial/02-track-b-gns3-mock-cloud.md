> 🌐 **Language / ภาษา**: **English** | [🇹🇭 ภาษาไทย](../../th/tutorial/02-track-b-gns3-mock-cloud.md)

← Previous: [Track A: Local Dev](01-track-a-local-dev.md) | 📚 [Tutorial Index](README.md) | Next: [Track C: Cloud Deployment](03-track-c-cloud-deployment.md) →

# 🌩️ Track B: GNS3 Mock Cloud Labs (B1 & B2)

Track B runs the MANGO VPN remote-access path on two GNS3 lab projects. Each project imitates two ISPs, three Windows client desktops, and a cloud. Real components run where they matter: a real WireGuard tunnel, real nftables role policies, and the real Windows agent installed the way a user installs it. The labs are lean proofs of concept. They have no vendor firewall simulators and no monitoring stack. Each one has three desktops that cover every role: one ADMIN, one STAFF, and one CLIENT, all on Windows.

The two labs are separate projects:

- **Part B1 (`Mango-VPN-TrackB1-SingleEC2`, `--lab b1`):** a single EC2-style Linux VM runs the whole control plane in Docker Compose.
- **Part B2 (`Mango-VPN-TrackB2-AWS-VPC`, `--lab b2`):** the managed AWS shape, with a VPC, an ALB, a WireGuard gateway instance, ECS-style API and portal nodes, and an RDS-style Postgres node.

Each part has its own routers, Windows desktops, zone targets, and database. You can complete them in either order, but only one runs at a time.

The complete technical reference, including every address, script flag, and container name, is [GNS3 Deployment Reference](../deploy/gns3.md). This chapter explains what the labs prove and gives the order of operations.

## 1. What the labs prove

| Claim | How you check it |
|---|---|
| Before a tunnel exists, the private zones are unreachable from client desktops. | Step B1.4 (Lab 1) or B2.4 (Lab 2), pre-tunnel isolation. |
| A Windows client on either ISP can install the agent, pair it from the portal, and get a real WireGuard tunnel. | Step B1.6 (Lab 1) or B2.6 (Lab 2), connect from three desktops. |
| The gateway enforces role policies with nftables, so each role reaches only its zones. | Step B1.7 (Lab 1) or B2.7 (Lab 2), RBAC matrix. |
| The control plane works in two shapes: one Linux server (Lab 1) and an AWS-style VPC (Lab 2). | Run both parts. |

## 2. Overview: B1 vs B2 at a Glance

| Dimension | Part B1 (`--lab b1`) | Part B2 (`--lab b2`) |
|---|---|---|
| GNS3 project name | `Mango-VPN-TrackB1-SingleEC2` | `Mango-VPN-TrackB2-AWS-VPC` |
| Topology size | 15 nodes, 14 links | 22 nodes, 21 links |
| Cloud shape | `cloud-ec2-server`: a single Linux VM running Docker Compose | `aws-igw` + `aws-alb` + `ec2-wg-gateway` + `ecs-api` + `ecs-portal` + `rds-postgres` |
| Portal / API public address | `203.0.113.10:443` via `mango-b1-caddy` | `203.0.113.10:443` via `aws-igw` dst-nat to `aws-alb` (`10.50.1.10`) |
| WireGuard UDP endpoint | `203.0.113.10:51820` on `cloud-ec2-server` | `203.0.113.20:51820` (EIP) on `aws-igw`, dst-nat to `ec2-wg-gateway` (`10.50.1.20`) |
| Database | `mango-b1-postgres` container | `rds-postgres` Docker node (`10.50.10.13`) |
| Seeding | `sync-lab.sh b1` runs `seed.js` and `seed-test-targets.js` | `ecs-api` seeds itself on boot (`SEED_ON_BOOT=true`) |
| Gateway SSH target | `lab@203.0.113.10` | `lab@<ec2-wg-gateway virbr0 IP>` (discovered in step B2.2) |

> **Separate per GNS3 project vs. shared on the Linux host**
>
> **Separate inside each GNS3 project.** Each project has its own copies of these, and nothing carries over from one lab to the other:
> - MikroTik CHR routers (`isp-a-router`, `isp-b-router`, `vpc-router`, plus `aws-igw` in Lab 2).
> - Ethernet switches (`internet-sw`, `isp-a-sw`, `isp-b-sw`, plus `pub-sw` and `priv-sw` in Lab 2).
> - Linked-clone Windows desktops (`admin-win11`, `client-win11`, `staff-win10`). The lab CA trust, installed agents, and TOTP enrollments from Lab 1 do **not** exist in Lab 2. You onboard each lab's desktops separately.
> - Zone target containers (`target-admin`, `target-staff`, `target-client`).
> - Databases and users. `mango-b1-postgres` (Lab 1) and `rds-postgres` (Lab 2) are separate. Users such as `staff01` and `client01` exist only in the lab where you created them.
>
> **Shared on the Linux host.**
> - The `virbr-gns3` bridge (`203.0.113.1/24`), the `mango-inet0` TAP, and the `mango_pseudo_isp` nftables NAT (`deploy/gns3/host-pseudo-isp.sh`).
> - The `203.0.113.0/24` addresses. Both labs bind the same `203.0.113.x` addresses, so **only one lab project runs at a time**. `provision-gns3-lab.py` closes any other open `Mango-VPN-*` project before it provisions.
> - Generated files in `deploy/gns3/.local/`, such as the lab CA, the lab secrets, and the SSH key.
> - QEMU base images and seed ISOs in `~/GNS3/images/QEMU/`.

## 3. The three internal web apps you verify

Each zone target is an Nginx container that serves a styled internal web app and a `/health.json` endpoint. Verify the labs visually in **Microsoft Edge over HTTP**, using the internal DNS names. `/health.json` serves the optional CLI check and the page's live diagnostics.

| Zone | Page title | Internal URL | Address | Accent | Badge | Allowed roles |
|---|---|---|---|---|---|---|
| `admin` | Admin Infrastructure Console | `http://admin.internal.mango.lab/` | `10.99.0.10` | Rose (`#fb7185`) on a dark background | `ADMIN ONLY` | ADMIN only |
| `staff` | Staff Internal Workspace | `http://staff.internal.mango.lab/` | `10.20.0.10` | Amber (`#f59e0b`) with sky (`#38bdf8`) highlights | `ADMIN + STAFF` | ADMIN and STAFF |
| `client` | Client Shared Portal | `http://client.internal.mango.lab/` | `10.30.0.10` | Emerald (`#34d399`) with teal (`#2dd4bf`) highlights | `ALL VPN ROLES` | ADMIN, STAFF, and CLIENT |

The direct IP URLs, such as `http://10.99.0.10/`, are equivalent. Every page has these elements:

- **Connected via Mango VPN** banner in the hero, with the static text "WireGuard tunnel is active". The banner does not show an IP address.
- **Cross-zone switcher** in the top bar, with Admin, Staff, and Client buttons and each zone's IP. The current zone is highlighted.
- **Live VPN diagnostics** card with a **Tunnel IP** field. Nginx writes the client VPN IP that the target sees into the page, and the script refreshes it from `/health.json` (`clientVpnIp`) on load and when you click **Refresh Status**. For you, that value is your WireGuard tunnel address (`10.13.13.x`). The card also shows Scheme, Port, and Timestamp.

The browser shows three states:

| State | What Edge shows | Why |
|---|---|---|
| Before the VPN connects | Every zone URL times out (`ERR_CONNECTION_TIMED_OUT`). | The private zones are unreachable without the tunnel. |
| After the VPN connects, allowed zone | The styled app renders. **Live VPN diagnostics** shows `Client VPN IP: 10.13.13.x`. | The tunnel is up and nftables allows the role. |
| After the VPN connects, restricted zone, typed in the address bar | The page times out (`ERR_CONNECTION_TIMED_OUT`). | The gateway's nftables policy drops the packets silently (stealth drop), so there is no refusal page. |
| After the VPN connects, restricted zone, clicked in the cross-zone switcher | The styled **403 — Not Authorized** overlay. | The switcher probes the target's `/health.json` for up to 2.2 seconds. The probe is blocked, so the page shows the overlay instead of navigating. |

> **403 overlay.** The overlay is a dark modal with the label `MANGO VPN / ZERO-TRUST POLICY` and the heading **403 — Not Authorized**. It names the zone you clicked:
> - Clicking **Admin** says the zone is restricted to **ADMIN only**.
> - Clicking **Staff** says the zone is restricted to **ADMIN and STAFF only**.
>
> Both messages say "Access was blocked by Mango VPN's zero-trust WireGuard firewall." The buttons are **Return to <current zone>** and **Open URL directly anyway**. The second button opens the URL in the same tab, and that navigation times out as in the address-bar case. The overlay only explains the block in the browser. The enforcement is the nftables drop.

---

## Part B0: Shared Linux Host & First-Time GNS3 Setup

Do Part B0 once on the Linux host, before you run Part B1 or Part B2. Run every command from the repository root unless a step says otherwise.

### B0.1 Install the Linux host prerequisites

You need:

- GNS3 Server and GNS3 GUI (v3.1 or newer), with the controller running.
- Docker Engine, running, with your user in the `docker` group.
- QEMU/KVM (`/dev/kvm` and `qemu-system-x86_64`).
- `libvirt-daemon-system` and `libvirt-clients` (`virsh`).
- Go 1.26 or newer. `scripts/package-agent.sh` cross-compiles `mango-agent.exe` and `mango-agent-tray.exe`.
- `wireguard-tools` (`wg`), `xorriso`, `qemu-img`, `openssh-client` (`ssh-keygen`), `openssl`, `rsync`, `nftables`, `tcpdump`, `python3`, `jq`, and `curl`.
- Optional: NSIS (`makensis`). If it is missing, `package-agent.sh` uses the Docker image `debian:bookworm-slim` instead.

On Debian or Ubuntu, install the packages:

```bash
sudo apt update
sudo apt install -y qemu-system-x86 qemu-utils libvirt-daemon-system libvirt-clients \
  xorriso wireguard-tools openssh-client openssl rsync nftables tcpdump python3 jq curl
```

Install Docker Engine and Go from their official sources, because the Ubuntu archive versions may be older than the ones the labs need. Then verify the host:

```bash
docker info --format '{{.ServerVersion}}'
go version
ls -l /dev/kvm
which xorriso qemu-img wg ssh-keygen openssl rsync nft tcpdump jq curl
```

**What you should see:** Docker reports a server version, `go version` reports 1.26 or newer, `/dev/kvm` exists, and `which` prints a path for every tool.

In the GNS3 GUI, confirm the built-in templates `Cloud`, `Ethernet switch`, and `NAT` exist. Then confirm the controller credentials. The provisioner reads `GNS3_URL`, `GNS3_USERNAME`, and `GNS3_PASSWORD`. If those are not set, it reads `~/.config/GNS3/3.1/gns3_gui.conf`.

### B0.2 Create the persistent `virbr-gns3` host bridge

`host-pseudo-isp.sh up` needs the `virbr-gns3` Linux bridge to exist before it starts. Define an isolated libvirt network that owns that bridge:

```bash
cat > /tmp/gns3-lab.xml <<'EOF'
<network>
  <name>gns3-lab</name>
  <bridge name='virbr-gns3' stp='on' delay='0'/>
</network>
EOF
sudo virsh net-define /tmp/gns3-lab.xml
sudo virsh net-autostart gns3-lab
sudo virsh net-start gns3-lab
ip -br link show virbr-gns3
sudo virsh net-list --all
```

The network has no `<forward>` element, so it stays isolated. The host address `203.0.113.1/24` is added later by `host-pseudo-isp.sh`.

**What you should see:** `gns3-lab` is active and set to autostart, and `virbr-gns3` appears in `ip -br link`. Also confirm that the default libvirt network `default` is active, because it provides `virbr0`. The `oob-nat` management path for the cloud VMs uses `virbr0`.

### B0.3 Download the Ubuntu 24.04 cloud image

```bash
mkdir -p ~/GNS3/images/QEMU
curl -fsSL -o ~/GNS3/images/QEMU/ubuntu-24.04-cloudimg-amd64.qcow2 \
  https://cloud-images.ubuntu.com/noble/current/noble-server-cloudimg-amd64.img
qemu-img info ~/GNS3/images/QEMU/ubuntu-24.04-cloudimg-amd64.qcow2
```

**What you should see:** `qemu-img info` reports the file format as `qcow2`.

### B0.4 Download and import the MikroTik CHR template

1. Go to `https://mikrotik.com/download`, download the RouterOS 7 Cloud Hosted Router (CHR) raw disk image (`chr-7.x.img.zip`), and unzip it.
2. Convert it to qcow2 in the GNS3 images folder:

   ```bash
   qemu-img convert -f raw -O qcow2 chr-7.*.img ~/GNS3/images/QEMU/mikrotik-chr-7.x.qcow2
   ```

3. In the GNS3 GUI, open **Edit → Preferences → QEMU VMs → New** and set:
   - Name: `MikroTik CHR`. Auto-discovery matches `mikrotik` or `chr`. Pass `--mikrotik-template` if you use a different name.
   - Category: `Routers`. RAM: `256 MB`. vCPUs: `1`. Console: `telnet`.
   - Disk image: `mikrotik-chr-7.x.qcow2`, with linked clone enabled.
   - Network adapters: `4`, type `virtio-net-pci`.
   - Additional QEMU options: `-nographic -global virtio-net-pci.csum=off -global virtio-net-pci.gso=off -global virtio-net-pci.guest_csum=off`. `provision-gns3-lab.py` also sets these per node.

> **MikroTik CHR Free license:** the unlicensed tier limits each interface to 1 Mbps. That is enough for every PoC test. The agent installer (about 10 MB) takes roughly one minute to download at that speed.

### B0.5 Import the Windows 11 and Windows 10 templates

The provisioner finds the Windows templates by name:

- `admin-win11` and `client-win11` match a QEMU template whose name or disk image contains `tiny11`. Pass `--win11-template "<exact name>"` to use another Windows 11 template.
- `staff-win10` matches `win10` or `windows 10`. Pass `--win10-template "<exact name>"` to override it.

In the GNS3 GUI, open **Edit → Preferences → QEMU VMs → New** and create both templates with linked clones enabled:

- **Windows 11 template**
  - Name: `tiny11-lite (Windows 11)`. Category: `Guests`.
  - RAM: `4096 MB`. vCPUs: `4` (minimum 2). Console: `vnc`.
  - Disk: `golden-tiny11-lite.qcow2`, built as VirtIO or SATA.
  - Network adapters: `2`, type `virtio-net-pci`. Adapter 0 links to `isp-a-sw`.
  - Additional QEMU options: `-machine q35 -cpu host,hv_relaxed,hv_vapic,hv_spinlocks=0x1fff,hv_vpindex,hv_runtime,hv_synic,hv_stimer,hv_time -vga virtio`.
- **Windows 10 template**
  - Name: `Windows 10 Edu/Pro (Ready VM)`. Category: `Guests`.
  - RAM: `4096 MB`. vCPUs: `2`. Console: `vnc`.
  - Disk: `golden-win10-edu.qcow2`, built with q35, UEFI, and TPM, with VirtIO guest tools.
  - Network adapters: `2`, type `virtio-net-pci`. Adapter 0 links to `isp-b-sw`.
  - Additional QEMU options: `-machine q35 -vga virtio`.

<details>
<summary><strong>How to create a fresh golden Windows <code>.qcow2</code> from an ISO and <code>virtio-win.iso</code></strong></summary>

1. Create the blank disk:

   ```bash
   qemu-img create -f qcow2 ~/GNS3/images/QEMU/golden-tiny11-lite.qcow2 40G
   # or: qemu-img create -f qcow2 ~/GNS3/images/QEMU/golden-win10-edu.qcow2 40G
   ```

2. Download the Fedora VirtIO driver ISO into the same folder:

   ```bash
   curl -fL -o ~/GNS3/images/QEMU/virtio-win.iso \
     https://fedorapeople.org/groups/virt/virtio-win/direct-downloads/stable-virtio/virtio-win.iso
   ```

3. Attach the Windows ISO and `virtio-win.iso` as CD-ROM drives. Boot the VM and open its VNC console. If the Windows 10 template needs UEFI, use a temporary GNS3 QEMU VM with `OVMF_CODE_4M.fd`.
4. At the disk-selection step, load the `viostor` storage driver and the `NetKVM` network driver from `virtio-win.iso`. Finish setup, then install `virtio-win-guest-tools.exe`. Check that DHCP works and that Edge opens a page.
5. Shut Windows down cleanly with `shutdown /s /t 0`. Then detach both ISOs in the GNS3 template, so linked clones boot straight from the golden `.qcow2`.

If you use different template names, pass `--win11-template` or `--win10-template` when you provision.

</details>

### B0.6 Build the lab images, lab assets, and cloud-init seeds

Run from the repository root:

1. Build the images:

   ```bash
   ./deploy/gns3/build-images.sh
   ```

   This script calls `./deploy/gns3/build-lab-assets.sh` first. That step creates `deploy/gns3/.local/lab-ca.crt` and `lab-ca.key` if they are missing. It signs `lab-server.crt` for `DNS:vpn.mango.lab,IP:203.0.113.10`. It also builds `mango-agent-setup-<version>.exe`, `SHA256SUMS.txt`, `setup-windows.ps1`, and `agent-release.env`. Then it builds the eight `:local` Docker images: `mango-gns3-gateway`, `mango-gns3-api`, `mango-gns3-portal`, `mango-gns3-target`, `mango-gns3-alb-caddy`, `mango-gns3-ecs-api`, `mango-gns3-ecs-portal`, and `mango-gns3-rds-postgres`.

   Run `./deploy/gns3/build-lab-assets.sh` by itself only when you want to refresh the installer and setup bundle without rebuilding the Docker images. If you rotate the CA with `./deploy/gns3/build-lab-assets.sh --force-ca`, run `./deploy/gns3/build-images.sh` again afterward. That rebuild bakes the new server certificate and CA bundle into `mango-gns3-alb-caddy:local` for Lab 2. Every Windows desktop must also trust the new CA again.

2. Build the cloud seeds:

   ```bash
   ./deploy/gns3/build-control-seed.sh
   ```

   This builds `~/GNS3/images/QEMU/mango-ubuntu-24.04-25g.qcow2` (resized to 25G), `cloud-ec2-b1-seed.iso`, `ec2-wg-gateway-b2-seed.iso`, and the SSH key pair `deploy/gns3/.local/lab_ed25519` (with `.pub`).

**Checkpoint:** `docker images 'mango-gns3-*'` lists the eight `:local` images. `ls -lh ~/GNS3/images/QEMU/*seed.iso ~/GNS3/images/QEMU/mango-ubuntu-24.04-25g.qcow2 deploy/gns3/.local/lab_ed25519` succeeds.

### B0.7 Bring up the pseudo-ISP and run the dry-run preflight for both labs

```bash
sudo ./deploy/gns3/host-pseudo-isp.sh up
sudo ./deploy/gns3/host-pseudo-isp.sh status
```

`status` confirms `203.0.113.1/24` on `virbr-gns3`, the TAP `mango-inet0`, `ip_forward: 1`, and the `mango_pseudo_isp` nftables table. The pings to the lab addresses fail until a lab project runs, and that is expected.

Preflight both labs. A dry run changes nothing in GNS3:

```bash
python3 deploy/gns3/provision-gns3-lab.py --lab b1 --dry-run
python3 deploy/gns3/provision-gns3-lab.py --lab b2 --dry-run
```

**What you should see:**

- `Dry run OK for Mango-VPN-TrackB1-SingleEC2 (lab=b1):` followed by `Nodes (15)` and `Links (14)`.
- `Dry run OK for Mango-VPN-TrackB2-AWS-VPC (lab=b2):` followed by `Nodes (22)` and `Links (21)`.

---

## Part B1: Single-EC2 Lab (`Mango-VPN-TrackB1-SingleEC2`)

Part B1 runs the whole control plane on one Linux VM, `cloud-ec2-server`, which hosts Docker Compose. Complete Part B0 first. Only one lab runs at a time, so stop any running Part B2 project before you start this one.

```mermaid
flowchart LR
  hostisp["host-isp (virbr-gns3 203.0.113.1, TAP mango-inet0)"] --- inetsw["internet-sw (203.0.113.0/24)"]
  oob["oob-nat (NAT, management)"] --- cloud
  inetsw --- ispa["isp-a-router (ether1 203.0.113.21, ether2 192.168.10.1/24)"]
  inetsw --- ispb["isp-b-router (ether1 203.0.113.22, ether2 192.168.20.1/24)"]
  inetsw --- cloud["cloud-ec2-server (eth0 203.0.113.10, eth1 172.28.0.2/24, eth2 DHCP via oob-nat)"]
  ispa --- ispasw["isp-a-sw"]
  ispasw --- admin["admin-win11 (ADMIN, ISP-A)"]
  ispasw --- client["client-win11 (CLIENT, ISP-A)"]
  ispb --- ispbsw["isp-b-sw"]
  ispbsw --- staff["staff-win10 (STAFF, ISP-B)"]
  cloud -.- compose["Docker Compose on 172.29.0.0/24: mango-b1-caddy, mango-b1-portal, mango-b1-api, mango-b1-postgres, mango-b1-vpn-gateway (172.29.0.10)"]
  cloud --- vpc["vpc-router (ether1 172.28.0.1/24, ether2 10.99.0.1/24, ether3 10.20.0.1/16, ether4 10.30.0.1/24)"]
  vpc --- ta["target-admin (10.99.0.10)"]
  vpc --- ts["target-staff (10.20.0.10)"]
  vpc --- tc["target-client (10.30.0.10)"]
```

### B1.1 Provision and start the Lab 1 project

```bash
python3 deploy/gns3/provision-gns3-lab.py --lab b1 --recreate --start-core --start-clients
```

This command does the following:

- Creates `Mango-VPN-TrackB1-SingleEC2` with 15 nodes and 14 links. It closes any other open `Mango-VPN-*` project first. If you already have this project, `--recreate` deletes it and builds it again.
- Writes the generated secrets to `deploy/gns3/.local/lab-secrets.json` and writes `deploy/gns3/.local/b1.env` with `WG_SERVER_ENDPOINT=203.0.113.10:51820` and `WG_DNS=""`.
- Configures `isp-a-router`, `isp-b-router`, and `vpc-router` over their telnet consoles. The MikroTik `admin` password is `mikrotik_admin_password`.
- Starts the core nodes and the three Windows desktops.

Read the generated credentials with `jq`. The command prints them to your terminal, so do not paste the output anywhere else:

```bash
jq -r '{admin_user: .seed_admin_username, admin_pass: .seed_admin_password, mikrotik_pass: .mikrotik_admin_password}' deploy/gns3/.local/lab-secrets.json
```

To choose your own passwords, pass `--admin-password <value>` (at least 12 characters, or set `SEED_ADMIN_PASSWORD`) and `--mikrotik-password <value>` (or set `MIKROTIK_ADMIN_PASSWORD`). Those values replace the generated ones and persist across runs.

**Checkpoint:** GNS3 shows 15 nodes and 14 links. The routers and cloud node are running, and the three desktops are starting.

### B1.2 Wait for `cloud-ec2-server` and sync the stack

On first boot, `cloud-init` installs Docker, WireGuard, and other packages. That can take one to three minutes. Wait until SSH answers, then sync:

```bash
until ssh -i deploy/gns3/.local/lab_ed25519 -o StrictHostKeyChecking=accept-new -o ConnectTimeout=3 lab@203.0.113.10 true 2>/dev/null; do sleep 5; done
./deploy/gns3/sync-lab.sh b1
```

`sync-lab.sh b1` does the following:

- Copies the repository to the server.
- Writes `.env` from `b1.env`.
- Copies the TLS certificates and `lab-setup/`.
- Runs `docker compose -f deploy/gns3/docker-compose.gns3.yml --env-file .env up -d --build`.
- Waits for `mango-b1-api` to report healthy.
- Runs `seed.js`, which creates the roles and the `admin` user and registers the `windows-x64` agent release. It then runs `seed-test-targets.js`, which seeds the 12 Track B RBAC policies.

### B1.3 Inspect the Lab 1 cloud stack, routers, and egress

From the host:

```bash
sudo ./deploy/gns3/host-pseudo-isp.sh status
```

`ping 203.0.113.10`, `203.0.113.21`, and `203.0.113.22` should each report `ok`.

Check the five containers on the server:

```bash
ssh -i deploy/gns3/.local/lab_ed25519 lab@203.0.113.10 'docker ps --format "table {{.Names}}\t{{.Status}}"'
```

You should see `mango-b1-postgres`, `mango-b1-vpn-gateway`, `mango-b1-api`, `mango-b1-portal`, and `mango-b1-caddy`, all running. Then check the public health endpoint with the lab CA:

```bash
curl --fail --cacert deploy/gns3/.local/lab-ca.crt --resolve vpn.mango.lab:443:203.0.113.10 https://vpn.mango.lab/health
```

Finally, check the VPC egress toggle, which is `on` by default:

```bash
./deploy/gns3/vpc-internet.sh b1 status
```

### B1.4 Confirm pre-tunnel isolation

Before any agent connects, the zone targets must be unreachable. Open the `client-win11` VNC console in GNS3, open **PowerShell**, and run:

```powershell
Test-NetConnection 10.99.0.10 -Port 80
Test-NetConnection 10.20.0.10 -Port 80
Test-NetConnection 10.30.0.10 -Port 80
```

**What you should see:** `TcpTestSucceeded : False` for all three. The ISP routers drop traffic to the private RFC 1918 zones until the tunnel is up.

Then open these three URLs in Microsoft Edge: `http://admin.internal.mango.lab/`, `http://staff.internal.mango.lab/`, and `http://client.internal.mango.lab/`. Before the tunnel exists, each one times out with `ERR_CONNECTION_TIMED_OUT`.

### B1.5 Onboard `admin-win11`, enroll TOTP, connect, and create `staff01` and `client01`

Open the `admin-win11` VNC console in GNS3 and follow these steps in order.

1. **Trust the lab CA.** Open **PowerShell as Administrator** and run:

   ```powershell
   irm http://vpn.mango.lab/lab-setup/setup-windows.ps1 -OutFile setup-windows.ps1
   Set-ExecutionPolicy -Scope Process Bypass
   .\setup-windows.ps1
   ```

   The script installs `lab-ca.crt` into **LocalMachine\Root**.

2. **Enroll the admin account.** Open Microsoft Edge, go to `https://vpn.mango.lab`, and sign in as `admin`. Use `seed_admin_password` from `deploy/gns3/.local/lab-secrets.json`. Then complete TOTP enrollment with the QR code or the Base32 key, and enter the 6-digit code.

3. **Install the agent.** Download `mango-agent-setup-<version>.exe` from the portal's **Help** tab, or from `https://vpn.mango.lab/downloads/` or `http://vpn.mango.lab/lab-setup/`. The download takes about a minute because of the CHR 1 Mbps limit. If WireGuard for Windows is missing, the installer downloads it on first run, so the lab needs outbound internet enabled (it is on by default). Run the installer:
   - Accept the default folder `C:\Program Files\MangoVPN`.
   - On the **API URL** page, enter `https://vpn.mango.lab`.

   Silent alternative: `.\setup-windows.ps1 -InstallAgent` runs the installer with `/S`. The silent install skips the API URL page and relies on the one-click `/pair` approval.

4. **Check the tray.** The tray tooltip should read `MANGO VPN v<version> - Disconnected`. See [chapter 00, section 1.5](00-overview-and-setup.md#15-the-windows-agent-and-tray) for each tray item.

5. **Pair and connect.** In the portal, open **VPN Connect**, click **Pair Agent (One Click)**, click **Approve** on the agent's pairing page, and then click **Connect VPN**. The tray should show `Connected: 10.13.13.2 (WireGuard)`, and the WireGuard app should show the `mango0` tunnel.

6. **Create the two non-admin users.** `seed.ts` creates only `admin`, so create these in the **Users** tab:
   - `staff01`, email `staff01@mangovpn.local`, role `STAFF`, and a password of at least 12 characters, such as `<staff01-password>`.
   - `client01`, email `client01@mangovpn.local`, role `CLIENT`, and a password of at least 12 characters, such as `<client01-password>`.

   Use your own strong passwords. Do not reuse the examples from this chapter.

### B1.6 Onboard `staff-win10` (ISP-B) and `client-win11` (ISP-A) and connect all three desktops

Each desktop has its own OS disk, so repeat the full sequence on each one.

**On `staff-win10` (ISP-B, `192.168.20.x`):**

1. Open **PowerShell as Administrator**, then run the same three commands from B1.5 step 1 (`irm`, `Set-ExecutionPolicy -Scope Process Bypass`, `.\setup-windows.ps1`).
2. In Edge, go to `https://vpn.mango.lab`, sign in as `staff01`, and enroll TOTP.
3. Install `mango-agent-setup-<version>.exe` from `https://vpn.mango.lab/downloads/`. On the **API URL** page, enter `https://vpn.mango.lab`.
4. In the portal, click **Pair Agent (One Click)**, then **Approve**, then **Connect VPN**.

**On `client-win11` (ISP-A, `192.168.10.x`):**

1. Open **PowerShell as Administrator**, then run the same three commands from B1.5 step 1.
2. In Edge, go to `https://vpn.mango.lab`, sign in as `client01`, and enroll TOTP.
3. Install `mango-agent-setup-<version>.exe` from `https://vpn.mango.lab/downloads/`. On the **API URL** page, enter `https://vpn.mango.lab`.
4. In the portal, click **Pair Agent (One Click)**, then **Approve**, then **Connect VPN**.

**Checkpoint:** All three desktops show `Connected: 10.13.13.x` in their system trays.

If the browser cannot open `https://vpn.mango.lab`, check the DNS override on the desktop's ISP router, and check that the `mango-b1-caddy` container is running. If the installer cannot reach the portal, confirm the CA from step 1 is in **LocalMachine\Root**.

### B1.7 Verify handshakes, multi-ISP endpoints, RBAC, and nftables (Lab 1)

**WireGuard peers.** On `cloud-ec2-server`:

```bash
ssh -i deploy/gns3/.local/lab_ed25519 lab@203.0.113.10 'docker exec mango-b1-vpn-gateway wg show'
```

**What you should see:** three peers, `10.13.13.2/32`, `.3/32`, and `.4/32`, all with recent handshakes. Two peers show `endpoint: 203.0.113.21:<port>` (`admin-win11` and `client-win11`, both behind ISP-A). One peer shows `endpoint: 203.0.113.22:<port>` (`staff-win10`, behind ISP-B).

**Multi-ISP UDP traffic.** On the Linux host, while a desktop is connecting:

```bash
sudo tcpdump -ni virbr-gns3 udp port 51820
```

**What you should see:** UDP packets between `203.0.113.21` or `203.0.113.22` and `203.0.113.10.51820`.

**RBAC matrix.** Test each desktop against the three zones. Use the visual check first, and the optional CLI check second. Both are read against the matrix table below.

**Visual check in Edge (primary).** On each desktop, open these URLs in Microsoft Edge over HTTP: `http://admin.internal.mango.lab/`, `http://staff.internal.mango.lab/`, and `http://client.internal.mango.lab/`. An allowed zone renders its styled app, and **Live VPN diagnostics** shows your `Client VPN IP: 10.13.13.x`. Typing a denied URL into the address bar times out with `ERR_CONNECTION_TIMED_OUT`. Clicking a denied zone in the switcher shows the **403 — Not Authorized** overlay instead. The direct IP URLs (`http://10.99.0.10/`, `http://10.20.0.10/`, `http://10.30.0.10/`) time out in the address bar the same way.

**Optional CLI check.** This PowerShell loop is an automated alternative to the browser check, not the main test. Run it on each desktop:

```powershell
foreach ($t in '10.99.0.10','10.20.0.10','10.30.0.10') {
  Test-NetConnection $t -Port 80 | Select-Object RemoteAddress, TcpTestSucceeded
  try { (Invoke-WebRequest -UseBasicParsing -TimeoutSec 5 "http://$t/health.json").StatusCode } catch { "blocked: $($_.Exception.Message)" }
}
```

| Desktop (role) | `10.99.0.10` (admin zone) | `10.20.0.10` (staff zone) | `10.30.0.10` (client zone) |
|---|---|---|---|
| `admin-win11` (ADMIN) | Allowed | Allowed | Allowed |
| `staff-win10` (STAFF) | Denied | Allowed on HTTP and HTTPS | Allowed on HTTP and HTTPS |
| `client-win11` (CLIENT) | Denied | Denied | Allowed on HTTP and HTTPS |

**nftables on the gateway:**

```bash
ssh -i deploy/gns3/.local/lab_ed25519 lab@203.0.113.10 'docker exec mango-b1-vpn-gateway nft list table inet mango_vpn'
```

**What you should see:** the `inet mango_vpn` table with forward rules that match the matrix above.

### B1.8 Verify real-time disconnect and revocation (Lab 1)

1. On `admin-win11`, open **Sessions**, and click **Disconnect** on `client01`'s active session.
2. Check the gateway again:

   ```bash
   ssh -i deploy/gns3/.local/lab_ed25519 lab@203.0.113.10 'docker exec mango-b1-vpn-gateway wg show'
   ```

   `client01`'s peer should disappear from `wg0` immediately. `client-win11` should then fail to reach `http://10.30.0.10/`.
3. Before you reconnect `client-win11`, click **Disconnect VPN** in its tray or in the portal. This keeps the local agent state in sync.

> **Warning:** **Devices → Revoke** permanently bans that VM's `deviceFingerprint`. The VM stays blocked until you reset its agent identity (`C:\ProgramData\MangoVPN\config.json`) and reinstall the agent.

---

## Part B2: AWS Split-VPC Lab (`Mango-VPN-TrackB2-AWS-VPC`)

> **Important: Lab 2 is a separate GNS3 project.** It has its own fresh linked-clone Windows desktops, its own routers (including `aws-igw`), its own zone targets, and its own `rds-postgres` database. Lab 1's CA trust, installed agents, `staff01` and `client01` users, and TOTP enrollments do **not** exist here. You onboard Lab 2's desktops from scratch. Only one lab runs at a time, because both labs use `203.0.113.0/24`.

Complete Part B0 first. Stop Lab 1 before you start this part (step B2.1).

```mermaid
flowchart LR
  hostisp["host-isp (virbr-gns3 203.0.113.1)"] --- inetsw["internet-sw (203.0.113.0/24)"]
  inetsw --- ispa["isp-a-router (ether1 203.0.113.21, ether2 192.168.10.1/24)"]
  inetsw --- ispb["isp-b-router (ether1 203.0.113.22, ether2 192.168.20.1/24)"]
  inetsw --- igw["aws-igw (ether1 203.0.113.2, VIPs .10 ALB and .20 WG EIP; ether2 10.50.1.1/24; ether3 10.50.10.1/24; ether4 172.28.0.2/24)"]
  ispa --- ispasw["isp-a-sw"]
  ispasw --- admin["admin-win11 (ADMIN, ISP-A)"]
  ispasw --- client["client-win11 (CLIENT, ISP-A)"]
  ispb --- ispbsw["isp-b-sw"]
  ispbsw --- staff["staff-win10 (STAFF, ISP-B)"]
  igw --- pub["pub-sw (10.50.1.0/24)"]
  pub --- alb["aws-alb (10.50.1.10, Caddy)"]
  pub --- gw["ec2-wg-gateway (eth0 10.50.1.20, eth1 oob-nat; mango-b2-vpn-gateway 172.29.0.10)"]
  oob["oob-nat (NAT, management)"] --- gw
  igw --- priv["priv-sw (10.50.10.0/24)"]
  priv --- api["ecs-api (10.50.10.11, SEED_ON_BOOT=true)"]
  priv --- portal["ecs-portal (10.50.10.12)"]
  priv --- rds["rds-postgres (10.50.10.13)"]
  igw --- vpc["vpc-router (ether1 172.28.0.1/24, ether2 10.99.0.1/24, ether3 10.20.0.1/16, ether4 10.30.0.1/24)"]
  vpc --- ta["target-admin (10.99.0.10)"]
  vpc --- ts["target-staff (10.20.0.10)"]
  vpc --- tc["target-client (10.30.0.10)"]
```

### B2.1 Stop Lab 1 and provision the Lab 2 project

If Lab 1 is running, stop it in the GNS3 GUI. `provision-gns3-lab.py` also closes any other open `Mango-VPN-*` project, but stopping it first is clearer. Then run:

```bash
python3 deploy/gns3/provision-gns3-lab.py --lab b2 --recreate --start-core --start-clients
```

This command does the following:

- Creates `Mango-VPN-TrackB2-AWS-VPC` with 22 nodes and 21 links.
- Writes `deploy/gns3/.local/b2-gateway.env`, plus the container environment with `WG_SERVER_ENDPOINT=203.0.113.20:51820`, `VPN_DAEMON_URL=http://10.50.1.20:50051`, `WG_DNS=""`, and `SEED_ON_BOOT=true`.
- Configures the four CHR routers, `isp-a-router`, `isp-b-router`, `vpc-router`, and `aws-igw`.
- Starts the nodes. `rds-postgres` starts first. `ecs-api` runs its migrations and then runs `seed.js` and `seed-test-targets.js` on boot. `ecs-portal` and `aws-alb` start next, followed by `ec2-wg-gateway` and the three Windows desktops.

Read the generated credentials:

```bash
jq -r '{admin_user: .seed_admin_username, admin_pass: .seed_admin_password, mikrotik_pass: .mikrotik_admin_password}' deploy/gns3/.local/lab-secrets.json
```

**Checkpoint:** GNS3 shows 22 nodes and 21 links.

### B2.2 Sync and start `mango-b2-vpn-gateway` on `ec2-wg-gateway`

`ec2-wg-gateway` has two interfaces. Its management address is on `virbr0`, and the script finds it there. Wait for its `cloud-init` to finish, then discover the address and wait for SSH:

```bash
GATEWAY_OOB_IP="$(ip neigh show dev virbr0 | awk '$1 ~ /^192\.168\.122\./ && $NF != "FAILED" && $NF != "INCOMPLETE" {print $1; exit}')"
echo "GATEWAY_OOB_IP=$GATEWAY_OOB_IP"
until ssh -i deploy/gns3/.local/lab_ed25519 -o StrictHostKeyChecking=accept-new -o ConnectTimeout=3 "lab@${GATEWAY_OOB_IP}" true 2>/dev/null; do sleep 5; done
```

If `ip neigh` shows no address yet, read `/var/lib/libvirt/dnsmasq/virbr0.status` or run `ip -br addr` in the `ec2-wg-gateway` console in GNS3. Then pass the address explicitly in the next command.

```bash
./deploy/gns3/sync-lab.sh b2 "$GATEWAY_OOB_IP"
```

`sync-lab.sh b2` does the following:

- Installs `/opt/mango-gateway/.env` with mode `0600`.
- Streams `docker save mango-gns3-gateway:local` over SSH into `sudo docker load` on the gateway.
- Starts `/opt/mango-gateway/docker-compose.yml`, which runs `mango-b2-vpn-gateway`.
- Waits for `http://10.50.1.20:50051/health` to respond.

It does **not** run a seed step, because `ecs-api` already seeds `rds-postgres` on boot.

### B2.3 Inspect the Lab 2 AWS Split-VPC architecture and egress

From the host, check the three public addresses, then `aws-igw` and the WireGuard EIP:

```bash
sudo ./deploy/gns3/host-pseudo-isp.sh status
ping -c1 203.0.113.2
ping -c1 203.0.113.20
```

Then check the health endpoint through the ALB:

```bash
curl --fail --cacert deploy/gns3/.local/lab-ca.crt --resolve vpn.mango.lab:443:203.0.113.10 https://vpn.mango.lab/health
```

This request follows the full path: `aws-igw` dst-nat to `aws-alb` (`10.50.1.10`), then to `ecs-api` (`10.50.10.11`), then to `rds-postgres` (`10.50.10.13`). If it fails while `ecs-api` is still seeding, check the container logs in the GNS3 GUI and try again.

Check the gateway container:

```bash
ssh -i deploy/gns3/.local/lab_ed25519 "lab@${GATEWAY_OOB_IP}" 'sudo docker ps --format "table {{.Names}}\t{{.Status}}"'
```

Then check VPC egress through `aws-igw`:

```bash
./deploy/gns3/vpc-internet.sh b2 status
```

**What you should see:** `vpc-internet: on` by default. The command toggles the `vpc-internet-egress` filter on `aws-igw`.

### B2.4 Confirm pre-tunnel isolation (Lab 2)

In the `client-win11` VNC console of Lab 2, open **PowerShell** and run:

```powershell
Test-NetConnection 10.99.0.10 -Port 80
Test-NetConnection 10.20.0.10 -Port 80
Test-NetConnection 10.30.0.10 -Port 80
```

**What you should see:** `TcpTestSucceeded : False` for all three.

Then open the three internal URLs in Microsoft Edge: `http://admin.internal.mango.lab/`, `http://staff.internal.mango.lab/`, and `http://client.internal.mango.lab/`. Each one should time out with `ERR_CONNECTION_TIMED_OUT` until the tunnel is up.

### B2.5 Onboard Lab 2's `admin-win11`, enroll TOTP, connect, and create `staff01` and `client01`

Open the Lab 2 `admin-win11` VNC console and follow these steps in order. The enrollment is new, because this lab uses its own `rds-postgres`.

1. Open **PowerShell as Administrator**, then run:

   ```powershell
   irm http://vpn.mango.lab/lab-setup/setup-windows.ps1 -OutFile setup-windows.ps1
   Set-ExecutionPolicy -Scope Process Bypass
   .\setup-windows.ps1
   ```

2. In Edge, go to `https://vpn.mango.lab`, sign in as `admin` (use `seed_admin_password` from `lab-secrets.json`), and enroll TOTP.
3. Download `mango-agent-setup-<version>.exe` from the **Help** tab or from `https://vpn.mango.lab/downloads/`. Run the wizard, keep `C:\Program Files\MangoVPN`, and enter `https://vpn.mango.lab` on the **API URL** page. For a silent install instead, run `.\setup-windows.ps1 -InstallAgent`, which skips the API URL page.
4. Check the tray tooltip (`MANGO VPN v<version> - Disconnected`). In the portal, open **VPN Connect**, click **Pair Agent (One Click)**, click **Approve**, and then click **Connect VPN**. The tray should show `Connected: 10.13.13.x (WireGuard)`.
5. In the **Users** tab, create the two non-admin users:
   - `staff01`, email `staff01@mangovpn.local`, role `STAFF`, and a password of at least 12 characters, such as `<staff01-password>`.
   - `client01`, email `client01@mangovpn.local`, role `CLIENT`, and a password of at least 12 characters, such as `<client01-password>`.

### B2.6 Onboard Lab 2's `staff-win10` (ISP-B) and `client-win11` (ISP-A) and connect all three desktops

Each desktop has its own OS disk, so repeat the full sequence on each one.

**On `staff-win10` (ISP-B, `192.168.20.x`):**

1. Open **PowerShell as Administrator** and run the three `setup-windows.ps1` commands from B2.5 step 1.
2. In Edge, go to `https://vpn.mango.lab`, sign in as `staff01`, and enroll TOTP in this lab.
3. Install `mango-agent-setup-<version>.exe` from `https://vpn.mango.lab/downloads/`. On the **API URL** page, enter `https://vpn.mango.lab`.
4. In the portal, click **Pair Agent (One Click)**, then **Approve**, then **Connect VPN**.

**On `client-win11` (ISP-A, `192.168.10.x`):**

1. Open **PowerShell as Administrator** and run the three `setup-windows.ps1` commands from B2.5 step 1.
2. In Edge, go to `https://vpn.mango.lab`, sign in as `client01`, and enroll TOTP in this lab.
3. Install `mango-agent-setup-<version>.exe` from `https://vpn.mango.lab/downloads/`. On the **API URL** page, enter `https://vpn.mango.lab`.
4. In the portal, click **Pair Agent (One Click)**, then **Approve**, then **Connect VPN**.

**Checkpoint:** All three desktops show `Connected: 10.13.13.x` in their system trays.

### B2.7 Verify handshakes, multi-ISP endpoints (`203.0.113.20`), RBAC, and nftables (Lab 2)

**WireGuard peers.** On `ec2-wg-gateway`:

```bash
ssh -i deploy/gns3/.local/lab_ed25519 "lab@${GATEWAY_OOB_IP}" 'sudo docker exec mango-b2-vpn-gateway wg show'
```

**What you should see:** three peers with recent handshakes. The ISP-A peers show `endpoint: 203.0.113.21:<port>`, and the ISP-B peer shows `endpoint: 203.0.113.22:<port>`.

**Multi-ISP UDP traffic.** On the Linux host:

```bash
sudo tcpdump -ni virbr-gns3 udp port 51820
```

**What you should see:** UDP packets between `203.0.113.21` or `203.0.113.22` and `203.0.113.20.51820`. This confirms that the WireGuard EIP works through `aws-igw` dst-nat to `10.50.1.20`, separately from the ALB HTTPS path on `203.0.113.10:443`.

**RBAC matrix.** Test each desktop against the three zones. Use the visual check first, and the optional CLI check second. Both are read against the matrix table below.

**Visual check in Edge (primary).** On each Lab 2 desktop, open these URLs in Microsoft Edge over HTTP: `http://admin.internal.mango.lab/`, `http://staff.internal.mango.lab/`, and `http://client.internal.mango.lab/`. An allowed zone renders its styled app, and **Live VPN diagnostics** shows your `Client VPN IP: 10.13.13.x`. Typing a denied URL into the address bar times out with `ERR_CONNECTION_TIMED_OUT`. Clicking a denied zone in the switcher shows the **403 — Not Authorized** overlay instead. The direct IP URLs (`http://10.99.0.10/`, `http://10.20.0.10/`, `http://10.30.0.10/`) time out in the address bar the same way.

**Optional CLI check.** This PowerShell loop is an automated alternative to the browser check, not the main test. Run it on each Lab 2 desktop:

```powershell
foreach ($t in '10.99.0.10','10.20.0.10','10.30.0.10') {
  Test-NetConnection $t -Port 80 | Select-Object RemoteAddress, TcpTestSucceeded
  try { (Invoke-WebRequest -UseBasicParsing -TimeoutSec 5 "http://$t/health.json").StatusCode } catch { "blocked: $($_.Exception.Message)" }
}
```

The expected results are the same:

| Desktop (role) | `10.99.0.10` (admin zone) | `10.20.0.10` (staff zone) | `10.30.0.10` (client zone) |
|---|---|---|---|
| `admin-win11` (ADMIN) | Allowed | Allowed | Allowed |
| `staff-win10` (STAFF) | Denied | Allowed on HTTP and HTTPS | Allowed on HTTP and HTTPS |
| `client-win11` (CLIENT) | Denied | Denied | Allowed on HTTP and HTTPS |

**nftables on the gateway:**

```bash
ssh -i deploy/gns3/.local/lab_ed25519 "lab@${GATEWAY_OOB_IP}" 'sudo docker exec mango-b2-vpn-gateway nft list table inet mango_vpn'
```

### B2.8 Verify real-time disconnect and revocation (Lab 2)

1. On Lab 2's `admin-win11`, open **Sessions**, and click **Disconnect** on `client01`'s active session.
2. Check the gateway:

   ```bash
   ssh -i deploy/gns3/.local/lab_ed25519 "lab@${GATEWAY_OOB_IP}" 'sudo docker exec mango-b2-vpn-gateway wg show'
   ```

   The API (`ecs-api`, `10.50.10.11`) tells the gateway (`10.50.1.20:50051`) to remove `client01`'s peer, so it should disappear right away. `client-win11` should then lose access to `http://10.30.0.10/`.
3. Click **Disconnect VPN** in the `client-win11` tray or in the portal before you reconnect.

> **Warning:** **Devices → Revoke** permanently bans that VM's `deviceFingerprint`. To reconnect the VM, reset its agent identity (`C:\ProgramData\MangoVPN\config.json`) and reinstall the agent.

---

## Switching Labs and Clean Teardown

**Switching labs:**

1. Disconnect the active client sessions (**Disconnect VPN** on each desktop).
2. Stop the running project in the GNS3 GUI. `--recreate` also closes it for you.
3. Start the other lab:
   - To rebuild it cleanly, run `python3 deploy/gns3/provision-gns3-lab.py --lab <b1|b2> --recreate --start-core --start-clients`, then `./deploy/gns3/sync-lab.sh <b1|b2>`.
   - To reopen a lab that is already provisioned, without wiping its VMs or database, open the project in the GNS3 GUI and start its nodes. Run `./deploy/gns3/sync-lab.sh <b1|b2>` again if the configs or images changed.

**Teardown:**

1. Disconnect VPN on each desktop, then stop the running GNS3 project in the GUI.
2. Remove the pseudo-ISP from the host:

   ```bash
   sudo ./deploy/gns3/host-pseudo-isp.sh down
   ```

3. When you finish with both labs, delete `deploy/gns3/.local/`. It holds the lab CA key, the server certificate, the SSH key `lab_ed25519`, and `lab-secrets.json`.
4. Optional: remove the GNS3 bridge permanently with `sudo virsh net-destroy gns3-lab && sudo virsh net-undefine gns3-lab`.

For the troubleshooting table and the full shutdown steps, see [chapter 05](05-troubleshooting-and-reference.md#track-b-gns3). For every flag, address, and file, see the [GNS3 Deployment Reference](../deploy/gns3.md).

---

← Previous: [Track A: Local Dev](01-track-a-local-dev.md) | 📚 [Tutorial Index](README.md) | Next: [Track C: Cloud Deployment](03-track-c-cloud-deployment.md) →
