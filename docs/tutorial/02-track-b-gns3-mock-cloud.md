> 🌐 **Language / ภาษา**: **English** | [🇹🇭 ภาษาไทย](th/02-track-b-gns3-mock-cloud.md)

← Previous: [Track A: Local Dev](01-track-a-local-dev.md) | 📚 [Tutorial Index](../../TUTORIAL.md) | Next: [Track C: Cloud Deployment](03-track-c-cloud-deployment.md) →

# 🌩️ Track B: GNS3 Mock Cloud Lab

Track B runs the MANGO VPN remote-access path on a GNS3 lab that imitates two ISPs, three Windows client desktops, and a cloud. Real components run where they matter: a real WireGuard tunnel, real nftables role policies, and the real Windows agent installed the way a user installs it. The lab is a lean proof of concept. It has no vendor firewall simulators and no monitoring stack. Its three desktops cover every role: one ADMIN, one STAFF, and one CLIENT, each on Windows.

The complete reference, including every address, script flag, and container name, is [`deploy/gns3/README.md`](../../deploy/gns3/README.md). This chapter explains what the lab proves and walks you through the order of operations.

## 1. What the lab proves

| Claim | How you check it |
|---|---|
| Before a tunnel exists, the private zones are unreachable from client desktops. | Step 6, pre-tunnel isolation. |
| A Windows client on either ISP can install the agent, pair it from the portal, and get a real WireGuard tunnel. | Step 6, connect from three desktops. |
| The gateway enforces role policies with nftables, so each role reaches only its zones. | Step 6, RBAC matrix. |
| The control plane works in two shapes: one Linux server (Lab 1) and an AWS-style VPC (Lab 2). | Run both labs. |

## 2. Topology at a glance

```
            203.0.113.0/24 pseudo-ISP (host bridge virbr-gns3, 203.0.113.1)
           ┌───────────────────────┬────────────────────────┐
     isp-a-router               isp-b-router        cloud (Lab 1 or Lab 2)
     WAN 203.0.113.21           WAN 203.0.113.22     VPN endpoint 203.0.113.10 / .20
     LAN 192.168.10.0/24        LAN 192.168.20.0/24
     admin-win11                staff-win10
     client-win11
```

- **ISP-A** (home or office, `192.168.10.0/24`): `admin-win11` (Windows 11) and `client-win11` (Windows 11).
- **ISP-B** (remote or cafe, `192.168.20.0/24`): `staff-win10` (Windows 10).
- **Cloud side**: Lab 1 is one Linux server running Docker Compose. Lab 2 is a VPC with an ALB, a WireGuard gateway, ECS-style API and portal nodes, and an RDS-style Postgres node.
- **Zones**: `target-admin` (`10.99.0.10`), `target-staff` (`10.20.0.10`), and `target-client` (`10.30.0.10`) behind `vpc-router`.

