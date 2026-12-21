# MANGO VPN Phase 3 AWS Terraform

This stack provisions the Phase 3 AWS foundation described by ADR-0005:

* One VPC (`10.10.0.0/16`) with a public Control-Plane subnet (`10.10.1.0/24`).
* Private Web/App (`10.10.20.0/24`) and Corporate (`10.10.10.0/24`) subnets.
  These CIDRs deliberately match `infra/scripts/seed-policies.sh`.
* A public Ubuntu 24.04 Control-Plane EC2 named `NetBird-Server`, an EIP,
  encrypted root storage, and a separate encrypted persistent EBS volume at
  `/var/lib/mango-vpn` for Docker data. The user-data resolves the data volume
  on Nitro instances by its NVMe by-id path (falling back to `/dev/xvdf` and a
  dynamic `lsblk` scan), so the volume is formatted and mounted on first boot.
* A Data Lifecycle Manager policy (`enable_ebs_snapshots = true`) that takes a
  daily snapshot of the Control-Plane data volume and retains
  `ebs_snapshot_retention_days` copies.
* A private, headless Ubuntu 24.04 `Routing Peer` named
  `MANGO-Routing-Peer`. It has `source_dest_check = false`, no public IP, and
  no public security-group ingress.
* Optional private Web/App and Corporate HTTP verification targets. They have
  no public IP and accept traffic only from the Routing Peer security group.

The Control-Plane security group exposes only HTTP 80, HTTPS 443, and NetBird
STUN UDP 3478 publicly. SSH is added only when `admin_ssh_cidr_blocks` is
non-empty. Prefer AWS Systems Manager Session Manager (`enable_ssm = true`)
instead of opening SSH.

## Prerequisites

* AWS credentials allowed to create VPC, EC2, EBS, EIP, IAM, and security-group
  resources in the selected region.
* Docker, for the reproducible Terraform commands below, or Terraform 1.6+.
* An existing EC2 key pair only if emergency SSH access is required. No private
  key belongs in this repository.
* DNS names for the NetBird Admin Dashboard and Companion Portal. This stack
  does not create DNS records or issue certificates.
* For automatic Routing Peer enrollment, create an SSM `SecureString`
  containing the MANGO-Routers Setup Key. Pass only its parameter name as
  `routing_peer_setup_key_ssm_parameter_name`. The value is fetched at boot and
  is not hardcoded in Terraform.

## Provision

```bash
cp infra/aws/terraform.tfvars.example infra/aws/terraform.tfvars
# Edit terraform.tfvars with the region and optional SSM parameter name.

docker run --rm -v "$PWD:/workspace" -w /workspace hashicorp/terraform:1.10 -chdir=infra/aws init
docker run --rm -v "$PWD:/workspace" -w /workspace hashicorp/terraform:1.10 -chdir=infra/aws plan
docker run --rm -v "$PWD:/workspace" -w /workspace hashicorp/terraform:1.10 -chdir=infra/aws apply
```

Use the `control_plane_public_ip` output for `admin` and `portal` DNS A
records. Connect to the Control-Plane EC2 with Session Manager and deploy the
reviewed, unmodified upstream images from `infra/docker-compose.yml` plus
`infra/docker-compose.tls.yml`. Do not clone, vendor, or modify NetBird server
or dashboard source code. Configure the TLS overlay for real hostnames and
complete ACME HTTP-01 validation on port 80.

The private Routing Peer uses the NAT Gateway by default for Ubuntu package
installation and NetBird control-plane/relay egress. It still has zero public
WireGuard or HTTP ingress. The Control-Plane private SG reference allows the
Routing Peer to use the private VPC path. If `enable_nat_gateway = false`,
provide an equivalent private egress path before boot enrollment. NAT Gateway
is enabled by default for reliable first boot, but should be destroyed for
idle Phase 4 labs to avoid hourly and data-processing charges.

## IAM, scheduled backups, and public-IPv4 cost

IAM is split for least privilege:

* `ec2_base` role and instance profile carry only
  `AmazonSSMManagedInstanceCore` and are attached to the Control-Plane and the
  private verification targets, which never read the Setup Key.
