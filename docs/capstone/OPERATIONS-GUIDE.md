# MANGO VPN — Operations Guide (English & ภาษาไทย)

> **Audience**: Company End-Users (Windows 10/11) and IT Administrators  
> **Related Docs**: [`README.md`](../../README.md) · [`TRACEABILITY-MATRIX.md`](./TRACEABILITY-MATRIX.md) · [`GLOSSARY.md`](../../GLOSSARY.md) · [`infra/README.md`](../../infra/README.md) · [`apps/companion/README.md`](../../apps/companion/README.md)

---

## Part 1 — End-User Guide (Windows 10/11) / คู่มือผู้ใช้งาน

### 1.1 Onboarding & Installing the Windows VPN Client / การติดตั้งโปรแกรมและเริ่มใช้งาน

**English:**
1. Open the **Companion Portal** in your browser:
   - Phase 1 (Local): `http://portal.mango.localhost:8080`
   - Phase 2 (GNS3 Lab): `https://portal.mango.local` *(import the lab Root CA first via `lab/windows/Install-MangoVpnLab.ps1`)*
   - Phase 3 (AWS Production): `https://portal.<company-domain>`
2. Sign in with your company account (OIDC + TOTP MFA, or your company SSO provider such as **Microsoft Entra ID** when enabled).
   - **First-time TOTP MFA enrollment**: Scan the displayed QR code with **Microsoft Authenticator** or **Google Authenticator**, then enter the 6-digit code to activate MFA.
   - **Unprovisioned SSO notice**: If your account is new and not yet synced to NetBird, the **Companion Portal** safely shows an onboarding notice; contact IT Support to finish provisioning.
3. Navigate to the **Setup Guide** tab and click **Download Windows VPN Client** to download `mango-vpn-setup.exe` — the Mango-branded Windows **`VPN Client`** (`BSD-3-Clause`, built with native `TH` / `EN` UI and pre-configured Management URL).
   - **Test-drive / lab Windows SmartScreen note**: On unsigned test-drive builds, verify the installer checksum against `/downloads/SHA256SUMS.txt` (`Get-FileHash .\mango-vpn-setup.exe -Algorithm SHA256`), then click **More info → Run anyway** if Windows SmartScreen prompts.

**ภาษาไทย:**
1. เปิดเว็บ **Companion Portal** บนเบราว์เซอร์ (รองรับทั้งภาษาไทย `TH` / อังกฤษ `EN` และโหมดสว่าง/มืด):
   - Phase 1 (Local): `http://portal.mango.localhost:8080`
   - Phase 2 (GNS3 Lab): `https://portal.mango.local` *(ติดตั้ง Root CA ก่อนด้วย `lab/windows/Install-MangoVpnLab.ps1`)*
   - Phase 3 (AWS Production): `https://portal.<company-domain>`
2. กดเข้าสู่ระบบด้วยบัญชีบริษัท (OIDC + TOTP MFA หรือปุ่ม SSO องค์กร เช่น **Microsoft Entra ID**)
   - **กรณีล็อกอินครั้งแรก**: สแกน QR Code ด้วยแอป **Microsoft Authenticator** หรือ **Google Authenticator** แล้วกรอกรหัส 6 หลักเพื่อเปิดใช้งาน TOTP MFA
   - **กรณีขึ้นข้อความรอบัญชีซิงก์**: หากเพิ่งใช้ SSO ครั้งแรกและยังไม่มีสิทธิ์ในระบบ หน้าเว็บจะแสดงข้อความแนะนำอย่างปลอดภัย กรุณาแจ้งฝ่าย IT เพื่ออนุมัติบัญชี
