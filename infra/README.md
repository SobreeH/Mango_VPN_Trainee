# MANGO VPN — Infrastructure (`infra/`)

Runs the unmodified **NetBird Self-Hosted** control plane (`netbirdio/netbird-server:0.84.1`), **Mango-Branded Admin Dashboard** (`mango-vpn-dashboard:local`, built from `infra/dashboard/Dockerfile` pinned to `DASHBOARD_TAG=v2.100.0`), **Nginx** reverse proxy (`nginx:1.27-alpine`), **PostgreSQL** (`postgres:16-alpine` for `mango_companion`), and **MANGO Companion Portal** (`--profile companion`) per [ADR-0003](../docs/adr/0003-open-source-vpn-foundation.md), [ADR-0004](../docs/adr/0004-phase2-gns3-lab-architecture.md), [ADR-0005](../docs/adr/0005-phase3-aws-and-sso-architecture.md), [ADR-0006](../docs/adr/0006-full-surface-mango-branding.md), and [contracts/netbird-integration.md](../contracts/netbird-integration.md).

> **AGPLv3 & BSD-3-Clause Guardrail ([ADR-0006](../docs/adr/0006-full-surface-mango-branding.md))**: `netbird-server` runs as an **unmodified** upstream image (`AGPL-3.0`, zero source vendored in Git). The Mango-branded **Admin Dashboard** (`AGPL-3.0`) builds reproducibly from pinned `netbirdio/dashboard:v2.100.0`, preserves Nginx `sub_filter` injection of `/mango-theme/theme.css` (`MANGO_THEME_DIR=../theme`), and serves the complete Corresponding Source archive at `/downloads/mango-dashboard-source.tar.gz` under **AGPLv3 Section 13**. The Mango Windows **VPN Client** (`mango-vpn-setup.exe`, `BSD-3-Clause`) cross-compiles via `./infra/scripts/build-vpn-client.sh` into `infra/downloads/` alongside `netbird-installer.exe`, `SHA256SUMS.txt`, and `version.json`.

`infra/` supports **three composable modes**:
1. **Mode A — Phase 1 Local HTTP (`*.mango.localhost:8080`)**: Zero-certificate local dev & CI stack (`docker-compose.yml`), including `/downloads/mango-dashboard-source.tar.gz` proxied directly from `dashboard:80`.
2. **Mode B — Phase 2 GNS3 Lab / Phase 3 HTTPS (`https://*.mango.local`)**: Adds `docker-compose.tls.yml` + `nginx.tls.conf.template` + `netbird/config.tls.yaml` for TLS `:443` (`http2 on;` gRPC + `rels://` Relay), `NODE_EXTRA_CA_CERTS` trust in `companion`, and offline `/downloads/` hosting (`mango-vpn-setup.exe`, `netbird-installer.exe`, `mango-root-ca.crt`, `SHA256SUMS.txt`, `version.json`, and `mango-dashboard-source.tar.gz`).
3. **Mode C — Phase 3 AWS production**: Adds `docker-compose.prod.yml` and the Let's Encrypt `nginx.prod.conf.template` for public `portal.<domain>` and `admin.<domain>` over TCP `:443`, ACME HTTP-01 on `:80`, `rels://` Relay, and UDP `:3478` STUN. It keeps `netbird-server` unmodified alongside the Mango-branded `dashboard` image (`ADR-0006`).

---

## 3. Mode C — AWS production HTTPS and STUN

The Terraform stack in [`aws/README.md`](aws/README.md) provisions a public
Control-Plane EC2 with persistent EBS mounted at `/var/lib/mango-vpn`. Create
DNS A records for `admin.<domain>` and `portal.<domain>` first, then copy the
reviewed Compose files and this repository's `infra/.env.example` to that host.
Set the Phase 3 values in `infra/.env` (especially `MANGO_PUBLIC_DOMAIN`,
`ACME_EMAIL`, `ACME_CERT_DIR`, and `ACME_WEBROOT_DIR`). The certificate and
webroot directories should be on the persistent EBS mount.

Provision the certificate without installing packages on the host. The helper
auto-detects the first issuance: with no existing certificate it uses the
HTTP-01 `--standalone` challenge, which binds host TCP `:80`, so run it
**before** the stack is up. Once the certificate exists it uses the HTTP-01
`--webroot` challenge through Nginx and reloads Nginx.