* `routing_peer` role and instance profile additionally carry the single
  `ssm:GetParameter` permission for the `MANGO-Routers` Setup Key parameter and
  are attached only to the private Routing Peer.

With `enable_ssm = false` neither instance profile is created.

`enable_ebs_snapshots = true` (default) creates a Data Lifecycle Manager policy
that snapshots the Control-Plane data volume daily at 03:00 and retains
`ebs_snapshot_retention_days` (default 7) snapshots. The policy copies the
source volume tags, so the snapshots carry the `Project`, `ManagedBy`, and
`Environment` tags plus a dedicated `Backup=<project>-data` tag that the
cost-guard audit and any snapshot-based backup step can match. Each retained
snapshot bills for the GB it stores, so set `enable_ebs_snapshots = false` when
no backups are wanted and keep the retention window small.

The Control-Plane Elastic IP owns the single public IPv4 address for the
instance. Public IPv4 addresses, including allocated Elastic IPs, bill an hourly
charge whether or not they are attached to a running instance, so destroy the
stack (`teardown-aws.sh`) when the demo ends to return to a $0 footprint.

## Control-Plane-Only / Hybrid Mode (Off-AWS Routing Peer)

When running a cost-minimized PoC or hybrid lab where the `Routing Peer` and
private subnets (`10.10.20.0/24` Web/App and `10.10.10.0/24` Corporate) run
off-AWS (for example, on local QEMU VMs or an on-premises Linux host), set the
following flags in `infra/aws/terraform.tfvars`:

```hcl
enable_routing_peer    = false
enable_nat_gateway     = false
enable_private_targets = false
```

Terraform then provisions **only** the `NetBird-Server` Control-Plane EC2, its
Elastic IP, encrypted EBS data volume, and optional DLM snapshot policy—avoiding
NAT Gateway hourly/data-processing charges and extra EC2 instances while keeping
all `seed-policies.sh` subnet CIDRs and `#124` `VPN Policy` checks compatible
once your off-AWS `Routing Peer` enrolls with the `MANGO-Routers` Setup Key.

## Updating an Existing Control-Plane EC2 Deployment

When new `Admin Dashboard`, `Companion Portal`, Nginx, or `theme/` commits merge
to `main`, update the running Control-Plane EC2 without restarting
`netbird-server` or `postgres` (preserving active WireGuard tunnels and
`vpn_sessions` data):

```bash
cd /home/ubuntu/Mango_VPN_Trainee

# 1. Take a pre-update backup of netbird_data and postgres_data
BACKUP_DIR=/home/ubuntu/backups ./infra/scripts/backup-data.sh --no-quiesce

# 2. Pull the latest release from main
git fetch origin main && git pull --ff-only origin main

# 3. Rebuild and recreate only the web/companion/proxy containers
docker compose -f infra/docker-compose.yml -f infra/docker-compose.prod.yml \
  --profile companion up -d --build --no-deps dashboard companion companion-poller nginx

# 4. Export the AGPLv3 Corresponding Source archive to infra/downloads/
mkdir -p infra/downloads
docker cp mango-vpn-local-dashboard-1:/usr/share/nginx/html/mango-dashboard-source.tar.gz \
  infra/downloads/mango-dashboard-source.tar.gz
```

To serve the Mango-branded Windows `VPN Client` installer (`mango-vpn-setup.exe`)
from the Control-Plane EC2's `/downloads/` endpoint, cross-compile it on a
developer workstation with your live AWS `ADMIN_PUBLIC_URL` baked in, copy the
generated `mango-vpn-setup.exe`, `netbird-installer.exe`, `SHA256SUMS.txt`, and
`version.json` into `infra/downloads/` on the EC2, and set
`WINDOWS_CLIENT_DOWNLOAD_URL=https://admin.<domain>/downloads/mango-vpn-setup.exe`
in `infra/.env`.

## Teardown and verification

