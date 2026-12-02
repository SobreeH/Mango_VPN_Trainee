> 🌐 **Language / ภาษา**: **English** | [🇹🇭 ภาษาไทย](../../th/tutorial/03-track-c-cloud-deployment.md)

← Previous: [Track B: GNS3 Mock Cloud Labs (B1 & B2)](02-track-b-gns3-mock-cloud.md) | 📚 [Tutorial Index](README.md) | Next: [Testing Playbook](04-testing-playbook.md) →

# ☁️ Track C: Live Cloud Deployment Demo

Track C takes MANGO VPN off the laptop and onto the real Internet, two ways:

- **Part C1 - Single Cloud VM:** one Linux VM runs the whole Docker stack behind
  Caddy, which obtains HTTPS automatically. Fast, cheap, and ideal for a live
  demo or a small pilot.
- **Part C2 - Managed AWS Stack:** an `aws-managed` CloudFormation template
  provisions a VPC, private RDS PostgreSQL 16, private ECS Fargate services, an
  ALB, Secrets Manager, and a dedicated EC2 WireGuard gateway. This is the
  production-shaped path.

> **Before you start:** run through `deploy/cloud-vm/README.md` (C1) and
> `deploy/aws-managed/README.md` (C2). This page is the guided walkthrough; those
> files are the quick references.

---

## Overview: C1 vs C2 at a Glance

| Dimension | Part C1 - Single Cloud VM | Part C2 - Managed AWS Stack |
| --- | --- | --- |
| **Shape** | One Ubuntu 24.04 VM runs `postgres`, `vpn-gateway`, `api`, `portal`, and `caddy` via Compose. | VPC with private RDS + private ECS Fargate (`api`, `portal`) + internet-facing ALB + dedicated EC2 WireGuard gateway. |
| **Relative cost** | Lowest - one small instance. | Higher - NAT Gateway, RDS, Fargate, EC2, EIP, CloudWatch Logs, ECR storage. |
| **Setup time** | Minutes. | Longer: validate stack, push three images, populate two secrets, start the gateway, scale services, seed. |
| **HTTPS mechanism** | Caddy obtains and renews Let's Encrypt automatically on `80`/`443`. | An ACM certificate ARN on the ALB (`CertificateArn`), or HTTP-only dev with `CertificateArn` left empty. |
| **Database** | PostgreSQL 16 container on the same VM (private Docker network). | RDS PostgreSQL 16, private and encrypted, reachable only from the API security group. |
| **Best for** | Quick demos, trainees, a single small deployment. | Demonstrating a production-grade, managed, least-privilege layout. |

> **Why HTTPS is not optional for Chromium:** the portal calls the local agent at
> `http://127.0.0.1:47821`. Chromium's **Private Network Access** rules block a
> page served from a plain remote `http://` origin from reaching loopback. A
> trusted **HTTPS** origin (Let's Encrypt on the VM, or an ACM certificate on
> the ALB) is what lets the browser pair with the agent. There is no bypass;
> give the portal a real TLS origin. C2 serves HTTP only until you supply a
> certificate ARN, so use C1 or add a certificate before you test the agent
> from a remote browser.

---

# Part C1: Single Linux VM (AWS EC2 Ubuntu 24.04)

## C1.0 Cloud-equivalent provider table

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

## C1.1 Provision the VM and lock down the Security Group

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

## C1.2 Domain / HTTPS strategy (three clear paths)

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

## C1.3 Bootstrap Docker, `.env.cloud`, and launch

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
running, with the two health-checked services reporting `healthy`. Then verify:

```sh
curl --fail "https://<MANGO_DOMAIN>/health"
```

**Optional - prove `nftables` role enforcement over the real Internet.** Add the
targets overlay, which runs the three private targets on an internal network
(no public harness and no public harness port):

```sh
docker compose -f deploy/cloud-vm/docker-compose.cloud.yml \
  -f deploy/cloud-vm/docker-compose.cloud-targets.yml \
  --env-file .env.cloud up -d --build
```