```bash
# 1. First issuance: standalone HTTP-01 on :80 (production stack must be down)
./infra/scripts/provision-acme-tls.sh --staging
# 2. Start the production stack (Nginx now serves :80 and :443)
docker compose -f infra/docker-compose.yml -f infra/docker-compose.prod.yml \
  --profile companion up -d --build
# 3. Renewals: webroot HTTP-01 through the running Nginx + reload
./infra/scripts/provision-acme-tls.sh --renew
```

Remove `--staging` only after DNS and HTTP-01 validation have been verified.
The overlay publishes exactly TCP `80` and `443` (`ports: !override` drops the
Phase 1 host `8080` binding) plus UDP `3478`; AWS security-group rules must
allow exactly those public ports. `NETBIRD_TLS_CONFIG` should point to a
generated NetBird TLS config whose exposed address and OIDC issuer use the
production admin hostname.

> **Host-mount scripts**: `provision-acme-tls.sh`, `backup-data.sh`, and
> `restore-data.sh` use `docker run -v` host mounts and `docker compose exec`,
> so they must run on the Docker host (or the containerized `infra-tools`
> runner with the host Docker socket mounted).

### PostgreSQL and NetBird state backups

`backup-data.sh` creates a timestamped `.tar.gz` under
`MANGO_BACKUP_DIR` (default `infra/backups/`, which is not committed). Each
bundle includes a gzipped `mango_companion` PostgreSQL dump, the NetBird
volume containing `store.db` and `idp.db`, and a `SHA256SUMS` manifest:

```bash
./infra/scripts/backup-data.sh --keep 14
./infra/scripts/backup-data.sh --dry-run
./infra/scripts/restore-data.sh --dry-run infra/backups/mango-vpn-<timestamp>.tar.gz
./infra/scripts/restore-data.sh --yes infra/backups/mango-vpn-<timestamp>.tar.gz
```

The scripts use the local Compose `postgres` service by default. For Amazon
RDS, set `DATABASE_URL` and `MANGO_DATABASE_EXTERNAL=1`; the URL is passed
directly to the short-lived official PostgreSQL image and is never printed.

Both scripts auto-detect the NetBird data volume: with the production overlay or
env (`docker-compose.prod.yml`, `MANGO_PUBLIC_DOMAIN`, `NETBIRD_VOLUME_NAME`,
`MANGO_DATA_ROOT`) they target `mango-vpn-netbird_data`, otherwise the
project-scoped `${COMPOSE_PROJECT_NAME:-mango-vpn-local}_netbird_data`;
`backup-data.sh` fails if the resolved volume does not exist. `backup-data.sh`
briefly stops `netbird-server` around the SQLite volume tar for a consistent
snapshot (opt out with `--no-quiesce`) and guarantees the restart with an `EXIT`
trap. `restore-data.sh` stops the `netbird-server`, `companion`, and
`companion-poller` writers and restarts them from an `EXIT` trap, applies the
PostgreSQL dump with `psql -v ON_ERROR_STOP=1 -1`, and requires `--yes`.
Afterward verify with: `docker compose -f infra/docker-compose.yml ps` and
`docker compose -f infra/docker-compose.yml logs --tail=50 netbird-server postgres`.

### AWS Cost-Guard & Post-Demo Teardown Runbook

After a capstone or demo, remove the Phase 3 AWS stack and confirm a **$0**
billable footprint with `teardown-aws.sh`. It backs up state first, runs
`terraform -chdir=infra/aws destroy`, then audits EC2 instances, EBS volumes,
Elastic IPs, and NAT gateways tagged `Project` / `ManagedBy=terraform` /
`Environment`.

Preview safely — `--dry-run` needs **no AWS credentials** and no
`terraform`/`aws` binaries and never changes cloud state:

```bash
./infra/scripts/teardown-aws.sh --help
./infra/scripts/teardown-aws.sh --dry-run
./infra/scripts/teardown-aws.sh --dry-run --skip-backup
```

Destroy for real. `--confirm-destroy` is mandatory (the script refuses to act
without `--dry-run` or `--confirm-destroy`), and unless `--skip-backup` is
passed a fresh, non-empty `mango-vpn-*.tar.gz` archive is verified in
`MANGO_BACKUP_DIR` (default `infra/backups/`) before anything is destroyed:

```bash
./infra/scripts/teardown-aws.sh --confirm-destroy
./infra/scripts/teardown-aws.sh --confirm-destroy --auto-approve
```