```bash
docker run --rm -v "$PWD:/workspace" -w /workspace hashicorp/terraform:1.10 -chdir=infra/aws destroy
docker run --rm -v "$PWD:/workspace" -w /workspace hashicorp/terraform:1.10 -chdir=infra/aws fmt -recursive
docker run --rm -v "$PWD:/workspace" -w /workspace hashicorp/terraform:1.10 -chdir=infra/aws fmt -check -recursive
docker run --rm -v "$PWD:/workspace" -w /workspace hashicorp/terraform:1.10 -chdir=infra/aws init -backend=false
docker run --rm -v "$PWD:/workspace" -w /workspace hashicorp/terraform:1.10 -chdir=infra/aws validate
```

PowerShell uses `${PWD}` instead of `$PWD`. Remove `infra/aws/.terraform/`
and `infra/aws/.terraform.lock.hcl` after validation when preparing a
source-only change. CI repeats `fmt -check`, `init -backend=false`, and
`validate`. Terraform state, provider caches, `.tfvars`, Setup Keys, passwords,
tokens, and private keys must never be committed.

## AWS Cost-Guard & Post-Demo Teardown Runbook

Use `infra/scripts/teardown-aws.sh` to remove this stack after a capstone or
demo and prove a **$0** billable footprint. It (1) creates a pre-destroy
PostgreSQL/NetBird state backup with `backup-data.sh`, (2) runs
`terraform -chdir=infra/aws destroy`, then (3) audits AWS for leftover EC2
instances (non-terminated), EBS volumes (non-deleted), Elastic IPs (allocated),
and NAT gateways (non-deleted) tagged `Project=<project-name>`,
`ManagedBy=terraform`, and `Environment=<environment>`.

Plan-only preview (CI-safe, no AWS credentials and no `terraform`/`aws`
binaries required; changes nothing):

```bash
./infra/scripts/teardown-aws.sh --help
./infra/scripts/teardown-aws.sh --dry-run
./infra/scripts/teardown-aws.sh --dry-run --skip-backup
```

Real teardown. `--confirm-destroy` is required — the script refuses to act
without `--dry-run` or `--confirm-destroy`. Unless `--skip-backup` is passed it
verifies a fresh, non-empty `mango-vpn-*.tar.gz` archive before destroying:

```bash
./infra/scripts/teardown-aws.sh --confirm-destroy
./infra/scripts/teardown-aws.sh --confirm-destroy --auto-approve
```

Tune with `--region`, `--project-name` (default `mango-vpn`), `--environment`
(default `phase3`), `--backup-dir DIR`, `--skip-backup`, and `--auto-approve`.
The audit prints `COST-GUARD OK: $0 billable leftovers` when clean and exits
non-zero if any billable leftover remains (or if a query could not be
confirmed). Keep these values aligned with `terraform.tfvars` so the destroy and
audit target the same tags.

On Windows, the `infra-tools` container (`docker compose -f
infra/docker-compose.yml --profile tools run --rm infra-tools ...`) runs
`teardown-aws.sh --help` / `--dry-run` identically, but it does **not** ship the
`terraform` or `aws` binaries. Run the real `--confirm-destroy` teardown and the
cost-guard audit from a shell where Terraform 1.6+ and the AWS CLI are
installed and authenticated (or via the Docker Terraform image commands above
plus a host/`aws`-capable shell for the audit).

## Peer Verification (Linux and Windows)

```bash
terraform -chdir=infra/aws output
aws ssm start-session --target "$(terraform -chdir=infra/aws output -raw routing_peer_instance_id)"
```

From the Routing Peer Session Manager shell, verify both private targets:

```bash
curl --fail "http://$(terraform -chdir=infra/aws output -raw webapp_target_private_ip)"
curl --fail "http://$(terraform -chdir=infra/aws output -raw corp_target_private_ip)"
sysctl net.ipv4.ip_forward
```

On Windows, run equivalent Terraform commands in PowerShell or use the Docker
commands above. Confirm that the Routing Peer has no public IP, private target
security groups have no `0.0.0.0/0` ingress, and the Control-Plane EIP responds
only on the documented public ports after DNS/TLS configuration.
