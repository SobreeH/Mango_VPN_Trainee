> 🌐 **Language / ภาษา**: **English** | [🇹🇭 ภาษาไทย](th/02-track-b-gns3-mock-cloud.md)

← Previous: [Track A: Local Dev](01-track-a-local-dev.md) | 📚 [Tutorial Index](../../TUTORIAL.md) | Next: [Track C: Cloud Deployment](03-track-c-cloud-deployment.md) →

# 🌩️ Track B: GNS3 Mock Cloud Lab

Track B runs the MANGO VPN remote-access path on a GNS3 lab that imitates two ISPs, six client desktops, and a cloud. Real components run where they matter: a real WireGuard tunnel, real nftables role policies, and the real Go agent on Windows and Linux desktops. The lab is a lean proof of concept. It has no vendor firewall simulators and no monitoring stack. Its six desktops cover every role on both operating systems: two ADMIN, two STAFF, and two CLIENT, with one Windows desktop and one Linux desktop for each role.

The complete reference, including every address, script flag, and container name, is [`deploy/gns3/README.md`](../../deploy/gns3/README.md). This chapter explains what the lab proves and walks you through the order of operations.

## 1. What the lab proves

| Claim | How you check it |
|---|---|
| Before a tunnel exists, the private zones are unreachable from client desktops. | Step 6, pre-tunnel isolation. |
| A client on either ISP, on Windows or Linux, can connect with the agent and get a real WireGuard tunnel. | Step 6, connect from six desktops. |
| The gateway enforces role policies with nftables, so each role reaches only its zones, whatever the desktop's OS. | Step 6, RBAC matrix. |
| The control plane works in two shapes: one Linux server (Lab 1) and an AWS-style VPC (Lab 2). | Run both labs. |

## 2. Topology at a glance

```
            203.0.113.0/24 pseudo-ISP (host bridge virbr-gns3, 203.0.113.1)
           ┌───────────────────────┬────────────────────────┐
     isp-a-router               isp-b-router        cloud (Lab 1 or Lab 2)
     WAN 203.0.113.21           WAN 203.0.113.22     VPN endpoint 203.0.113.10 / .20
     LAN 192.168.10.0/24        LAN 192.168.20.0/24
     admin-win11                admin-debian
     staff-lubuntu              staff-win10
     client-win11               client-mint
```

- **ISP-A** (home or office, `192.168.10.0/24`): `admin-win11` (Windows 11), `staff-lubuntu` (Lubuntu 26.04), and `client-win11` (Windows 11).
- **ISP-B** (remote or cafe, `192.168.20.0/24`): `admin-debian` (Debian 13.7), `staff-win10` (Windows 10), and `client-mint` (Linux Mint 22.3).
- **Cloud side**: Lab 1 is one Linux server running Docker Compose. Lab 2 is a VPC with an ALB, a WireGuard gateway, ECS-style API and portal nodes, and an RDS-style Postgres node.
- **Zones**: `target-admin` (`10.99.0.10`), `target-staff` (`10.20.0.10`), and `target-client` (`10.30.0.10`) behind `vpc-router`.