Options: `--region`, `--project-name` (default `mango-vpn`), `--environment`
(default `phase3`), `--backup-dir DIR`, `--skip-backup`, and `--auto-approve`
(passed to `terraform destroy`). The post-destroy audit exits non-zero if any
billable leftovers remain and prints `COST-GUARD OK: $0 billable leftovers`
when clean. Never run this against a live Phase 3 deployment you still need.

---

## Dex + TOTP -> Microsoft Entra ID SSO Cutover & Rollback Runbook

The default profile is embedded Dex with TOTP MFA. It remains the Phase 1/2
and integration-smoke-ci path. The cutover is configuration-only and keeps
`netbird-server` completely unmodified (`ADR-0006`). The helper writes only the ignored,
mode-0600 `infra/netbird/config.generated.yaml` and updates untracked
`infra/.env`. It auto-detects the active Compose files (honoring `COMPOSE_FILE`
or adding `-f docker-compose.prod.yml` for the production overlay/env) and pins
`NETBIRD_CONFIG_FILE`/`NETBIRD_TLS_CONFIG` to the generated config so the
production NetBird data volume is never swapped for the empty local volume.

### 1. Register the external OIDC application

In Microsoft Entra ID, create an App Registration for the tenant and configure
the OIDC issuer as `https://login.microsoftonline.com/<tenant-id>/v2.0`.
Create a confidential client secret and record it only in `infra/.env`. Add
these HTTPS redirect URIs to the Web platform:

```text
https://portal.<domain>/api/auth/callback
https://admin.<domain>/nb-auth
https://admin.<domain>/nb-silent-auth
```

Grant the required `openid`, `profile`, `email`, and `groups` claims/scopes.
Map Entra groups to NetBird Admin/User membership and verify that the NetBird
`VPN Policy` assignments remain least-privilege.

### 2. Pre-cutover verification

Keep embedded Dex running while checking the corporate issuer. Add these
values to the untracked `infra/.env`:

```dotenv
OIDC_ISSUER_URL=https://login.microsoftonline.com/<tenant-id>/v2.0
OIDC_CLIENT_ID=<entra-application-client-id>
OIDC_CLIENT_SECRET=<entra-client-secret>
AUTH_PROVIDER_LABEL=Microsoft Entra ID
```

Render and validate without changing files or restarting containers:

```bash
./infra/scripts/configure-sso-cutover.sh --mode external-oidc --dry-run
./infra/scripts/configure-sso-cutover.sh --mode external-oidc --verify --dry-run
docker compose --env-file infra/.env -f infra/docker-compose.yml \
  --profile companion config -q
```

The helper validates all four external variables and never prints
`OIDC_CLIENT_SECRET`, `NB_AUTH_SECRET`, session secrets, or PATs.

In NetBird v0.84.1 the external provider is a **Management API** resource, not a
config-file block. The rendered `config.sso.yaml.template` keeps the embedded
`issuer: <ADMIN_PUBLIC_URL>/oauth2` and only sets `localAuthDisabled: true`; the
Entra connector is registered via `POST /api/identity-providers`. When
`NETBIRD_API_TOKEN` is set, the helper verifies at least one connector exists
with `GET /api/identity-providers` and refuses to disable local auth (lockout
guard) unless you pass `--register-idp` or `--allow-unverified-idp`.

### 3. Cut over and verify access

Run during a maintenance window after a normal state backup:

```bash
./infra/scripts/backup-data.sh --keep 14
# --register-idp creates the Entra connector via POST /api/identity-providers
# before local auth is disabled (omit it if the connector already exists)
./infra/scripts/configure-sso-cutover.sh --mode external --verify --register-idp
```

Open both `https://portal.<domain>` and `https://admin.<domain>` in private
browser sessions. Verify that an Entra member in the Admin group reaches the
Admin Dashboard and that an ordinary User reaches only the Companion Portal
user experience. Confirm:

- Admin vs User RBAC is correct; unknown users default to least privilege.
- The assigned `VPN Policy` allows only its intended private CIDRs.
- The required `Posture Check` blocks a non-compliant Device and permits a
  compliant Device.
- A representative `Audit Event` is visible to Admin only, while `VPN Session`
  status remains correct for the User.

### 4. Emergency rollback

If the corporate IdP is unavailable, restore embedded Dex + TOTP without
changing the database or deleting Entra configuration:

```bash
./infra/scripts/configure-sso-cutover.sh --mode dex --dry-run
./infra/scripts/configure-sso-cutover.sh --mode dex
```

The rollback renders the embedded-Dex profile, recreates authentication
services, and keeps the same NetBird state volume. Sign in with the local Dex
account and TOTP authenticator, then repeat the RBAC, `VPN Policy`, `Posture
Check`, and `Audit Event` checks above.

---

## 1. Initial Setup (Mode A — Local HTTP Default)

```bash
cp infra/.env.example infra/.env
```

Edit `infra/.env` and replace the placeholder secrets (never commit `infra/.env`):

```bash
openssl rand -base64 32   # -> NB_AUTH_SECRET
openssl rand -hex 32      # -> OIDC_CLIENT_SECRET
openssl rand -hex 32      # -> SESSION_SECRET
```

Start the stack (including `companion` and standalone `companion-poller`):

```bash
docker compose -f infra/docker-compose.yml --profile companion up -d --build
```

- **Companion Portal**: `http://portal.mango.localhost:8080`
- **Admin Dashboard**: `http://admin.mango.localhost:8080`

---

## 2. Mode B — Phase 2 GNS3 Lab HTTPS + Internal PKI (`docker-compose.tls.yml`)

1. Generate the internal Root CA and SAN server certificate in untracked `infra/.certs/` (also stages the public Root CA at `infra/downloads/mango-root-ca.crt` for Windows `Cert:\LocalMachine\Root` import):
   ```bash
   ./infra/scripts/generate-lab-pki.sh
   ```
2. Build and stage the Mango-branded Windows **VPN Client** (`mango-vpn-setup.exe`, compatibility copy `netbird-installer.exe`, `SHA256SUMS.txt`, and `version.json`) in `infra/downloads/`:
   ```bash
   ./infra/scripts/build-vpn-client.sh --dry-run
   ./infra/scripts/build-vpn-client.sh
   ```
   *(Unsigned-first `"Run anyway"` test-drive workflow per [ADR-0006](../docs/adr/0006-full-surface-mango-branding.md): `lab/windows/Install-MangoVpnLab.ps1` verifies `SHA256SUMS.txt` before silent installation and permits unsigned test-drive builds unless `-RequireAuthenticode` is passed; manual browser installers verify `SHA256SUMS.txt` and choose Windows SmartScreen `"More info" -> "Run anyway"`.)*
3. Uncomment the Phase 2 HTTPS block in `infra/.env`:
   ```dotenv
   MANGO_ADMIN_HOST=admin.mango.local
   MANGO_PORTAL_HOST=portal.mango.local
   MANGO_SERVER_IP=192.168.50.10
   ADMIN_PUBLIC_URL=https://admin.mango.local
   APP_PUBLIC_URL=https://portal.mango.local
   OIDC_ISSUER_URL=https://admin.mango.local/oauth2
   WINDOWS_CLIENT_DOWNLOAD_URL=https://admin.mango.local/downloads/mango-vpn-setup.exe
   ```
4. Launch the stack with the TLS overlay:
   ```bash
   docker compose -f infra/docker-compose.yml -f infra/docker-compose.tls.yml --profile companion up -d --build
   ```
   - **Companion Portal**: `https://portal.mango.local`
   - **Admin Dashboard**: `https://admin.mango.local`
   - **AGPLv3 Source Offer**: `https://admin.mango.local/downloads/mango-dashboard-source.tar.gz`
   - **Offline Client Downloads**: `https://admin.mango.local/downloads/mango-vpn-setup.exe` (`SHA256SUMS.txt`, `version.json`)

---

## 4. One-Time Initial Admin Account & Service PAT

1. Open **Admin Dashboard** (`http://admin.mango.localhost:8080/` in Mode A, or `https://admin.mango.local/` in Mode B), complete the one-time local Admin user setup form, and **sign in once** so NetBird initializes the account record in `store.db`.
2. In **Admin Dashboard**, go to **Team → Users → Service Users** (or **Personal Access Tokens**), create a service token, and set it in `infra/.env`:
   ```dotenv
   NETBIRD_API_TOKEN=<your-service-pat>
   ```

---

## 5. Bootstrap TOTP MFA, `mango-companion` OIDC Client & 8-Hour Peer Session Expiration

Run the idempotent bootstrap script (auto-detects Mode A HTTP vs Mode B HTTPS + `infra/.certs/ca.crt`):

