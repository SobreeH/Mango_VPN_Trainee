> 🌐 **Language / ภาษา**: **English** | [🇹🇭 ภาษาไทย](../../th/tutorial/02-track-b-gns3-mock-cloud.md)

← Previous: [Track A: Local Dev](01-track-a-local-dev.md) | 📚 [Tutorial Index](README.md) | Next: [Track C: Cloud Deployment](03-track-c-cloud-deployment.md) →

# 🌩️ Track B: GNS3 Mock Cloud Lab

Track B runs the MANGO VPN remote-access path on one GNS3 lab project, `Mango-VPN-TrackB`. The project imitates two ISPs, three Windows client desktops, and a cloud. Real components run where they matter: a real WireGuard tunnel, real nftables role policies, and the real Windows agent installed the way a user installs it. The lab is a lean proof of concept. It has no vendor firewall simulators and no monitoring stack. It has three desktops that cover every role: one ADMIN, one STAFF, and one customer (`CUSTOMER` role), all on Windows.

The cloud is a single EC2-style Linux VM, `cloud-ec2-server`, which runs the whole control plane in Docker Compose: Postgres, the WireGuard gateway, the API, the portal, and Caddy.

The complete technical reference, including every address, script flag, and container name, is [GNS3 Deployment Reference](../deploy/gns3.md). This chapter explains what the lab proves and gives the order of operations.

## 1. What the lab proves

| Claim | How you check it |
|---|---|
| Before a tunnel exists, the private zones are unreachable from client desktops. | Step 1.4, pre-tunnel isolation. |
| A Windows client on either ISP can install the agent, pair it from the portal, and get a real WireGuard tunnel. | Step 1.6, connect from three desktops. |
| The gateway enforces role policies with nftables, so each role reaches only its zones. | Step 1.7, the RBAC matrix. |
| The same policy holds for two desktops that share one ISP switch and one NAT address, because trust comes from the WireGuard peer key and the nftables role, not from the network location. | Step 1.6 and step 1.7, `admin-win11` and `customer-win11`. |
| The whole control plane runs end to end on a single Linux server. | Step 1.3, inspect the cloud stack. |

> **Network location does not grant trust.** `admin-win11` (ADMIN) and `customer-win11` (CUSTOMER) both sit on the same ISP-A switch (`isp-a-sw`, `192.168.10.0/24`) and both reach the lab through the same NAT address `203.0.113.21`. The lab treats both as untrusted external endpoints. What separates them is not where they are on the network but the WireGuard peer key each one presents and the nftables role policy the gateway installs for that peer. `admin-win11` is a remote ADMIN-role desktop; it is a different thing from `target-admin` (the admin-zone web target at `10.99.0.10`) and from the portal control plane itself.

## 2. The lab at a glance

| Dimension | Value |
|---|---|
| GNS3 project name | `Mango-VPN-TrackB` |
| Topology size | 15 nodes, 14 links |
| Cloud shape | `cloud-ec2-server`: a single EC2-style Linux VM running Docker Compose |
| Portal / API public address | `203.0.113.10:443` via `mango-gns3-caddy` |
| WireGuard UDP endpoint | `203.0.113.10:51820` on `cloud-ec2-server` |
| Database | `mango-gns3-postgres` container |
| Seeding | `sync-lab.sh` runs `seed.js` and `seed-test-targets.js` |
| Gateway SSH target | `lab@203.0.113.10` |

> **Shared on the Linux host.**
> - The `virbr-gns3` bridge (`203.0.113.1/24`), the `mango-inet0` TAP, and the `mango_pseudo_isp` nftables NAT (`deploy/gns3/host-pseudo-isp.sh`).
> - The `203.0.113.0/24` addresses. `provision-gns3-lab.py` closes any other open `Mango-VPN-*` project before it provisions.
> - Generated files in `deploy/gns3/.local/`, such as the lab CA, the lab secrets, and the SSH key.
> - QEMU base images and the seed ISO in `~/GNS3/images/QEMU/`.

## 3. The three internal web apps you verify

Each zone target is an Nginx container that serves a styled internal web app and a `/health.json` endpoint. Verify the lab visually in **Microsoft Edge over HTTP**, using the internal DNS names. `/health.json` serves the optional CLI check and the page's live diagnostics.