The routers (`isp-a-router`, `isp-b-router`, `vpc-router`, and Lab 2's `aws-igw`) run **MikroTik CHR** (RouterOS 7). Each one is configured from a checked-in `.rsc` file in `deploy/gns3/mikrotik/`.

Each role has one desktop per operating system, on different ISPs:

| Role | Windows desktop | Linux desktop |
|---|---|---|
| ADMIN | `admin-win11` (ISP-A) | `admin-debian` (ISP-B) |
| STAFF | `staff-win10` (ISP-B) | `staff-lubuntu` (ISP-A) |
| CLIENT | `client-win11` (ISP-A) | `client-mint` (ISP-B) |

The ISP routers resolve `vpn.mango.lab`, `admin.internal.mango.lab`, `staff.internal.mango.lab`, and `client.internal.mango.lab` to the addresses in the reference.

## 3. Prerequisites

- A Linux host with GNS3 Server and GUI, Docker, QEMU/KVM, `xorriso`, `qemu-img`, `ssh-keygen`, `openssl`, and `rsync`.
- The GNS3 built-in templates `Cloud`, `Ethernet switch`, and `NAT`.
- An Ubuntu 24.04 cloud image at `~/GNS3/images/QEMU/ubuntu-24.04-cloudimg-amd64.qcow2`.
- A **MikroTik CHR** QEMU template in GNS3 (`mikrotik-chr-*.qcow2`, with 4 `virtio-net-pci` adapters). The provisioner finds it by name, matching `mikrotik` or `chr`. Pass `--mikrotik-template` if auto-discovery fails.
- Six desktop QEMU templates in GNS3: Windows 11 (`tiny11-lite`), Windows 10 (`Windows 10 Edu/Pro`), Debian 13.7 Desktop, Lubuntu 26.04 Desktop, and Linux Mint 22.3 Cinnamon. The provisioner finds them by name. Pass the matching override flag if auto-discovery fails.
- Root access on the host for `host-pseudo-isp.sh`.

## 4. Build sequence

Run these from the repository root, in this order:

1. **Build the images.** `./deploy/gns3/build-images.sh` builds the eight `:local` images. It also builds the lab assets if they are missing.
2. **Build the lab assets.** `./deploy/gns3/build-lab-assets.sh` creates the lab root CA, the `vpn.mango.lab` certificate, and the `lab-setup/` bundle with the agent binaries and bootstrap scripts.
3. **Build the cloud seeds.** `./deploy/gns3/build-control-seed.sh` builds the cloud VM seed ISOs, the lab disk, and the SSH key used by `sync-lab.sh`.
4. **Bring up the pseudo-ISP.** `sudo ./deploy/gns3/host-pseudo-isp.sh up`, then `sudo ./deploy/gns3/host-pseudo-isp.sh status`. This gives the host the `203.0.113.1/24` address on `virbr-gns3`, creates the `mango-inet0` TAP, and sets up NAT for the lab.
5. **Provision the GNS3 project.** For Lab 1:

   ```bash
   python3 deploy/gns3/provision-gns3-lab.py --lab b1 --recreate --start-core --start-clients
   ./deploy/gns3/sync-lab.sh b1
   ```

   For Lab 2, use `--lab b2` and `./deploy/gns3/sync-lab.sh b2`. Lab 2's `ecs-api` node seeds itself on boot, so `sync-lab.sh b2` does not run a seed step.

   If auto-discovery picks the wrong desktop template, pass its override flag, for example `--lubuntu-template "Lubuntu 26.04 Desktop"`. The flags are `--win11-template`, `--win10-template`, `--debian-template`, `--lubuntu-template`, and `--mint-template`. Use `--mikrotik-template` alongside them if auto-discovery picks the wrong CHR template.

   The provisioner also configures the MikroTik CHR routers over each router's GNS3 telnet console. On first boot it completes the license and password setup, using `mikrotik_admin_password` from `deploy/gns3/.local/lab-secrets.json`. It then pushes each router's `.rsc` file, checks the identity and addresses, and disables the unused IP services. If you pass neither `--start-core` nor `--start-clients`, it stops the routers and closes the project afterward, so the saved configs are ready for a later GUI start. To re-apply the `.rsc` files to an existing lab, run `python3 deploy/gns3/provision-gns3-lab.py --lab <b1|b2> --configure-routers`.

   To choose your own passwords, pass `--admin-password <value>` (at least 12 characters, or set `SEED_ADMIN_PASSWORD`) and `--mikrotik-password <value>` (or set `MIKROTIK_ADMIN_PASSWORD`). These override the generated values stored in `deploy/gns3/.local/lab-secrets.json`, and they persist across runs. If the router already has the previous password, the script rotates it to the new one.

6. **Start the nodes.** `--start-core` starts the routers and cloud nodes, and `--start-clients` starts all six desktops.

On a fresh build the provisioner reports `18 nodes, 17 links` for Lab 1 and `25 nodes, 24 links` for Lab 2. It also prints the seed admin username. The password is in `deploy/gns3/.local/lab-secrets.json`.

**Checkpoint:** The GNS3 links are green, and `host-pseudo-isp.sh status` reports `ping 203.0.113.10: ok` once the lab is running.

## 5. Bootstrap the client desktops

On each desktop, run the command for its operating system.

> **MikroTik CHR Free license:** the unlicensed CHR Free tier limits each router interface to 1 Mbps. That is enough for every PoC test in this chapter, but the agent download (about 10 MB) takes roughly one minute at that speed.

**Windows desktops** (`admin-win11`, `staff-win10`, `client-win11`). Open **PowerShell as Administrator** and run:

```powershell
irm http://vpn.mango.lab/lab-setup/setup-windows.ps1 | iex
```

**Linux desktops** (`admin-debian`, `staff-lubuntu`, `client-mint`). Open a terminal and run:

```bash
curl -fsSL http://vpn.mango.lab/lab-setup/setup-linux.sh | bash
```

The Linux script installs any missing packages (`wireguard-tools`, `openresolv`, `libnss3-tools`, and `openssl`) on apt-based distributions. It installs the lab CA into the system and browser trust stores, downloads `/usr/local/bin/mango-agent`, prints `AGENT_PAIRING_TOKEN`, and starts the agent with `sudo`, so `wg-quick` runs as root. The Windows script installs the lab CA, downloads the agent, and runs it. Both scripts print `AGENT_PAIRING_TOKEN`. Keep this token. The Connect flow in the portal and the agent use it. A wrong or stale token returns `401`. The full list of steps is in the [reference](../../deploy/gns3/README.md#bootstrap-the-client-desktops).

If the browser cannot open `http://vpn.mango.lab/lab-setup/`, check the DNS override on the desktop's ISP router, and check that the cloud side's Caddy container is running.

## 6. Verify the lab

### Step 1: Pre-tunnel isolation

Before you connect any agent, the zone targets must be unreachable. From `client-win11` in PowerShell:

```powershell
Test-NetConnection 10.99.0.10 -Port 80
Test-NetConnection 10.20.0.10 -Port 80
Test-NetConnection 10.30.0.10 -Port 80
```

From `client-mint` in a terminal, use bash instead:

```bash
for ip in 10.99.0.10 10.20.0.10 10.30.0.10; do timeout 3 bash -c "</dev/tcp/$ip/80" && echo "$ip reachable" || echo "$ip unreachable"; done
```

**What you should see:** `TcpTestSucceeded : False` for all three on Windows, and `unreachable` for all three on Linux.

### Step 2: Connect from six desktops

Sign in to the portal from all six desktops and connect each one through its agent. To give each role a Windows and a Linux login, either create a second account per role in the admin console, or sign in to both desktops of a role with the same account. Then check the gateway handshake on the VM that hosts it. Lab 1 uses `docker exec mango-b1-vpn-gateway wg show` on `cloud-ec2-server`. Lab 2 uses `sudo docker exec mango-b2-vpn-gateway wg show` on `ec2-wg-gateway`.

**What you should see:** Each desktop has a peer in `wg show` with a recent handshake. Windows desktops bring the tunnel up with `wireguard.exe` (`windows-x64`). Linux desktops bring it up with `wg-quick` (`linux-x64`).

### Step 3: Multi-ISP endpoints

Clients behind both ISPs reach the same gateway. On the host:

```bash
sudo tcpdump -ni virbr-gns3 udp port 51820
```

**What you should see:** Handshake traffic from `203.0.113.21` (ISP-A clients) and `203.0.113.22` (ISP-B clients), both to the gateway's endpoint. In `wg show`, peers behind ISP-A show an endpoint of `203.0.113.21:<port>`, and peers behind ISP-B show `203.0.113.22:<port>`.

### Step 4: RBAC through the tunnel

The seeded policies give these results. They depend on the role, not the operating system, so the Windows and Linux desktops of one role must match:

| Desktop (role, OS) | `10.99.0.10` (admin zone) | `10.20.0.10` (staff zone) | `10.30.0.10` (client zone) |
|---|---|---|---|
| `admin-win11` (ADMIN, Windows) | Allowed | Allowed | Allowed |
| `admin-debian` (ADMIN, Linux) | Allowed | Allowed | Allowed |
| `staff-win10` (STAFF, Windows) | Denied | Allowed on HTTP and HTTPS | Allowed on HTTP and HTTPS |
| `staff-lubuntu` (STAFF, Linux) | Denied | Allowed on HTTP and HTTPS | Allowed on HTTP and HTTPS |
| `client-win11` (CLIENT, Windows) | Denied | Denied | Allowed on HTTP and HTTPS |
| `client-mint` (CLIENT, Linux) | Denied | Denied | Allowed on HTTP and HTTPS |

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
