> 🌐 **Language / ภาษา**: **English** | [🇹🇭 ภาษาไทย](../../th/tutorial/03-track-c-cloud-deployment.md)

← Previous: [Track B: GNS3 Mock Cloud Lab](02-track-b-gns3-mock-cloud.md) | 📚 [Tutorial Index](README.md) | Next: [Testing Playbook](04-testing-playbook.md) →

# ☁️ Track C: Cloud VM Deployment

Track C takes MANGO VPN off the laptop and onto the real Internet. You run the whole Docker Compose stack on one Ubuntu 24.04 VM in AWS EC2 (`t3.small` or `t4g.small`). PostgreSQL, the WireGuard gateway, the API, the portal, and Caddy all run on that VM. Caddy obtains HTTPS certificates automatically, so the portal is reachable from any browser and can pair with your Windows agent.

The same compose files work on other providers. The table in [C.0](#c0-cloud-equivalent-provider-table) lists the equivalents.

> **Why HTTPS is not optional for Chromium:** the portal calls the local agent at
> `http://127.0.0.1:47821`. Chromium's **Private Network Access** rules block a
> page served from a plain remote `http://` origin from reaching loopback. A
> trusted **HTTPS** origin (Let's Encrypt via Caddy) is what lets the browser pair
> with the agent. There is no bypass; give the portal a real TLS origin.

---

## How Track C (AWS EC2) Differs from Track B (GNS3 Sandbox)

Track B and Track C run the same control plane and the same Windows agent. The
differences are in how the browser trusts the server, how traffic reaches the
server, and how names resolve.

| Concern | Track B (GNS3 sandbox) | Track C (AWS EC2) |
| --- | --- | --- |
| **TLS and trust** | Caddy signs `vpn.mango.lab` with the GNS3 Lab CA. You run `setup-windows.ps1` on each Windows desktop to trust that CA. | Caddy obtains a public Let's Encrypt certificate for `<IP>.sslip.io` or your custom domain. Browsers and the installer trust it, so **no `setup-windows.ps1` CA trust step is needed** on your PC. |
| **Network and firewall** | MikroTik routers (`isp-a-router`, `isp-b-router`) and `host-pseudo-isp.sh` provide NAT, and the cloud server sits behind them. | An AWS Security Group allows TCP 80, TCP 443, and UDP 51820. TCP 22 is restricted to your own `/32` or omitted in favor of SSM. An Elastic IP gives the VM a stable public address. |
| **DNS** | `*.internal.mango.lab` names come from the ISP router DNS overrides. | There is no internal DNS. The demo targets are reached by direct IP: `http://10.99.0.10/`, `http://10.20.0.10/`, and `http://10.30.0.10/`. |

Everything else is the same. You still run `npm run env:init`, seed the ADMIN
user, pair the agent from the portal, and verify role enforcement with nftables.

---

## C.0 Cloud-equivalent provider table

The steps below use AWS EC2, but the same compose files work on any provider.
Pick one row and translate the provider-specific action.

| Provider | Equivalent image | Firewall / Security Group | Static IP | SSH access |
| --- | --- | --- | --- | --- |
| **AWS EC2** | Ubuntu Server 24.04 LTS (`t3.small` or `t4g.small`) | Security Group inbound: TCP 80, TCP 443, UDP 51820, restricted TCP 22 (or SSM) | Elastic IP | SSH key pair or SSM Session Manager |
| **DigitalOcean** | Ubuntu 24.04 Droplet | Cloud Firewall inbound: 80, 443, 51820/udp, 22 | Reserved IP | SSH key |
| **GCP Compute Engine** | Ubuntu 24.04 `e2-small` | VPC firewall rules: `tcp:80,443`, `udp:51820`, restricted `tcp:22` | Static external IP | SSH via console or key |
| **Azure** | Ubuntu 24.04 `Standard_B1s` | Network Security Group inbound: 80, 443, 51820/udp, restricted 22 | Static public IP | SSH key or Bastion |
| **Linode / Akamai** | Ubuntu 24.04 `g6-nanode-1` | Cloud Firewall: 80, 443, 51820/udp, 22 | Reserved IP | SSH key |
| **Oracle Cloud Always Free** | Ubuntu 24.04 Ampere `VM.Standard.A1.Flex` | Security List / NSG: 80, 443, 51820/udp, restricted 22 | Reserved public IP | SSH key |

## C.1 Provision the VM and lock down the Security Group

- **AMI / image:** Ubuntu Server 24.04 LTS.
- **Instance type:** `t3.small` (x86) or `t4g.small` (Arm). `t4g` is cheaper but
  means any locally built helper images must be `linux/arm64`.
- **IMDSv2:** require it (HTTP tokens = required). Do not allow IMDSv1.
- **Storage:** encrypted EBS/gp3 root volume.
- **Inbound Security Group rules:** **only** these.
  - TCP `80` (Caddy HTTP + Let's Encrypt challenge)
  - TCP `443` (HTTPS portal/API)
  - UDP `51820` (WireGuard)
  - TCP `22` restricted to your own `/32`, or omit it entirely and use AWS SSM.

> ⚠️ **NEVER open `5432`, `4000`, or `50051` to the Internet.** PostgreSQL, the
> API, and the gateway daemon API stay on the private Docker network. In
> `deploy/cloud-vm/docker-compose.cloud.yml`, only WireGuard UDP and Caddy
> HTTP(S) are published to the VM host.

## C.2 Domain / HTTPS strategy (three clear paths)

**Path 1 - Zero-domain default (`sslip.io`).** `sslip.io` maps a dashed IP
hostname back to that IP, so you can get Let's Encrypt HTTPS with no DNS account.
If your public IP is `198.51.100.24`, set:

```sh
MANGO_DOMAIN=198-51-100-24.sslip.io
```

Caddy obtains the certificate automatically once `MANGO_DOMAIN` is set and
`80`/`443` are reachable.

**Path 2 - Custom domain.** Point an `A` record for `vpn.example.com` at the VM's
public IP and set `MANGO_DOMAIN=vpn.example.com`. Caddy obtains Let's Encrypt TLS
automatically. `deploy/cloud-vm/Caddyfile` also contains a commented
**dual-subdomain** block (`vpn.example.com` and `api.vpn.example.com`) you can
enable if you prefer to split the portal and API origins.

**Path 3 - HTTP fallback (if `80`/`443` are blocked).** Enable the commented
`:80` server block in `deploy/cloud-vm/Caddyfile`, start the stack, then open an
SSH local port-forward and browse to `http://localhost:8080`:

```sh
ssh -L 8080:localhost:80 ubuntu@<VM_PUBLIC_IP>
```

> Path 3 is a **dev fallback only**. Because it is a plain `http://` origin,
> Chromium Private Network Access may block the portal's call to the local agent.

## C.3 Bootstrap Docker, `.env.cloud`, and launch

SSH to the VM and install Docker Engine + Compose v2:

```sh
sudo apt-get update
sudo apt-get install -y ca-certificates curl gnupg git
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker "$USER"     # log out and back in, or use `sg docker`
docker compose version
```

Clone the repository and create `.env.cloud`:

```sh
git clone <your-repo-url> Mango_VPN_Trainee
cd Mango_VPN_Trainee
cp deploy/cloud-vm/.env.cloud.example .env.cloud
```

Populate every blank secret in `.env.cloud`. You can generate them with the
documented shell commands (from `.env.example`):

```sh
openssl rand -base64 32    # JWT_SECRET, REFRESH_SECRET, DAEMON_SHARED_SECRET (≥ 32 chars)
openssl rand -hex 32       # TOTP_ENCRYPTION_KEY (exactly 64 hex chars)
openssl rand -base64 24 | tr '+/' '-_' | tr -d '=\n'   # POSTGRES_PASSWORD
```

For the WireGuard keypair, install `wireguard-tools` and generate it, or let the
repository tool do it:

```sh
# Option A (needs wireguard-tools):
sudo apt-get install -y wireguard-tools
wg genkey | tee wg-private.key | wg pubkey > wg-public.key

# Option B (uses Node's crypto; writes .env from .env.example with fresh
# secrets and a Curve25519 keypair, then copy the values into .env.cloud):
npm install
npm run env:init -- --output .env.cloud
```

> `npm run env:init -- --output .env.cloud` generates the file from
> `.env.example`, so it will **not** contain `MANGO_DOMAIN`. Add or update the four
> cloud-specific values below by hand.

Set the four cloud-specific values in `.env.cloud` (using Path 1 as the example):

```sh
MANGO_DOMAIN=198-51-100-24.sslip.io
WG_SERVER_ENDPOINT=<PUBLIC_IP>:51820
CORS_ORIGIN=https://<MANGO_DOMAIN>
VITE_API_URL=https://<MANGO_DOMAIN>
```

For the same-origin Caddy layout, `CORS_ORIGIN` and `VITE_API_URL` are both
`https://<MANGO_DOMAIN>`: the browser reaches `/api` through Caddy.

Launch the stack:

```sh
docker compose -f deploy/cloud-vm/docker-compose.cloud.yml --env-file .env.cloud up -d --build
docker compose -f deploy/cloud-vm/docker-compose.cloud.yml --env-file .env.cloud ps
```

**What you should see:** `postgres`, `vpn-gateway`, `api`, `portal`, and `caddy`
running, with the three health-checked services (`postgres`, `vpn-gateway`, and
`api`) reporting `healthy`. Then verify:

```sh
curl --fail "https://<MANGO_DOMAIN>/health"
```

**Optional - targets overlay.** The overlay adds three private demo targets on an
internal network, with no public port. You verify role enforcement against them
in [C.5](#c5-install-the-windows-agent-on-your-pc-and-connect-over-the-internet).
Start the stack with the overlay:

```sh
docker compose -f deploy/cloud-vm/docker-compose.cloud.yml \
  -f deploy/cloud-vm/docker-compose.cloud-targets.yml \
  --env-file .env.cloud up -d --build
```

The overlay routes `10.99.0.0/24`, `10.20.0.0/16`, and `10.30.0.0/24` through
the gateway's private target network.

## C.4 Seed the ADMIN and (optional) target policies inside the `api` container

The API image runs Prisma migrations at startup and ships the compiled seeders
(`Rain/admin/dist/seed.js` and `Rain/admin/dist/seed-test-targets.js`), so you
seed inside the container without exposing PostgreSQL port `5432`:

```sh
docker compose -f deploy/cloud-vm/docker-compose.cloud.yml --env-file .env.cloud exec \
  -e SEED_ADMIN_USERNAME=admin \
  -e SEED_ADMIN_PASSWORD='<Choose-12+-Char-Password>' \
  api node Rain/admin/dist/seed.js
```

If you enabled the targets overlay, also seed the Track B policy set:

```sh
docker compose -f deploy/cloud-vm/docker-compose.cloud.yml \
  -f deploy/cloud-vm/docker-compose.cloud-targets.yml \
  --env-file .env.cloud exec api node Rain/admin/dist/seed-test-targets.js
```

**What you should see:** `Seeded roles [ADMIN, STAFF, CUSTOMER] and ADMIN user
"admin".` and, when you seeded policies, `Seeded 12 Track B VPN policies.` Use a
password of at least 12 characters and record it safely.

> If you protect your own AWS resources instead of the demo targets, skip
> `seed-test-targets.js` and create policies for your real CIDRs. See
> [Connecting to Real AWS VPC Private Resources](#connecting-to-real-aws-vpc-private-resources).

## C.5 Install the Windows agent on your PC and connect over the Internet

Do this on **your own Windows PC**, not on the VM. You install the same
installer that real users get, so no pairing token is copied by hand. Unlike
Track B, there is no CA to trust: Caddy's Let's Encrypt certificate is already
trusted by Windows.

1. **Build the installer.** On a machine with Docker, from the repository root:

   ```bash
   scripts/package-agent.sh --version 2.0.0 --out dist/agent-packages
   ```

   The output folder holds `mango-agent-setup-2.0.0.exe` and `SHA256SUMS.txt`.

2. **Publish the installer on the VM.** Copy the `.exe` into the repository's `deploy/cloud-vm/downloads/` folder on the VM, then recreate Caddy so it picks up the mount:

   ```sh
   docker compose -f deploy/cloud-vm/docker-compose.cloud.yml --env-file .env.cloud \
     up -d caddy
   ```

   Caddy serves that folder at `https://<MANGO_DOMAIN>/downloads/`.

3. **Register the release.** Sign in as ADMIN, open **Agent Versions**, and fill in **Publish Agent Version**:
   - **Version**: `2.0.0`
   - **Platform**: `windows-x64`
   - **Download URL**: `https://<MANGO_DOMAIN>/downloads/mango-agent-setup-2.0.0.exe`
   - **SHA-256 Checksum**: the hash from the `SHA256SUMS.txt` line for the installer
   - **Required**: leave it unticked for now

   Click **Publish Version**. (Optionally set the `SEED_AGENT_*` variables in `.env.cloud` before [C.4](#c4-seed-the-admin-and-optional-target-policies-inside-the-api-container) to register the same release at seed time.)

4. **Install on your PC.** Open the Download URL in Edge and run the installer. Accept the default folder, `C:\Program Files\MangoVPN`. On the **API URL** page, enter `https://<MANGO_DOMAIN>`. The installer adds the `MangoVpnAgent` service, the tray app, and WireGuard for Windows if it is missing.

5. **Pair and connect.** Sign in at `https://<MANGO_DOMAIN>`, enroll TOTP if you have not already, click **Pair Agent (One Click)**, click **Approve** on the agent's pairing page, then click **Connect VPN**. The tray menu shows `Connected: <ip> (<provider>)` when the tunnel is up. See [chapter 00, section 1.5](00-overview-and-setup.md#15-the-windows-agent-and-tray).

Verify the handshake on the VM:

```sh
docker compose -f deploy/cloud-vm/docker-compose.cloud.yml --env-file .env.cloud \
  exec vpn-gateway wg show
```

**What you should see:** A `wg0` peer with your client's public key and assigned
IP (`10.13.13.2`). On your PC, the WireGuard for Windows app shows the `mango0`
tunnel with a recent handshake. Each PC has its own device identity. To test
three roles, install the agent on three machines or VMs, each signed in as a
different user.

### Verify the three zones (targets overlay)

Skip this section if you did not start the targets overlay. With the tunnel up
on your PC, open the three demo zones in Microsoft Edge. Use direct IP URLs,
because the VM has no internal DNS names:

| Zone | Page title | URL | Allowed roles |
|---|---|---|---|
| `admin` | Admin Infrastructure Console | `http://10.99.0.10/` | ADMIN only |
| `staff` | Staff Internal Workspace | `http://10.20.0.10/` | ADMIN and STAFF |
| `customer` | Customer Shared Portal | `http://10.30.0.10/` | ADMIN, STAFF, and CUSTOMER |

Each page is a styled app with a **Connected via Mango VPN** banner, a
cross-zone switcher (Admin, Staff, Customer buttons with each zone's IP), and a
**Live VPN diagnostics** card. Nginx writes the client VPN IP the target sees
into that card, so on an allowed zone it shows `Client VPN IP: 10.13.13.x`,
which is your tunnel address.

The browser shows three states:

| State | What Edge shows | Why |
|---|---|---|
| Before the VPN connects | Every zone URL times out (`ERR_CONNECTION_TIMED_OUT`). | The private zones are unreachable without the tunnel. |
| After the VPN connects, allowed zone | The styled app renders. **Live VPN diagnostics** shows `Client VPN IP: 10.13.13.x`. | The tunnel is up and nftables allows the role. |
| After the VPN connects, restricted zone, typed in the address bar | The page times out (`ERR_CONNECTION_TIMED_OUT`). | The gateway's nftables policy drops the packets silently, so there is no refusal page. |
| After the VPN connects, restricted zone, clicked in the cross-zone switcher | The styled **403 — Not Authorized** overlay. | The switcher probes the target's `/health.json` for up to 2.2 seconds. The probe is blocked, so the page shows the overlay instead of navigating. |

> **403 overlay.** The overlay is a dark modal with the label `MANGO VPN / ZERO-TRUST POLICY` and the heading **403 — Not Authorized**. It names the zone you clicked, for example, "restricted to **ADMIN only**" for the admin zone. The overlay only explains the block in the browser. The enforcement is the nftables drop. **Open URL directly anyway** navigates in the same tab and times out as in the address-bar case.

Repeat the check with a second PC signed in as another role. The expected results:

| Connected role | `10.99.0.10` (admin) | `10.20.0.10` (staff) | `10.30.0.10` (customer) |
| --- | --- | --- | --- |
| ADMIN | ALLOW | ALLOW | ALLOW |
| STAFF | DENY | ALLOW | ALLOW |
| CUSTOMER | DENY | DENY | ALLOW |

## C.6 Cleanup

```sh
docker compose -f deploy/cloud-vm/docker-compose.cloud.yml --env-file .env.cloud down
```

Add `-f deploy/cloud-vm/docker-compose.cloud-targets.yml` when the overlay is
active. Do **not** add `-v` unless you intend to destroy the PostgreSQL volume.
Then terminate the EC2 instance and, if you allocated one, **release the Elastic
IP** so it stops billing.

---

## Connecting to Real AWS VPC Private Resources

The overlay demo proves enforcement against three containers. To protect real
private resources (EC2 application servers, RDS databases, internal dashboards)
in an AWS VPC, the gateway instance is a routed hop into that VPC. The steps
below replace the demo overlay.

**1. Create policies for your VPC CIDRs.** Do not run `seed-test-targets.js`.
In **Policies**, create `ALLOW` rules for each role, using your real private
ranges, for example `172.31.0.0/16` (default VPC) or `10.x.0.0/16`. Use the same
roles and `DENY` rules you would use in Track B, so the gateway's nftables
policy covers your resources.

**2. Allow the gateway in the target Security Groups.** The `vpn-gateway`
container runs on Docker's bridge network (`mango-net`). Traffic that leaves the
container is expected to reach the VPC as the gateway EC2 instance's private IP,
so each target instance's Security Group must allow the required ports from the
**gateway's Security Group**, not from `10.13.13.0/24`.

> ⚠️ **Verify this before you rely on it.** The repository's cloud-VM stack does
> not configure an explicit NAT rule for VPN client traffic. Docker's default
> masquerade covers only traffic from its own bridge subnet, so whether a target
> sees the gateway's IP or the original `10.13.13.x` address depends on your host
> routing. Confirm it on a target with `sudo tcpdump -ni any host 10.13.13.2`
> while you connect from a PC, and check which source address arrives.

**3. (Optional) Keep original VPN source IPs.** If targets must see the real
`10.13.13.x` source without NAT, do all of the following:
- Disable **Source/Destination Check** on the gateway EC2 instance. It is on by default, and it drops packets whose source or destination is not the instance itself.
- Add a route to the VPC route table that sends `10.13.13.0/24` to the gateway instance's ENI.
- Make sure the gateway does not NAT that traffic on the way out.

Without these steps, a target can receive a packet from `10.13.13.x` but has no
route back to it, so the connection fails even though the nftables policy allows it.

---

**Teardown note:** `deploy/cloud-vm/` does not manage the VPC route table or the
Security Group rules described above. Remove any route and rules you add when you
terminate the instance.