The gateway's nftables rules allow **both** ports 80 and 443 for an allowed role, and every zone target listens on both. Use **HTTP port 80** for the browser checks: the lab CA signs only `vpn.mango.lab`, not the `*.internal.mango.lab` names, so an `https://…internal…` address would show a certificate warning. The HTTPS listener is left in place so the RBAC matrix can show that the firewall allows both ports.

| Zone | Page title | Internal URL | Address | Accent | Badge | Allowed roles |
|---|---|---|---|---|---|---|
| `admin` | Admin Infrastructure Console | `http://admin.internal.mango.lab/` | `10.99.0.10` | Rose (`#fb7185`) on a dark background | `ADMIN ONLY` | ADMIN only |
| `staff` | Staff Internal Workspace | `http://staff.internal.mango.lab/` | `10.20.0.10` | Amber (`#f59e0b`) with sky (`#38bdf8`) highlights | `ADMIN + STAFF` | ADMIN and STAFF |
| `customer` | Customer Shared Portal | `http://customer.internal.mango.lab/` | `10.30.0.10` | Emerald (`#34d399`) with teal (`#2dd4bf`) highlights | `ALL VPN ROLES` | ADMIN, STAFF, and CUSTOMER |

The direct IP URLs, such as `http://10.99.0.10/`, are equivalent. Every page has these elements:

- **Connected via Mango VPN** banner in the hero, with the static text "WireGuard tunnel is active". The banner does not show an IP address.
- **Cross-zone switcher** in the top bar, with Admin, Staff, and Customer buttons and each zone's IP. The current zone is highlighted.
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

## Part 0: Shared Linux Host & First-Time GNS3 Setup

Do Part 0 once on the Linux host, before you run Part 1. Run every command from the repository root unless a step says otherwise.

### 0.1 Install the Linux host prerequisites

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

Install Docker Engine and Go from their official sources, because the Ubuntu archive versions may be older than the ones the lab needs. Then verify the host:

```bash
docker info --format '{{.ServerVersion}}'
go version
ls -l /dev/kvm
which xorriso qemu-img wg ssh-keygen openssl rsync nft tcpdump jq curl
```

**What you should see:** Docker reports a server version, `go version` reports 1.26 or newer, `/dev/kvm` exists, and `which` prints a path for every tool.

In the GNS3 GUI, confirm the built-in templates `Cloud`, `Ethernet switch`, and `NAT` exist. Then confirm the controller credentials. The provisioner reads `GNS3_URL`, `GNS3_USERNAME`, and `GNS3_PASSWORD`. If those are not set, it reads `~/.config/GNS3/3.1/gns3_gui.conf`.

### 0.2 Create the persistent `virbr-gns3` host bridge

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

**What you should see:** `gns3-lab` is active and set to autostart, and `virbr-gns3` appears in `ip -br link`. Also confirm that the default libvirt network `default` is active, because it provides `virbr0`. The `oob-nat` management path for `cloud-ec2-server` uses `virbr0`.

### 0.3 Download the Ubuntu 24.04 cloud image

```bash
mkdir -p ~/GNS3/images/QEMU
curl -fsSL -o ~/GNS3/images/QEMU/ubuntu-24.04-cloudimg-amd64.qcow2 \
  https://cloud-images.ubuntu.com/noble/current/noble-server-cloudimg-amd64.img
qemu-img info ~/GNS3/images/QEMU/ubuntu-24.04-cloudimg-amd64.qcow2
```

**What you should see:** `qemu-img info` reports the file format as `qcow2`.

### 0.4 Download and import the MikroTik CHR template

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

### 0.5 Import the Windows 11 and Windows 10 templates

The provisioner finds the Windows templates by name:

- `admin-win11` and `customer-win11` match a QEMU template whose name or disk image contains `tiny11`. Pass `--win11-template "<exact name>"` to use another Windows 11 template.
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

### 0.6 Build the target image, lab assets, and cloud-init seed

Run from the repository root:

1. Build the target image and the lab assets:

   ```bash
   ./deploy/gns3/build-images.sh
   ```

   This script calls `./deploy/gns3/build-lab-assets.sh` first. That step creates `deploy/gns3/.local/lab-ca.crt` and `lab-ca.key` if they are missing. It signs `lab-server.crt` for `DNS:vpn.mango.lab,IP:203.0.113.10`. It also builds `mango-agent-setup-<version>.exe`, `SHA256SUMS.txt`, `setup-windows.ps1`, and `agent-release.env`. Then it builds the one `:local` Docker image the host needs: `mango-gns3-target`, the GNS3 Docker node for the zone targets. The control-plane containers (`mango-gns3-postgres`, `mango-gns3-vpn-gateway`, `mango-gns3-api`, `mango-gns3-portal`, and `mango-gns3-caddy`) are not built here; they build from source on `cloud-ec2-server` during `sync-lab.sh`.

   Run `./deploy/gns3/build-lab-assets.sh` by itself only when you want to refresh the installer and setup bundle without rebuilding the target image. If you rotate the CA with `./deploy/gns3/build-lab-assets.sh --force-ca`, run `./deploy/gns3/build-images.sh` again afterward, and re-trust the new CA on every Windows desktop.

2. Build the cloud seed:

   ```bash
   ./deploy/gns3/build-control-seed.sh
   ```

   This builds `~/GNS3/images/QEMU/mango-ubuntu-24.04-25g.qcow2` (resized to 25G), `cloud-ec2-seed.iso`, and the SSH key pair `deploy/gns3/.local/lab_ed25519` (with `.pub`).

**Checkpoint:** `docker images 'mango-gns3-*'` lists the `mango-gns3-target` `:local` image. `ls -lh ~/GNS3/images/QEMU/*seed.iso ~/GNS3/images/QEMU/mango-ubuntu-24.04-25g.qcow2 deploy/gns3/.local/lab_ed25519` succeeds.

### 0.7 Bring up the pseudo-ISP and run the dry-run preflight

```bash
sudo ./deploy/gns3/host-pseudo-isp.sh up
sudo ./deploy/gns3/host-pseudo-isp.sh status
```

`status` confirms `203.0.113.1/24` on `virbr-gns3`, the TAP `mango-inet0`, `ip_forward: 1`, and the `mango_pseudo_isp` nftables table. The pings to the lab addresses fail until the project runs, and that is expected.

Preflight the lab. A dry run changes nothing in GNS3:

```bash
python3 deploy/gns3/provision-gns3-lab.py --dry-run
```

**What you should see:** `Dry run OK for Mango-VPN-TrackB:` followed by `Nodes (15)` and `Links (14)`.

---

## Part 1: The Lab (`Mango-VPN-TrackB`)

Part 1 runs the whole control plane on one Linux VM, `cloud-ec2-server`, which hosts Docker Compose. Complete Part 0 first.

```mermaid
flowchart LR
  hostisp["host-isp (virbr-gns3 203.0.113.1, TAP mango-inet0)"] --- inetsw["internet-sw (203.0.113.0/24)"]
  oob["oob-nat (NAT, management)"] --- cloud
  inetsw --- ispa["isp-a-router (ether1 203.0.113.21, ether2 192.168.10.1/24)"]
  inetsw --- ispb["isp-b-router (ether1 203.0.113.22, ether2 192.168.20.1/24)"]
  inetsw --- cloud["cloud-ec2-server (eth0 203.0.113.10, eth1 172.28.0.2/24, eth2 DHCP via oob-nat)"]
  ispa --- ispasw["isp-a-sw"]
  ispasw --- admin["admin-win11 (ADMIN, ISP-A)"]
  ispasw --- client["customer-win11 (CUSTOMER, ISP-A)"]
  ispb --- ispbsw["isp-b-sw"]
  ispbsw --- staff["staff-win10 (STAFF, ISP-B)"]
  cloud -.- compose["Docker Compose on 172.29.0.0/24: mango-gns3-caddy, mango-gns3-portal, mango-gns3-api, mango-gns3-postgres, mango-gns3-vpn-gateway (172.29.0.10)"]
  cloud --- vpc["vpc-router (ether1 172.28.0.1/24, ether2 10.99.0.1/24, ether3 10.20.0.1/16, ether4 10.30.0.1/24)"]
  vpc --- ta["target-admin (10.99.0.10)"]
  vpc --- ts["target-staff (10.20.0.10)"]
  vpc --- tc["target-customer (10.30.0.10)"]
```