The overlay routes `10.99.0.0/24`, `10.20.0.0/16`, and `10.30.0.0/24` through
the gateway's private target network, so once a client connects you can repeat
the same access matrix used in Track B (the RBAC checks in [Part B1, step B1.7](02-track-b-gns3-mock-cloud.md#part-b1-single-ec2-lab-mango-vpn-trackb1-singleec2) and [Part B2, step B2.7](02-track-b-gns3-mock-cloud.md#part-b2-aws-split-vpc-lab-mango-vpn-trackb2-aws-vpc)).

## C1.4 Seed the ADMIN and (optional) target policies inside the `api` container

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

**What you should see:** `Seeded roles [ADMIN, STAFF, CLIENT] and ADMIN user
"admin".` and, when you seeded policies, `Seeded 12 Track B VPN policies.` Use a
password of at least 12 characters and record it safely.

## C1.5 Install the Windows agent on your PC and connect over the Internet

Do this on **your own Windows PC**, not on the VM. You install the same
installer that real users get, so no pairing token is copied by hand.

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

   Click **Publish Version**. (Optionally set the `SEED_AGENT_*` variables in `.env.cloud` before C1.4 to register the same release at seed time.)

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
different user. If you enabled the targets overlay, probe the zones while
connected:

| Connected role | `10.99.0.10` (admin) | `10.20.0.10` (staff) | `10.30.0.10` (client) |
| --- | --- | --- | --- |
| ADMIN | ALLOW | ALLOW | ALLOW |
| STAFF | DENY | ALLOW | ALLOW |
| CLIENT | DENY | DENY | ALLOW |

## C1.6 C1 cleanup

```sh
docker compose -f deploy/cloud-vm/docker-compose.cloud.yml --env-file .env.cloud down
```

Add `-f deploy/cloud-vm/docker-compose.cloud-targets.yml` when the overlay is
active. Do **not** add `-v` unless you intend to destroy the PostgreSQL volume.
Then terminate the EC2 instance and, if you allocated one, **release the Elastic
IP** so it stops billing.

---

# Part C2: Managed AWS Stack

This path deploys `deploy/aws-managed/template.yaml` with CloudFormation. It creates a VPC, a private RDS PostgreSQL 16 instance, Secrets Manager secrets, three ECR repositories (`api`, `portal`, `vpn-daemon`), ECS Fargate services for the API and portal, an internet-facing Application Load Balancer, and an EC2 WireGuard gateway with an Elastic IP. The template installs gateway dependencies and writes `/opt/mango-gateway/start-daemon.sh`, but does **not** start the daemon automatically; you run that script after pushing the daemon image and populating the WireGuard key secret.

The full, command-by-command reference is [`deploy/aws-managed/README.md`](../deploy/aws-managed.md). This chapter walks you through the same steps with checkpoints. Use the README when you need the parameter table, the architecture notes, or the troubleshooting list.

## C2.0 What you will have when you finish

- A stack named `mango-vpn-prod` (or the name you choose) in your Region.
- The API and portal running on ECS Fargate behind the ALB.
- RDS PostgreSQL in private subnets, with migrations applied by the API container on start.
- A WireGuard gateway EC2 instance (`t4g.micro`, arm64) running the `vpn-daemon` container **after you manually start it in C2.5**.
- One seeded admin account, signed in through the portal. Supply an ACM certificate for HTTPS; the template serves HTTP when `CertificateArn` is empty.

The API and portal start at **zero tasks**. You scale them up only after the images, the secrets, and the gateway key are in place.

The command examples in C2 use **Linux/macOS Bash** (or WSL/Git Bash) and run
from the repository root. Choose a Region supported by the template and set the
stack name once:

```bash
export AWS_REGION=ap-southeast-1
export STACK=mango-vpn-prod
export ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)
export ECR_REGISTRY=$ACCOUNT_ID.dkr.ecr.$AWS_REGION.amazonaws.com
```

## C2.1 Prepare the parameters

```bash
cp deploy/aws-managed/parameters.example.json deploy/aws-managed/parameters.json
```

Edit `parameters.json`. Set `AllowedWebCidr` to your laptop's public IP (for example `203.0.113.5/32`), and set `AllowedWireGuardCidr` to a range that covers your clients. Leave `CertificateArn` empty for HTTP-only dev. Leave `WgServerPublicKey` empty for now. The README's parameter table explains each value.

**Checkpoint:** `parameters.json` exists locally and is not committed to version control.

## C2.2 Deploy the stack

```bash
aws cloudformation create-stack \
  --region "$AWS_REGION" \
  --stack-name "$STACK" \
  --template-body file://deploy/aws-managed/template.yaml \
  --parameters file://deploy/aws-managed/parameters.json \
  --capabilities CAPABILITY_IAM

aws cloudformation wait stack-create-complete --region "$AWS_REGION" --stack-name "$STACK"
```

The first deploy takes roughly 15 to 25 minutes. When it finishes, list the outputs. You will need `ApiEcrRepoUri`, `PortalEcrRepoUri`, `VpnDaemonEcrRepoUri`, `AlbDnsName`, `RdsEndpoint`, `WireGuardGatewayEip`, `WireGuardGatewayInstanceId`, `WireGuardKeySecretArn`, `DatabaseUrlSecretArn`, `TotpEncryptionSecretArn`, `ApiServiceName`, `PortalServiceName`, and `EcsClusterName`:

```bash
aws cloudformation describe-stacks --region "$AWS_REGION" --stack-name "$STACK" \
  --query 'Stacks[0].Outputs[].[OutputKey,OutputValue]' --output table
```

**Checkpoint:** The stack status is `CREATE_COMPLETE`, and the outputs table lists the ECR URIs and the gateway instance ID.

## C2.3 Fill in the secrets

Two secrets are placeholders you must fill in. Never print their values to the terminal or paste them into shell history.

**TOTP encryption key.** Write a fresh 64-character hex key from a temporary file, then delete the file:

```bash
umask 077
TOTP_SECRET_ARN=$(aws cloudformation describe-stacks --region "$AWS_REGION" --stack-name "$STACK" \
  --query "Stacks[0].Outputs[?OutputKey=='TotpEncryptionSecretArn'].OutputValue" --output text)
jq -n --arg k "$(openssl rand -hex 32)" '{key:$k}' > /tmp/totp-secret.json
aws secretsmanager put-secret-value --region "$AWS_REGION" \
  --secret-id "$TOTP_SECRET_ARN" \
  --secret-string file:///tmp/totp-secret.json
shred -u /tmp/totp-secret.json
```

**Database URL.** Open `DbMasterSecret` in the AWS Management Console, choose **Retrieve secret value**, and copy the `password` field. Then open `DatabaseUrlSecret`, choose **Edit**, and set the value to:

```json
{"url":"postgresql://mango:<DB_PASSWORD>@<RDS_ENDPOINT>:5432/mangovpn?schema=public"}
```

`<RDS_ENDPOINT>` is the `RdsEndpoint` output. If the password contains `:`, `#`, `%`, or `?`, percent-encode those characters in the URL.

**Checkpoint:** Both secrets hold the expected shape. The WireGuard key secret is still a placeholder until C2.5.

## C2.4 Build and push the three images

Log in to ECR, then build from the repository root. Build for `linux/amd64` for the API and portal, because the template does not set a Fargate runtime platform. Build for `linux/arm64` for the VPN daemon, because the gateway is arm64:

```bash
API_URI=$ECR_REGISTRY/$STACK-api
PORTAL_URI=$ECR_REGISTRY/$STACK-portal
VPN_URI=$ECR_REGISTRY/$STACK-vpn-daemon
ALB=$(aws cloudformation describe-stacks --region "$AWS_REGION" --stack-name "$STACK" \
  --query "Stacks[0].Outputs[?OutputKey=='AlbDnsName'].OutputValue" --output text)
aws ecr get-login-password --region "$AWS_REGION" | docker login --username AWS --password-stdin "$ECR_REGISTRY"

docker buildx build --platform linux/amd64 -f Sobree/api/Dockerfile \
  -t "$API_URI:latest" --push .

scripts/package-agent.sh --version 2.0.0 --out dist/agent-packages
mkdir -p Rain/portal/public/downloads
cp dist/agent-packages/mango-agent-setup-2.0.0.exe Rain/portal/public/downloads/

docker buildx build --platform linux/amd64 -f Rain/portal/Dockerfile \
  --build-arg VITE_API_URL="http://$ALB" \
  -t "$PORTAL_URI:latest" --push .

docker buildx build --platform linux/arm64 -f Sobree/vpn-daemon/Dockerfile \
  -t "$VPN_URI:latest" --push .
```

`VITE_API_URL` takes the ALB origin only, with no `/api` suffix. Use `https://` if you set `CertificateArn`.

The portal image serves `/downloads/` from its `public/downloads/` folder, so the installer must be in place before the portal build. The copy step above does that. For each new agent version, copy the new installer and rebuild and push the portal image.

**Checkpoint:** The three repositories each list a `latest` image.

## C2.5 Start the WireGuard gateway

Open a shell on the gateway through Session Manager. The template does not open SSH:

```bash
GATEWAY_ID=$(aws cloudformation describe-stacks --region "$AWS_REGION" --stack-name "$STACK" \
  --query "Stacks[0].Outputs[?OutputKey=='WireGuardGatewayInstanceId'].OutputValue" --output text)
aws ssm start-session --region "$AWS_REGION" --target "$GATEWAY_ID"
```

On the gateway, generate the keypair. Keep the private key in a file with restricted permissions:

```bash
umask 077
wg genkey > /tmp/wg.key
wg pubkey < /tmp/wg.key
```

The last command prints the **public key**. Keep it for the next step.

Store the private key in `WireGuardKeySecret`, then shred the temporary files. The gateway instance role can write only to that secret. Set `AWS_REGION` to the stack Region and `WG_SECRET_ARN` to the `WireGuardKeySecretArn` output shown in C2.2; the quoted placeholder below is literal text until you replace it:

```bash
export AWS_REGION=ap-southeast-1
WG_SECRET_ARN='paste the WireGuardKeySecretArn output here'
jq -Rn --arg k "$(cat /tmp/wg.key)" '{privateKey:$k}' > /tmp/wg-secret.json
aws secretsmanager put-secret-value --region "$AWS_REGION" \
  --secret-id "$WG_SECRET_ARN" --secret-string file:///tmp/wg-secret.json
shred -u /tmp/wg.key /tmp/wg-secret.json
```

Start the daemon. The script pulls the `vpn-daemon` image, loads the secrets into tmpfs, and starts the container:

```bash
sudo /opt/mango-gateway/start-daemon.sh
sudo docker exec mango-vpn-daemon wg show
```

`wg show` lists `wg0` with the public key you generated. Next, on your admin machine, put that public key into `WgServerPublicKey` in `parameters.json`, and update the stack with `--use-previous-template`:

```bash
aws cloudformation update-stack --region <AWS_REGION> --stack-name mango-vpn-prod \
  --use-previous-template --parameters file://deploy/aws-managed/parameters.json \
  --capabilities CAPABILITY_IAM
aws cloudformation wait stack-update-complete --region <AWS_REGION> --stack-name mango-vpn-prod
```

**Checkpoint:** `wg show` lists `wg0`, and the stack has the public key in `WgServerPublicKey`. Do this before you scale the API.

## C2.6 Start the API, seed the admin, start the portal

Scale the API to one task. Its container runs database migrations on start:

```bash
CLUSTER=$(aws cloudformation describe-stacks --region "$AWS_REGION" --stack-name "$STACK" \
  --query "Stacks[0].Outputs[?OutputKey=='EcsClusterName'].OutputValue" --output text)
API_SVC=$(aws cloudformation describe-stacks --region "$AWS_REGION" --stack-name "$STACK" \
  --query "Stacks[0].Outputs[?OutputKey=='ApiServiceName'].OutputValue" --output text)
PORTAL_SVC=$(aws cloudformation describe-stacks --region "$AWS_REGION" --stack-name "$STACK" \
  --query "Stacks[0].Outputs[?OutputKey=='PortalServiceName'].OutputValue" --output text)
aws ecs update-service --region "$AWS_REGION" --cluster "$CLUSTER" --service "$API_SVC" --desired-count 1
aws ecs wait services-stable --region "$AWS_REGION" --cluster "$CLUSTER" --services "$API_SVC"
curl --fail "http://$ALB/health"
```

Seed the first admin with a one-off Fargate task. This keeps the password out of shell history and matches the command in the AWS deployment reference:

```bash
read -rs -p "Admin password (12+ characters): " SEED_PASSWORD; echo
read -r -p "Admin username: " SEED_USERNAME

SUBNETS=$(for L in PrivateSubnetA PrivateSubnetB; do aws cloudformation describe-stack-resource --region "$AWS_REGION" \
  --stack-name "$STACK" --logical-resource-id "$L" --query StackResourceDetail.PhysicalResourceId --output text; done | paste -sd, -)
SG=$(aws cloudformation describe-stack-resource --region "$AWS_REGION" \
  --stack-name "$STACK" --logical-resource-id EcsApiSecurityGroup --query StackResourceDetail.PhysicalResourceId --output text)

umask 077
jq -n --arg u "$SEED_USERNAME" --arg p "$SEED_PASSWORD" '{
  containerOverrides: [{
    name: "api",
    command: ["node", "Rain/admin/dist/seed.js"],
    environment: [
      {name: "SEED_ADMIN_USERNAME", value: $u},
      {name: "SEED_ADMIN_PASSWORD", value: $p}
    ]
  }]
}' > /tmp/seed-overrides.json

aws ecs run-task --region "$AWS_REGION" --cluster "$CLUSTER" \
  --task-definition "$STACK-api" --launch-type FARGATE \
  --network-configuration "awsvpcConfiguration={subnets=[$SUBNETS],securityGroups=[$SG],assignPublicIp=DISABLED}" \
  --overrides file:///tmp/seed-overrides.json

shred -u /tmp/seed-overrides.json
unset SEED_PASSWORD SEED_USERNAME
```

Check the one-off task's exit code and logs in `/ecs/<stack>/api` before proceeding. Then start the portal:

```bash
aws ecs update-service --region "$AWS_REGION" --cluster "$CLUSTER" --service "$PORTAL_SVC" --desired-count 1
aws ecs wait services-stable --region "$AWS_REGION" --cluster "$CLUSTER" --services "$PORTAL_SVC"
```

**Checkpoint:** `curl` returns a healthy response from the API, the seed task exits successfully, and the portal loads at the ALB DNS name from the `AlbDnsName` output. Store the admin password safely.

## C2.7 Connect and verify

1. Open the `AlbDnsName` output over HTTP (or HTTPS if you configured a certificate) from the IP range you allowed in `AllowedWebCidr`.
2. Sign in as the seeded admin and finish TOTP enrollment.
3. On your Windows PC, install the agent from the portal's `/downloads/` folder (as in C1.5, with the ALB's HTTPS origin on the API URL page). Click **Pair Agent (One Click)**, approve the request, and click **Connect VPN**. The agent receives a one-time connect ticket.
4. On the gateway, confirm the peer appears:

   ```bash
   sudo docker exec mango-vpn-daemon wg show
   sudo docker exec mango-vpn-daemon nft list table inet mango_vpn
   ```

The gateway shows the peer and its allowed IP. A real tunnel exists only when the agent is running on your laptop and the WireGuard handshake completes.

## C2.8 Costs and cleanup

The stack bills for the NAT gateway, the ALB, the gateway instance and its Elastic IP, RDS, ECS tasks, ECR storage, and Secrets Manager. Check current prices in the AWS Pricing Calculator.

To tear the stack down, follow [Cleanup and Stack Deletion](../deploy/aws-managed.md#cleanup-and-stack-deletion) in the README. The order matters: scale the services to zero, delete the ECR images (the template does not set `EmptyOnDelete`), then delete the stack. RDS keeps a final snapshot.