```bash
./infra/scripts/bootstrap-auth.sh
```

To reset a user's lost TOTP authenticator device:

```bash
./infra/scripts/bootstrap-auth.sh --reset-mfa alice@company.local
```

---

## 6. Seed & Verify `VPN Policy`, `MANGO-Routers` (`Routing Peer`), and `nb_version_check`

Seed the baseline groups (`Admin`, `User`, `MANGO-Corp-Network`, `MANGO-Internal-Web`, `MANGO-Routers`), private CIDR resources (`10.10.0.0/16`, `10.10.20.0/24`), `MANGO-Private-Network` Network Router (`peer_groups: [MANGO-Routers]`, `masquerade: true`, `metric: 100`), `nb_version_check` (`>= 0.35.0`), and `VPN Policy` rules:

```bash
# Idempotent seed (safe to re-run)
./infra/scripts/seed-policies.sh

# Optional: also write a MANGO-Routers Setup Key (0600, never printed to logs) for Routing Peer enrollment
./infra/scripts/seed-policies.sh --write-router-setup-key infra/.certs/router-setup-key

# Verify groups, network resources, MANGO-Routers router binding, posture check, and VPN Policies
./infra/scripts/verify-policies.sh
```

For a repeatable evaluator/demo setup, `demo-seed.sh` orchestrates the seed
and verification steps without duplicating NetBird API calls. It supports
HTTP, Phase 2 internal-PKI HTTPS, and Phase 3 public HTTPS through the existing
environment variables (including `MANGO_PROXY_CONNECT_HOST`):

```bash
./infra/scripts/demo-seed.sh --mode http
./infra/scripts/demo-seed.sh --mode internal-pki
./infra/scripts/demo-seed.sh --dry-run
```

Run the non-destructive end-to-end smoke checks against a running stack. The
output is a Markdown table suitable for a PR Peer Verification or capstone
evidence comment, verifying Companion health, `/mango-theme/theme.css` live
injection, the AGPLv3 Section 13 Corresponding Source archive
(`/downloads/mango-dashboard-source.tar.gz`), CSP/security headers, OIDC
discovery, and API auth boundaries. Authenticated policy, Posture Check, Audit
Event, and Routing Peer checks run only when `NETBIRD_API_TOKEN` is present; the
token is never printed.

```bash
./infra/scripts/smoke-e2e.sh --mode http
./infra/scripts/smoke-e2e.sh --mode internal-pki
./infra/scripts/smoke-e2e.sh --mode public-https
./infra/scripts/smoke-e2e.sh --dry-run
```

---

## 7. Cross-OS Verification on Windows Docker Desktop & Linux (`infra-tools`)

If you are reviewing or testing `infra/` from **Windows** (PowerShell / Command Prompt with Docker Desktop) without native Linux Bash 4, `python3`, or `openssl`, run any `infra/scripts/*.sh` script through the containerized `infra-tools` runner:

```powershell
# Generate Phase 2 internal PKI certificates
docker compose -f infra/docker-compose.yml --profile tools run --rm infra-tools ./scripts/generate-lab-pki.sh

# Bootstrap TOTP MFA, mango-companion OIDC client & 8-hour Peer Session Expiration
docker compose -f infra/docker-compose.yml --profile tools run --rm infra-tools ./scripts/bootstrap-auth.sh

# Seed and verify VPN Policies, MANGO-Routers & Posture Check
docker compose -f infra/docker-compose.yml --profile tools run --rm infra-tools ./scripts/seed-policies.sh
docker compose -f infra/docker-compose.yml --profile tools run --rm infra-tools ./scripts/verify-policies.sh

# Seed and verify the complete demo baseline
docker compose -f infra/docker-compose.yml --profile tools run --rm infra-tools ./scripts/demo-seed.sh --mode http

# Run the end-to-end smoke table
docker compose -f infra/docker-compose.yml --profile tools run --rm infra-tools ./scripts/smoke-e2e.sh --mode http
```

The same `docker compose -f infra/docker-compose.yml --profile tools run
--rm infra-tools ...` commands work from a Linux host. For Phase 2, provide
`MANGO_CA_CERT` and the HTTPS `ADMIN_PUBLIC_URL`/`APP_PUBLIC_URL`; for Phase 3,
use the public HTTPS URLs and the system/public CA. Keep `NETBIRD_API_TOKEN`
in the untracked `infra/.env` only.