### 1.1 Provision and start the project

```bash
python3 deploy/gns3/provision-gns3-lab.py --recreate --start-core --start-clients
```

This command does the following:

- Creates `Mango-VPN-TrackB` with 15 nodes and 14 links. It closes any other open `Mango-VPN-*` project first. If you already have this project, `--recreate` deletes it and builds it again.
- Writes the generated secrets to `deploy/gns3/.local/lab-secrets.json` and writes `deploy/gns3/.local/lab.env` with `WG_SERVER_ENDPOINT=203.0.113.10:51820` and `WG_DNS=""`.
- Configures `isp-a-router`, `isp-b-router`, and `vpc-router` over their telnet consoles. The MikroTik `admin` password is `mikrotik_admin_password`.
- Starts the core nodes and the three Windows desktops.

Read the generated credentials with `jq`. The command prints them to your terminal, so do not paste the output anywhere else:

```bash
jq -r '{admin_user: .seed_admin_username, admin_pass: .seed_admin_password, mikrotik_pass: .mikrotik_admin_password}' deploy/gns3/.local/lab-secrets.json
```

To choose your own passwords, pass `--admin-password <value>` (at least 12 characters, or set `SEED_ADMIN_PASSWORD`) and `--mikrotik-password <value>` (or set `MIKROTIK_ADMIN_PASSWORD`). Those values replace the generated ones and persist across runs.

**Checkpoint:** GNS3 shows 15 nodes and 14 links. The routers and cloud node are running, and the three desktops are starting.

### 1.2 Wait for `cloud-ec2-server` and sync the stack

On first boot, `cloud-init` installs Docker, WireGuard, and other packages. That can take one to three minutes. Wait until SSH answers, then sync:

```bash
until ssh -i deploy/gns3/.local/lab_ed25519 -o StrictHostKeyChecking=accept-new -o ConnectTimeout=3 lab@203.0.113.10 true 2>/dev/null; do sleep 5; done
./deploy/gns3/sync-lab.sh
```

`sync-lab.sh` does the following:

- Copies the repository to the server.
- Writes `.env` from `lab.env`.
- Copies the TLS certificates and `lab-setup/`.
- Runs `docker compose -f deploy/gns3/docker-compose.gns3.yml --env-file .env up -d --build`.
- Waits for `mango-gns3-api` to report healthy.
- Runs `seed.js`, which creates the roles and the `admin` user and registers the `windows-x64` agent release. It then runs `seed-test-targets.js`, which seeds the 12 Track B RBAC policies.

### 1.3 Inspect the cloud stack, routers, and egress

From the host:

```bash
sudo ./deploy/gns3/host-pseudo-isp.sh status
```

`ping 203.0.113.10`, `203.0.113.21`, and `203.0.113.22` should each report `ok`.

Check the five containers on the server:

```bash
ssh -i deploy/gns3/.local/lab_ed25519 lab@203.0.113.10 'docker ps --format "table {{.Names}}\t{{.Status}}"'
```

You should see `mango-gns3-postgres`, `mango-gns3-vpn-gateway`, `mango-gns3-api`, `mango-gns3-portal`, and `mango-gns3-caddy`, all running. Then check the public health endpoint with the lab CA:

```bash
curl --fail --cacert deploy/gns3/.local/lab-ca.crt --resolve vpn.mango.lab:443:203.0.113.10 https://vpn.mango.lab/health
```

Finally, check the VPC egress toggle, which is `on` by default:

```bash
./deploy/gns3/vpc-internet.sh status
```

### 1.4 Confirm pre-tunnel isolation

Before any agent connects, the zone targets must be unreachable. Open the `customer-win11` VNC console in GNS3, open **PowerShell**, and run:

```powershell
Test-NetConnection 10.99.0.10 -Port 80
Test-NetConnection 10.20.0.10 -Port 80
Test-NetConnection 10.30.0.10 -Port 80
```

**What you should see:** `TcpTestSucceeded : False` for all three. The ISP routers drop traffic to the private RFC 1918 zones until the tunnel is up.