3. ไปที่เมนู **ติดตั้งโปรแกรม** แล้วกดปุ่ม **ดาวน์โหลด Windows VPN Client** เพื่อดาวน์โหลดไฟล์ `mango-vpn-setup.exe` (**MANGO VPN Client** รองรับเมนูภาษาไทย `TH` / อังกฤษ `EN` และตั้งค่า URL เซิร์ฟเวอร์ให้อัตโนมัติ)
   - **หมายเหตุสำหรับเครื่องทดสอบ (Windows SmartScreen)**: หากเป็นตัวติดตั้งโหมดทดสอบที่ยังไม่ได้ฝังใบรับรอง Code Signing ให้ตรวจค่า SHA-256 เทียบกับ `/downloads/SHA256SUMS.txt` (`Get-FileHash .\mango-vpn-setup.exe -Algorithm SHA256`) แล้วกด **More info → Run anyway** บนหน้าต่าง SmartScreen เพื่อเริ่มติดตั้ง

---

### 1.2 Connecting, Multi-Device Static `VPN Peer` IP & `VPN Session` History / การเชื่อมต่อ VPN และดูประวัติ

**English:**
1. Open the **MANGO VPN Client** icon in the Windows bottom-right **System Tray** (supports `TH` / `EN` menus) and click **Connect** *(the VPN tunnel toggle lives in the desktop `VPN Client`, not in the web browser)*.
2. Complete the browser OIDC + 6-digit TOTP MFA prompt. Once connected, your Windows **`Device`** receives a persistent static **`VPN Peer`** IP (`100.64.x.x`) that remains bound to that `Device` across reconnects (multiple `Devices` per user are supported).
3. In the **Companion Portal**:
   - **Overview / Devices**: Verify `Portal Online`, view all your registered Windows `Devices`, and click the copy icon to copy your static `VPN Peer` IP.
   - **VPN Session History**: Search by `Device` name or `VPN Peer` IP, filter by status (`Active`, `Disconnected`, `Expired`), or click **Export CSV** (UTF-8 BOM compatible with Thai Excel).

**ภาษาไทย:**
1. เปิดแอป **MANGO VPN Client** ที่ไอคอนมุมขวาล่าง (**System Tray**) ของ Windows (เลือกเปลี่ยนภาษา `TH` / `EN` ได้ในแอป) แล้วกด **Connect** *(ปุ่มเปิด/ปิดอุโมงค์ VPN อยู่ในแอป Windows `VPN Client` ไม่ได้กดบนหน้าเว็บ)*
2. ยืนยันตัวตนผ่านหน้าเว็บและกรอกรหัส TOTP 6 หลัก เมื่อเชื่อมต่อสำเร็จ เครื่อง **`Device`** ของคุณจะได้รับ **Static `VPN Peer` IP** (`100.64.x.x`) ประจำเครื่องเดิมทุกครั้งที่เชื่อมต่อใหม่ (หนึ่งผู้ใช้ลงทะเบียนได้หลายเครื่อง)
3. บนหน้าเว็บ **Companion Portal**:
   - **ภาพรวม / Device ของฉัน**: ตรวจสอบสถานะ `Portal ออนไลน์`, ดูรายการ `Device` ที่เชื่อมต่อ และกดปุ่มคัดลอก `VPN Peer` IP ได้ทันที
   - **ประวัติของฉัน (`VPN Session`)**: ค้นหาตามชื่อเครื่องหรือ IP, กรองตามสถานะ (`กำลังเชื่อมต่อ`, `ตัดการเชื่อมต่อ`, `หมดอายุ`) และกด **ส่งออก CSV** (รองรับภาษาไทยบน Microsoft Excel)

---

### 1.3 Handling 8-Hour MFA Expiry (`login_expired`) & `Posture Check` Updates / การแก้ปัญหา Session หมดอายุและการอัปเดตโปรแกรม

**English:**
- **8-Hour MFA Session Expiration (`login_expired`)**: Every 8 hours, your VPN session requires fresh MFA verification. When the **Companion Portal** displays the **Re-Authentication Required** banner:
  1. Open the **MANGO VPN Client** in the System Tray.
  2. Click **Disconnect** (if still shown) and click **Connect** again.
  3. Complete the OIDC + 6-digit TOTP MFA sign-in. Your `Device` resumes with the same static `VPN Peer` IP and opens a new `VPN Session`.
