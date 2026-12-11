# MANGO VPN — Infrastructure (`infra/`)

Runs the unmodified **NetBird Self-Hosted** control plane (`netbirdio/netbird-server:0.84.1` + `netbirdio/dashboard:v2.100.0`), **Nginx** reverse proxy (`nginx:1.27-alpine`), **PostgreSQL** (`postgres:16-alpine` for `mango_companion`), and **MANGO Companion Portal** (`--profile companion`) per [ADR-0003](../docs/adr/0003-open-source-vpn-foundation.md), [ADR-0004](../docs/adr/0004-phase2-gns3-lab-architecture.md), and [contracts/netbird-integration.md](../contracts/netbird-integration.md).

> **AGPLv3 Guardrail**: Both NetBird containers run completely unmodified upstream images. Company branding is applied strictly via Nginx `sub_filter` serving `/mango-theme/theme.css` (`MANGO_THEME_DIR=../theme`).

`infra/` supports **two composable modes**:
1. **Mode A — Phase 1 Local HTTP (`*.mango.localhost:8080`)**: Zero-certificate local dev & CI stack (`docker-compose.yml`).
2. **Mode B — Phase 2 GNS3 Lab / Phase 3 HTTPS (`https://*.mango.local`)**: Adds `docker-compose.tls.yml` + `nginx.tls.conf.template` + `netbird/config.tls.yaml` for TLS `:443` (`http2 on;` gRPC + `rels://` Relay), `NODE_EXTRA_CA_CERTS` trust in `companion`, and offline `/downloads/` hosting.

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
2. Uncomment the Phase 2 HTTPS block in `infra/.env`:
   ```dotenv
   MANGO_ADMIN_HOST=admin.mango.local
   MANGO_PORTAL_HOST=portal.mango.local
   MANGO_SERVER_IP=192.168.50.10
   ADMIN_PUBLIC_URL=https://admin.mango.local
   APP_PUBLIC_URL=https://portal.mango.local
   OIDC_ISSUER_URL=https://admin.mango.local/oauth2
   WINDOWS_CLIENT_DOWNLOAD_URL=https://admin.mango.local/downloads/netbird-installer.exe
   ```
3. Launch the stack with the TLS overlay:
   ```bash
   docker compose -f infra/docker-compose.yml -f infra/docker-compose.tls.yml --profile companion up -d --build
   ```
   - **Companion Portal**: `https://portal.mango.local`
   - **Admin Dashboard**: `https://admin.mango.local`
   - **Offline Downloads**: `https://admin.mango.local/downloads/`

---

## 3. One-Time Initial Admin Account & Service PAT

1. Open **Admin Dashboard** (`http://admin.mango.localhost:8080/` in Mode A, or `https://admin.mango.local/` in Mode B), complete the one-time local Admin user setup form, and **sign in once** so NetBird initializes the account record in `store.db`.
2. In **Admin Dashboard**, go to **Team → Users → Service Users** (or **Personal Access Tokens**), create a service token, and set it in `infra/.env`:
   ```dotenv
   NETBIRD_API_TOKEN=<your-service-pat>
   ```

---

## 4. Bootstrap TOTP MFA, `mango-companion` OIDC Client & 8-Hour Peer Session Expiration

Run the idempotent bootstrap script (auto-detects Mode A HTTP vs Mode B HTTPS + `infra/.certs/ca.crt`):

```bash
./infra/scripts/bootstrap-auth.sh
```

To reset a user's lost TOTP authenticator device:

```bash
./infra/scripts/bootstrap-auth.sh --reset-mfa alice@company.local
```

---

## 5. Seed & Verify `VPN Policy`, `MANGO-Routers` (`Routing Peer`), and `nb_version_check`

Seed the baseline groups (`Admin`, `User`, `MANGO-Corp-Network`, `MANGO-Internal-Web`, `MANGO-Routers`), private CIDR resources (`10.10.0.0/16`, `10.10.20.0/24`), `MANGO-Private-Network` Network Router (`peer_groups: [MANGO-Routers]`, `masquerade: true`, `metric: 100`), `nb_version_check` (`>= 0.35.0`), and `VPN Policy` rules:

```bash
# Idempotent seed (safe to re-run)
./infra/scripts/seed-policies.sh

# Optional: also write a MANGO-Routers Setup Key (0600, never printed to logs) for Routing Peer enrollment
./infra/scripts/seed-policies.sh --write-router-setup-key infra/.certs/router-setup-key

# Verify groups, network resources, MANGO-Routers router binding, posture check, and VPN Policies
./infra/scripts/verify-policies.sh
```

---

## 6. Cross-OS Verification on Windows Docker Desktop & Linux (`infra-tools`)

If you are reviewing or testing `infra/` from **Windows** (PowerShell / Command Prompt with Docker Desktop) without native Linux Bash 4, `python3`, or `openssl`, run any `infra/scripts/*.sh` script through the containerized `infra-tools` runner:

```powershell
# Generate Phase 2 internal PKI certificates
docker compose -f infra/docker-compose.yml --profile tools run --rm infra-tools ./scripts/generate-lab-pki.sh

# Bootstrap TOTP MFA, mango-companion OIDC client & 8-hour Peer Session Expiration
docker compose -f infra/docker-compose.yml --profile tools run --rm infra-tools ./scripts/bootstrap-auth.sh

# Seed and verify VPN Policies, MANGO-Routers & Posture Check
docker compose -f infra/docker-compose.yml --profile tools run --rm infra-tools ./scripts/seed-policies.sh
docker compose -f infra/docker-compose.yml --profile tools run --rm infra-tools ./scripts/verify-policies.sh
```