Then open these three URLs in Microsoft Edge: `http://admin.internal.mango.lab/`, `http://staff.internal.mango.lab/`, and `http://customer.internal.mango.lab/`. Before the tunnel exists, each one times out with `ERR_CONNECTION_TIMED_OUT`.

### 1.5 Onboard `admin-win11`, enroll TOTP, connect, and create `staff01` and `customer01`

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
   - `customer01`, email `customer01@mangovpn.local`, role `CUSTOMER`, and a password of at least 12 characters, such as `<customer01-password>`.

   Use your own strong passwords. Do not reuse the examples from this chapter.

### 1.6 Onboard `staff-win10` (ISP-B) and `customer-win11` (ISP-A) and connect all three desktops

Each desktop has its own OS disk, so repeat the full sequence on each one.

**On `staff-win10` (ISP-B, `192.168.20.x`):**

1. Open **PowerShell as Administrator**, then run the same three commands from 1.5 step 1 (`irm`, `Set-ExecutionPolicy -Scope Process Bypass`, `.\setup-windows.ps1`).
2. In Edge, go to `https://vpn.mango.lab`, sign in as `staff01`, and enroll TOTP.
3. Install `mango-agent-setup-<version>.exe` from `https://vpn.mango.lab/downloads/`. On the **API URL** page, enter `https://vpn.mango.lab`.
4. In the portal, click **Pair Agent (One Click)**, then **Approve**, then **Connect VPN**.

**On `customer-win11` (ISP-A, `192.168.10.x`):**

1. Open **PowerShell as Administrator**, then run the same three commands from 1.5 step 1.
2. In Edge, go to `https://vpn.mango.lab`, sign in as `customer01`, and enroll TOTP.
3. Install `mango-agent-setup-<version>.exe` from `https://vpn.mango.lab/downloads/`. On the **API URL** page, enter `https://vpn.mango.lab`.
4. In the portal, click **Pair Agent (One Click)**, then **Approve**, then **Connect VPN**.

**Checkpoint:** All three desktops show `Connected: 10.13.13.x` in their system trays.

> **Why `admin-win11` and `customer-win11` still behave differently.** Both live on `isp-a-sw` and share the NAT address `203.0.113.21`, so from the network's point of view they are identical external clients. The gateway does not care where they are; it cares which WireGuard peer key each desktop presents. `admin-win11` carries the ADMIN role and `customer-win11` the CUSTOMER role, and nftables gives each peer a different set of allowed zones. Step 1.7 shows that difference. Remember that `admin-win11` is a remote ADMIN desktop, not the admin zone target `target-admin` (`10.99.0.10`) and not the portal running on `cloud-ec2-server`.

If the browser cannot open `https://vpn.mango.lab`, check the DNS override on the desktop's ISP router, and check that the `mango-gns3-caddy` container is running. If the installer cannot reach the portal, confirm the CA from step 1 is in **LocalMachine\Root**.

### 1.7 Verify handshakes, multi-ISP endpoints, RBAC, and nftables

**WireGuard peers.** On `cloud-ec2-server`:

```bash
ssh -i deploy/gns3/.local/lab_ed25519 lab@203.0.113.10 'docker exec mango-gns3-vpn-gateway wg show'
```

**What you should see:** three peers, `10.13.13.2/32`, `.3/32`, and `.4/32`, all with recent handshakes. Two peers show `endpoint: 203.0.113.21:<port>` (`admin-win11` and `customer-win11`, both behind ISP-A). One peer shows `endpoint: 203.0.113.22:<port>` (`staff-win10`, behind ISP-B).

**Multi-ISP UDP traffic.** On the Linux host, while a desktop is connecting:

```bash
sudo tcpdump -ni virbr-gns3 udp port 51820
```

**What you should see:** UDP packets between `203.0.113.21` or `203.0.113.22` and `203.0.113.10.51820`.

**RBAC matrix.** Test each desktop against the three zones. Use the visual check first, and the optional CLI check second. Both are read against the matrix table below.