- **`Posture Check` Outdated Client Warning**: If the **Companion Portal** displays the **Windows VPN Client Update Required** banner (e.g., `v0.32.1 < v0.35.0`), click **Download latest client** (`mango-vpn-setup.exe`), install the update, and reconnect so private network access is restored.

**ภาษาไทย:**
- **กรณี Session ครบ 8 ชั่วโมง (`login_expired` — ต้องยืนยัน MFA ใหม่)**: เมื่อหน้า **Companion Portal** แสดงแบนเนอร์แจ้งเตือนให้ยืนยันตัวตนใหม่:
  1. เปิดแอป **MANGO VPN Client** ที่มุมขวาล่าง (System Tray)
  2. กด **Disconnect** แล้วกด **Connect** ใหม่อีกครั้ง
  3. ล็อกอินและกรอกรหัส TOTP 6 หลัก เครื่องของคุณจะกลับมาออนไลน์ด้วย `VPN Peer` IP เดิมทันที
- **กรณีขึ้นแบนเนอร์ `Posture Check` (เวอร์ชันโปรแกรมเก่ากว่าเกณฑ์)**: กดปุ่ม **ดาวน์โหลดเวอร์ชันล่าสุด** (`mango-vpn-setup.exe`) จากแบนเนอร์หรือในตาราง `Device` เพื่อติดตั้งตัวอัปเดตแล้วเชื่อมต่อใหม่ เพื่อให้เข้าถึงเครือข่ายภายในบริษัทได้ตามปกติ

---

## Part 2 — IT Admin Operations Guide / คู่มือผู้ดูแลระบบ (IT Admin)

> **Cross-OS Note (Windows ↔ Linux)**: All `infra/scripts/*.sh` commands below can be run natively on Linux/macOS or on **Windows Docker Desktop** via:
> ```powershell
> docker compose -f infra/docker-compose.yml --profile tools run --rm infra-tools ./scripts/<script>.sh <args>
> ```

### 2.1 User & Role Management / การจัดการผู้ใช้และสิทธิ์

- Open the Mango-branded **Admin Dashboard** (`https://admin.<domain>`, or click **Open Admin Dashboard** in the **Companion Portal** sidebar; per `ADR-0006`, `mango-dashboard` also links its `AGPL-3.0` Corresponding Source archive at `/downloads/mango-dashboard-source.tar.gz` and serves `/downloads/mango-vpn-setup.exe` + `/downloads/SHA256SUMS.txt`).
- Assign users to the **`Admin`** group (full access to `10.10.0.0/16` + Admin Dashboard + `Companion Portal` org-wide views and **`Audit Event`** tab) or **`User`** group (restricted to `10.10.20.0/24` TCP `80/443`).
- Non-user infrastructure **`Routing Peers`** enroll via Setup Key into group **`MANGO-Routers`** and are automatically excluded from `vpn_sessions` and `Companion Portal` `Device` views.

### 2.2 Lost-Device MFA Reset / การรีเซ็ต MFA กรณีเครื่องหาย

**English & ภาษาไทย:**
When a user loses their authenticator device, reset their TOTP MFA secret so they are prompted to scan a new QR code on next sign-in:

```bash
./infra/scripts/bootstrap-auth.sh --reset-mfa alice@company.local
```

### 2.3 Device Revocation, User Blocking & `Audit Event` Review / การเพิกถอนสิทธิ์เครื่องและตรวจประวัติ Audit

1. In **Admin Dashboard** → **Peers** (or **Users**), disable/delete the compromised `Device` or block the user account.
2. Tunnel traffic is terminated immediately; within 30 seconds the standalone poller (`npm run poller`) closes the open `vpn_sessions` row with `status = 'disconnected'`.
3. Verify the administrative trail in **Companion Portal** → **Audit Events** tab (strictly `Admin`-only; non-`Admin` requests to `GET /api/companion/audit-events` receive HTTP `403 Forbidden`).