The routers (`isp-a-router`, `isp-b-router`, `vpc-router`, and Lab 2's `aws-igw`) run **MikroTik CHR** (RouterOS 7). Each one is configured from a checked-in `.rsc` file in `deploy/gns3/mikrotik/`.

| Role | Windows desktop | ISP |
|---|---|---|
| ADMIN | `admin-win11` | ISP-A |
| STAFF | `staff-win10` | ISP-B |
| CLIENT | `client-win11` | ISP-A |

The ISP routers resolve `vpn.mango.lab`, `admin.internal.mango.lab`, `staff.internal.mango.lab`, and `client.internal.mango.lab` to the addresses in the reference.

## 3. Prerequisites

- A Linux host with GNS3 Server and GUI, Docker, QEMU/KVM, `xorriso`, `qemu-img`, `ssh-keygen`, `openssl`, and `rsync`.
- The GNS3 built-in templates `Cloud`, `Ethernet switch`, and `NAT`.
- An Ubuntu 24.04 cloud image at `~/GNS3/images/QEMU/ubuntu-24.04-cloudimg-amd64.qcow2`.
- A **MikroTik CHR** QEMU template in GNS3 (`mikrotik-chr-*.qcow2`, with 4 `virtio-net-pci` adapters). The provisioner finds it by name, matching `mikrotik` or `chr`. Pass `--mikrotik-template` if auto-discovery fails.
- Two Windows QEMU templates in GNS3: Windows 11 (`tiny11-lite`) and Windows 10 (`Windows 10 Edu/Pro`). The provisioner finds them by name. Pass `--win11-template` or `--win10-template` if auto-discovery picks the wrong one.
- Root access on the host for `host-pseudo-isp.sh`.

## 4. Build sequence

Run these from the repository root, in this order:

1. **Build the images.** `./deploy/gns3/build-images.sh` builds the `:local` images. It refreshes the lab assets and keeps the existing lab CA certificates.
2. **Build the lab assets.** `./deploy/gns3/build-lab-assets.sh` creates the lab root CA (only if missing), the `vpn.mango.lab` certificate, and the `lab-setup/` bundle with the Windows installer, `setup-windows.ps1`, and the checksums. Pass `--force-ca` only if you want a new CA, because every desktop must then trust it again.
3. **Build the cloud seeds.** `./deploy/gns3/build-control-seed.sh` builds the cloud VM seed ISOs, the lab disk, and the SSH key used by `sync-lab.sh`.
4. **Bring up the pseudo-ISP.** `sudo ./deploy/gns3/host-pseudo-isp.sh up`, then `sudo ./deploy/gns3/host-pseudo-isp.sh status`. This gives the host the `203.0.113.1/24` address on `virbr-gns3`, creates the `mango-inet0` TAP, and sets up NAT for the lab.
5. **Provision the GNS3 project.** For Lab 1:

   ```bash
   python3 deploy/gns3/provision-gns3-lab.py --lab b1 --recreate --start-core --start-clients
   ./deploy/gns3/sync-lab.sh b1
   ```

   For Lab 2, use `--lab b2` and `./deploy/gns3/sync-lab.sh b2`. Lab 2's `ecs-api` node seeds itself on boot, so `sync-lab.sh b2` does not run a seed step.

   If auto-discovery picks the wrong Windows template, pass its override flag: `--win11-template` or `--win10-template`. Use `--mikrotik-template` if auto-discovery picks the wrong CHR template.

   The provisioner also configures the MikroTik CHR routers over each router's GNS3 telnet console. On first boot it completes the license and password setup, using `mikrotik_admin_password` from `deploy/gns3/.local/lab-secrets.json`. It then pushes each router's `.rsc` file, checks the identity and addresses, and disables the unused IP services. If you pass neither `--start-core` nor `--start-clients`, it stops the routers and closes the project afterward, so the saved configs are ready for a later GUI start. To re-apply the `.rsc` files to an existing lab, run `python3 deploy/gns3/provision-gns3-lab.py --lab <b1|b2> --configure-routers`.

   To choose your own passwords, pass `--admin-password <value>` (at least 12 characters, or set `SEED_ADMIN_PASSWORD`) and `--mikrotik-password <value>` (or set `MIKROTIK_ADMIN_PASSWORD`). These override the generated values stored in `deploy/gns3/.local/lab-secrets.json`, and they persist across runs. If the router already has the previous password, the script rotates it to the new one.

6. **Start the nodes.** `--start-core` starts the routers and cloud nodes, and `--start-clients` starts the three desktops.

The provisioner prints the seed admin username. The password is in `deploy/gns3/.local/lab-secrets.json`.

**Checkpoint:** The GNS3 links are green, and `host-pseudo-isp.sh status` reports `ping 203.0.113.10: ok` once the lab is running.

## 5. Install the agent on the client desktops

The lab desktops follow the same path a real user follows. Each desktop needs two things: the lab CA, so the browser and installer trust `https://vpn.mango.lab`, and the Windows agent installer.

> **MikroTik CHR Free license:** the unlicensed CHR Free tier limits each router interface to 1 Mbps. That is enough for every PoC test in this chapter, but the agent installer download (about 10 MB) takes roughly one minute at that speed.

On each Windows desktop (`admin-win11`, `staff-win10`, `client-win11`):

1. **Trust the lab CA.** Open **PowerShell as Administrator** and run:

   ```powershell
   irm http://vpn.mango.lab/lab-setup/setup-windows.ps1 -OutFile setup-windows.ps1
   .\setup-windows.ps1
   ```

   The script installs `lab-ca.crt` into the **LocalMachine\Root** store. Run it with `-InstallAgent` only if you want the script to download and silently run the installer for you. The silent install skips the API URL page, so the steps below use the wizard.

2. **Install the agent.** Open `https://vpn.mango.lab/downloads/mango-agent-setup-<version>.exe` in Edge (the file name is shown on the lab setup page at `http://vpn.mango.lab/lab-setup/`), then run the installer:
   - Accept the default install folder, `C:\Program Files\MangoVPN`.
   - On the **API URL** page, enter `https://vpn.mango.lab`.
   - The installer installs the `MangoVpnAgent` service, the tray app, and WireGuard for Windows if it is missing.

3. **Check the tray.** The tray icon starts after install. Hover over it: the tooltip shows the version and the status. Before you sign in it shows the disconnected state. See [chapter 00, section 1.5](00-overview-and-setup.md#15-the-windows-agent-and-tray) for each menu item.

4. **Pair and connect.** Sign in to `https://vpn.mango.lab` with the desktop's user account, then click **Pair Agent (One Click)** in the agent card. The agent's pairing page opens. Click **Approve**, then click **Connect VPN**.

If the browser cannot open `https://vpn.mango.lab`, check the DNS override on the desktop's ISP router, and check that the cloud side's Caddy container is running. If the installer cannot reach the portal, confirm the CA from step 1 is in **LocalMachine\Root**.

**Outbound internet and DNS.** Internet access is on by default for the lab desktops and the VPC subnets. The tunnel uses split-tunnel DNS: the lab provisioner sets `WG_DNS=""`, so the agent does not push a DNS server. The desktop keeps its own resolver, and only the private zones go through the tunnel. To toggle outbound internet for the VPC subnets, run:

```bash
./deploy/gns3/vpc-internet.sh b1 status    # or b2, and on or off
```

## 6. Verify the lab

### Step 1: Pre-tunnel isolation

Before you connect any agent, the zone targets must be unreachable. From `client-win11` in PowerShell:

```powershell
Test-NetConnection 10.99.0.10 -Port 80
Test-NetConnection 10.20.0.10 -Port 80
Test-NetConnection 10.30.0.10 -Port 80
```

**What you should see:** `TcpTestSucceeded : False` for all three.

### Step 2: Connect from the three desktops

Sign in to the portal from each desktop and connect it through the agent. Then check the gateway handshake on the VM that hosts it. Lab 1 uses `docker exec mango-b1-vpn-gateway wg show` on `cloud-ec2-server`. Lab 2 uses `sudo docker exec mango-b2-vpn-gateway wg show` on `ec2-wg-gateway`.

**What you should see:** Each desktop has a peer in `wg show` with a recent handshake. The tray on each desktop shows `Connected: <ip> (<provider>)`, and the WireGuard for Windows app shows the `mango0` tunnel.

### Step 3: Multi-ISP endpoints

Clients behind both ISPs reach the same gateway. On the host:

```bash
sudo tcpdump -ni virbr-gns3 udp port 51820
```

**What you should see:** Handshake traffic from `203.0.113.21` (`admin-win11` and `client-win11` on ISP-A) and `203.0.113.22` (`staff-win10` on ISP-B). In `wg show`, peers behind ISP-A show an endpoint of `203.0.113.21:<port>`, and the ISP-B peer shows `203.0.113.22:<port>`.

### Step 4: RBAC through the tunnel

The seeded policies give these results, based on the role of each desktop:

| Desktop (role) | `10.99.0.10` (admin zone) | `10.20.0.10` (staff zone) | `10.30.0.10` (client zone) |
|---|---|---|---|
| `admin-win11` (ADMIN) | Allowed | Allowed | Allowed |
| `staff-win10` (STAFF) | Denied | Allowed on HTTP and HTTPS | Allowed on HTTP and HTTPS |
| `client-win11` (CLIENT) | Denied | Denied | Allowed on HTTP and HTTPS |

Open `http://10.99.0.10/`, `http://10.20.0.10/`, and `http://10.30.0.10/` in a browser on each desktop. Each page shows its zone title. The health endpoint is `http://<target>/health.json`.

### Step 5: The gateway's nftables rules

```bash
sudo docker exec mango-b2-vpn-gateway nft list table inet mango_vpn   # Lab 2
docker exec mango-b1-vpn-gateway nft list table inet mango_vpn       # Lab 1
```

**What you should see:** The `inet mango_vpn` table with forward rules that match the matrix above.

## 7. Switch labs and tear down

To switch from Lab 1 to Lab 2, stop the running project in the GNS3 GUI. Then provision Lab 2 with `--lab b2 --recreate --start-core --start-clients` and run `./deploy/gns3/sync-lab.sh b2`. Only one lab runs at a time, because both labs share the ISP nodes and the host bridge.

To tear down:

1. Stop the GNS3 project.
2. Remove the pseudo-ISP: `sudo ./deploy/gns3/host-pseudo-isp.sh down`.

Generated secrets and keys remain in `deploy/gns3/.local/`. Delete that directory when you no longer need the lab. It holds the lab CA key, the seed admin password, the MikroTik admin password (`mikrotik_admin_password`), and the WireGuard keys.

For the troubleshooting table and the full shutdown steps, see [chapter 05](05-troubleshooting-and-reference.md#track-b-gns3).

---

← Previous: [Track A: Local Dev](01-track-a-local-dev.md) | 📚 [Tutorial Index](../../TUTORIAL.md) | Next: [Track C: Cloud Deployment](03-track-c-cloud-deployment.md) →