**Visual check in Edge (primary).** On each desktop, open these URLs in Microsoft Edge over HTTP: `http://admin.internal.mango.lab/`, `http://staff.internal.mango.lab/`, and `http://customer.internal.mango.lab/`. An allowed zone renders its styled app, and **Live VPN diagnostics** shows your `Client VPN IP: 10.13.13.x`. Typing a denied URL into the address bar times out with `ERR_CONNECTION_TIMED_OUT`. Clicking a denied zone in the switcher shows the **403 — Not Authorized** overlay instead. The direct IP URLs (`http://10.99.0.10/`, `http://10.20.0.10/`, `http://10.30.0.10/`) time out in the address bar the same way.

The matrix below notes that an allowed role reaches a target on **HTTP and HTTPS**. The nftables policy opens ports 80 and 443, and every zone target listens on both. The browser check uses port 80 (plain HTTP) because the lab CA covers only `vpn.mango.lab`, so the `*.internal.mango.lab` names have no trusted certificate. "Allowed on HTTP and HTTPS" therefore describes the firewall policy, not a required HTTPS step.

**Optional CLI check.** This PowerShell loop is an automated alternative to the browser check, not the main test. Run it on each desktop:

```powershell
foreach ($t in '10.99.0.10','10.20.0.10','10.30.0.10') {
  Test-NetConnection $t -Port 80 | Select-Object RemoteAddress, TcpTestSucceeded
  try { (Invoke-WebRequest -UseBasicParsing -TimeoutSec 5 "http://$t/health.json").StatusCode } catch { "blocked: $($_.Exception.Message)" }
}
```

| Desktop (role) | `10.99.0.10` (admin zone) | `10.20.0.10` (staff zone) | `10.30.0.10` (customer zone) |
|---|---|---|---|
| `admin-win11` (ADMIN) | Allowed | Allowed | Allowed |
| `staff-win10` (STAFF) | Denied | Allowed on HTTP and HTTPS | Allowed on HTTP and HTTPS |
| `customer-win11` (CUSTOMER) | Denied | Denied | Allowed on HTTP and HTTPS |

Note the first and third rows: `admin-win11` and `customer-win11` share the same network path, but only the ADMIN peer may reach the admin zone.

**nftables on the gateway:**

```bash
ssh -i deploy/gns3/.local/lab_ed25519 lab@203.0.113.10 'docker exec mango-gns3-vpn-gateway nft list table inet mango_vpn'
```

**What you should see:** the `inet mango_vpn` table with forward rules that match the matrix above.

### 1.8 Verify real-time disconnect and revocation

1. On `admin-win11`, open **Sessions**, and click **Disconnect** on `customer01`'s active session.
2. Check the gateway again:

   ```bash
   ssh -i deploy/gns3/.local/lab_ed25519 lab@203.0.113.10 'docker exec mango-gns3-vpn-gateway wg show'
   ```

   `customer01`'s peer should disappear from `wg0` immediately. `customer-win11` should then fail to reach `http://10.30.0.10/`.
3. Before you reconnect `customer-win11`, click **Disconnect VPN** in its tray or in the portal. This keeps the local agent state in sync.

> **Warning:** **Devices → Revoke** permanently bans that VM's `deviceFingerprint`. The VM stays blocked until you reset its agent identity (`C:\ProgramData\MangoVPN\config.json`) and reinstall the agent.

---

## Clean Teardown

1. Disconnect VPN on each desktop, then stop the GNS3 project in the GUI.
2. Remove the pseudo-ISP from the host:

   ```bash
   sudo ./deploy/gns3/host-pseudo-isp.sh down
   ```

3. Delete `deploy/gns3/.local/`. It holds the lab CA key, the server certificate, the SSH key `lab_ed25519`, and `lab-secrets.json`.
4. Optional: remove the GNS3 bridge permanently with `sudo virsh net-destroy gns3-lab && sudo virsh net-undefine gns3-lab`.

For the troubleshooting table and the full shutdown steps, see [chapter 05](05-troubleshooting-and-reference.md#track-b-gns3). For every flag, address, and file, see the [GNS3 Deployment Reference](../deploy/gns3.md).

---

← Previous: [Track A: Local Dev](01-track-a-local-dev.md) | 📚 [Tutorial Index](README.md) | Next: [Track C: Cloud Deployment](03-track-c-cloud-deployment.md) →