### 2.4 `VPN Policy` & `Posture Check` Updates / การปรับนโยบายเครือข่ายและเวอร์ชันขั้นต่ำ

- **Seed / verify baseline policies and `nb_version_check` Posture Check**:
  ```bash
  ./infra/scripts/seed-policies.sh
  ./infra/scripts/verify-policies.sh
  ```
- **Live minimum-version bump**: Update `nb_version_check.min_version` inside **Admin Dashboard** → **Posture Checks**. **Companion Portal** reads `GET /api/posture-checks` live (selecting the highest `min_version`, falling back to `MIN_WINDOWS_CLIENT_VERSION=0.35.0`) so updated requirements appear immediately without restarting containers.

### 2.5 Backups & Restore / การสำรองและกู้คืนข้อมูล

Create timestamped `.tar.gz` archives containing the `mango_companion` PostgreSQL dump, NetBird SQLite volume (`store.db` + `idp.db`), and `SHA256SUMS` manifest (never committed to git):

```bash
# Dry-run & real backup (keep last 14 snapshots)
./infra/scripts/backup-data.sh --dry-run
./infra/scripts/backup-data.sh --keep 14

# Verify & restore from a backup archive
./infra/scripts/restore-data.sh --dry-run infra/backups/mango-vpn-<timestamp>.tar.gz
./infra/scripts/restore-data.sh --yes infra/backups/mango-vpn-<timestamp>.tar.gz
```

### 2.6 Corporate OIDC SSO Cutover (Dex ↔ Microsoft Entra ID) / การสลับไปใช้ SSO องค์กร

MANGO VPN supports zero-code cutover from embedded Dex + TOTP to external corporate OIDC SSO (`localAuthDisabled: true`) and clean rollback:

```bash
# Preview and apply external OIDC / Entra ID cutover
./infra/scripts/configure-sso-cutover.sh --mode external --dry-run
./infra/scripts/configure-sso-cutover.sh --mode external --register-idp

# Roll back to embedded Dex + TOTP if needed
./infra/scripts/configure-sso-cutover.sh --mode dex
```

> **Lockout Guard / การป้องกันล็อกเอาต์แอดมิน**: When `NETBIRD_API_TOKEN` is set, `--mode external` requires `--register-idp` (recommended, verifies/registers the external IdP in NetBird) or `--allow-unverified-idp`; otherwise the script exits safely to prevent admin lockout. *(หากกำหนด `NETBIRD_API_TOKEN` ไว้ ต้องระบุ `--register-idp` หรือ `--allow-unverified-idp` ควบคู่กับ `--mode external` เพื่อป้องกันไม่ให้แอดมินถูกล็อกออกจากระบบ)*

Set `AUTH_PROVIDER_LABEL="Microsoft Entra ID"` in `infra/.env` so the **Companion Portal** sign-in button automatically displays the corporate SSO brand label.

### 2.7 Pre-Demo Verification & Post-Demo AWS Cost-Clean Teardown / การทดสอบก่อนเดโมและลบทรัพยากร AWS

1. **Demo seeding & full-stack smoke verification**:
   ```bash
   ./infra/scripts/demo-seed.sh
   ./infra/scripts/smoke-e2e.sh
   ```
2. **Deep health check**: Verify `GET /api/companion/health` returns HTTP `200` (`status: "ok"`) with PostgreSQL and NetBird readiness confirmed (zero leaked secrets or `DATABASE_URL`).
3. **Post-demo AWS teardown with mandatory backup & `$0` orphaned-resource audit**:
   ```bash
   # Preview teardown plan first
   ./infra/scripts/teardown-aws.sh --dry-run

   # Execute backup-verified terraform destroy + EC2/EBS/EIP/NAT cost-guard audit
   # --backup-mode supports: aws-snapshot (default) | local | skip
   # Add --auto-approve to skip Terraform's interactive confirmation prompt
   ./infra/scripts/teardown-aws.sh --confirm-destroy --backup-mode aws-snapshot
   ```
