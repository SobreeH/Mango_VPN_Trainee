> 🌐 **Language / ภาษา**: [🇬🇧 English](../../en/tutorial/04-testing-playbook.md) | **🇹🇭 ภาษาไทย**

> 🏠 [สารบัญคู่มือ](README.md) › [00 ภาพรวมและการเตรียมระบบ](00-overview-and-setup.md) › [01 Track A](01-track-a-local-dev.md) · [03 Track C](03-track-c-cloud-deployment.md) · **04 การทดสอบ** › [05 การแก้ไขปัญหา](05-troubleshooting-and-reference.md) · [06 ภาคผนวก](06-appendix-local-docker-smoke-test.md)

---

# 04 · คู่มือการทดสอบแบบทีละขั้นตอน

บทนี้เป็นส่วนที่ต้องลงมือทำจริง: สร้างบัญชี Staff/Customer, ทดสอบ TOTP MFA, สร้าง Pre-Auth Keys พร้อม Role Tags, ทดสอบ Tailscale clients จำลอง, แก้ไข HuJSON ACL Policy แบบ live, และเพิกถอน Nodes/Keys ให้ทำ[บทที่ 01](01-track-a-local-dev.md) ให้เสร็จก่อนสำหรับ Track A

พอร์ทัลเริ่มต้นที่ภาษา **ไทย (`TH`)** ใช้ปุ่มสลับภาษา (`EN` / `TH`) เพื่อเปลี่ยนเป็นภาษาอังกฤษ และปุ่มสลับธีมสำหรับโหมดสว่างหรือมืด

บน **แดชบอร์ด Admin** แถบเมนูด้านซ้ายจัดกลุ่มเมนูเป็นสามส่วนที่ยุบ/ขยายได้:

- **VPN & Live Monitoring:** **VPN Connect**, **Nodes**, **Sessions**, **Analytics (ภาพรวม & สถิติ)**
- **Management:** **Users**, **Pre-Auth Keys**, **ACL Policies**, **Audit Logs**

เหนือแท็บที่เปิดอยู่จะมีการ์ด KPI สรุปสถานะระบบ

---

## 🎯 ภารกิจที่ 1: ล็อกอินครั้งแรกและตั้งค่า TOTP Authenticator

1. เปิด `http://localhost:3000` กรอกชื่อผู้ใช้ `admin` และรหัสผ่านที่ตั้งไว้ตอน seed จากนั้นคลิก **Sign In**

   **สิ่งที่ควรเห็น:** หน้าจอ **Set Up Authenticator** เมื่อล็อกอินครั้งแรก หากบัญชีนี้ลงทะเบียน TOTP ไว้แล้ว จะแสดง **Two-Factor Verification** แทน

2. เมื่อลงทะเบียนครั้งแรก ให้สแกน QR code ด้วย Google Authenticator, Microsoft Authenticator, Authy หรือแอป TOTP อื่นที่รองรับ หรือจะกรอกคีย์ Base32 ที่แสดงด้วยตนเองก็ได้

   **สิ่งที่ควรเห็น:** แอปสร้างรหัสหกหลักที่เปลี่ยนไปเรื่อยๆ สำหรับ MANGO VPN

3. กรอกรหัสปัจจุบันในช่อง **6-Digit Code** จากนั้นคลิก **Verify**

   **สิ่งที่ควรเห็น:** แดชบอร์ด Admin แถบด้านล่างของ Sidebar แสดง `admin` และบทบาท `ADMIN`

---

## 🎯 ภารกิจที่ 2: สร้างบัญชี Staff และ Customer

1. คลิก **Users** แล้วสร้างผู้ใช้ `staff01`:
   - ชื่อผู้ใช้: `staff01`, อีเมล: `staff01@mangovpn.local`, รหัสผ่าน: `StaffTestPass#2026`, บทบาท: `STAFF`
   - คลิก **Create User**

2. สร้างผู้ใช้ `customer01`:
   - ชื่อผู้ใช้: `customer01`, อีเมล: `customer01@mangovpn.local`, รหัสผ่าน: `CustomerTestPass#2026`, บทบาท: `CUSTOMER`
   - คลิก **Create User**

**สิ่งที่ควรเห็น:** ผู้ใช้ทั้งสองปรากฏพร้อมบทบาทที่เลือก

---

## 🎯 ภารกิจที่ 3: สร้าง Pre-Auth Keys พร้อม Role Tags

Pre-Auth Key เป็น credential ที่ Headscale ออกให้สำหรับการเข้าร่วม tailnet โดย API จะผูก Role Tag (`tag:admin`, `tag:staff`, `tag:customer`) จากบทบาทของผู้ใช้โดยอัตโนมัติ — ผู้ใช้ไม่ต้องเลือก tag เอง

1. ล็อกอินเป็น `staff01` ที่ `http://localhost:3001` ลงทะเบียน TOTP แล้วเข้าสู่แดชบอร์ด Staff
2. ไปที่ **Pre-Auth Keys** แล้วคลิก **Create Pre-Auth Key**
3. ตั้งค่า options:
   - **Reusable:** เปิดถ้าต้องการใช้ key ซ้ำ, ปิดถ้า single-use
   - **Ephemeral:** เปิดถ้าต้องการให้ Node หายไปเมื่อ offline
   - **TTL:** กำหนดอายุ key (ค่าเริ่มต้น 60 นาที, สูงสุด 7 วัน)

**สิ่งที่ควรเห็น:** Pre-Auth Key ถูกสร้างพร้อม key string, `loginServerUrl` (เช่น `http://localhost:8080`), และ `tailscaleUpCommand` ที่พร้อมใช้

> **หมายเหตุด้านความปลอดภัย:** Role Tags ถูกกำหนดจากบทบาทของผู้ใช้ที่ผ่านการยืนยันตัวตนฝั่งเซิร์ฟเวอร์เท่านั้น — client ไม่สามารถเลือก tag เองได้

---

## 🎯 ภารกิจที่ 4: ทดสอบ Tailscale Clients จำลองผ่าน Docker

ใช้ `npm run docker:test-targets:up` เพื่อเริ่มสแต็กทดสอบที่มี Nodes จำลองสามบทบาท:

```bash
npm run docker:test-targets:up
```

คำสั่งนี้เริ่ม `postgres`, `headscale`, `tailscale-router` (Subnet Router `tag:router`), `target-admin` (`10.99.0.10`), `target-staff` (`10.20.0.10`), `target-customer` (`10.30.0.10`) และ `test-harness` (`:3090`)

### 4.1 ตรวจสอบ Subnet Router

```bash
docker exec mango-tailscale-router tailscale status
```

**สิ่งที่ควรเห็น:** Router เชื่อมต่อกับ Headscale พร้อม `tag:router` และโฆษณา routes `10.99.0.0/24`, `10.20.0.0/16`, `10.30.0.0/24`

### 4.2 สร้าง Pre-Auth Keys สำหรับแต่ละบทบาท

ล็อกอินเป็นแต่ละบทบาทแล้วสร้าง Pre-Auth Key:

| บทบาท | URL พอร์ทัล | Pre-Auth Key สำหรับ |
|---|---|---|
| ADMIN | `http://localhost:3000` | `tag:admin` |
| STAFF | `http://localhost:3001` | `tag:staff` |
| CUSTOMER | `http://localhost:3002` | `tag:customer` |

### 4.3 จำลอง Tailscale Client ผ่าน Docker Container

ใช้ Docker image `tailscale/tailscale:stable` เพื่อจำลอง client:

```bash
# จำลอง Admin client
docker run -d --name test-admin-client \
  --cap-add=NET_ADMIN --device=/dev/net/tun \
  -e TS_AUTHKEY=<pre-auth-key-admin> \
  -e TS_EXTRA_ARGS="--login-server=http://headscale:8080" \
  tailscale/tailscale:stable

# จำลอง Staff client
docker run -d --name test-staff-client \
  --cap-add=NET_ADMIN --device=/dev/net/tun \
  -e TS_AUTHKEY=<pre-auth-key-staff> \
  -e TS_EXTRA_ARGS="--login-server=http://headscale:8080" \
  tailscale/tailscale:stable

# จำลอง Customer client
docker run -d --name test-customer-client \
  --cap-add=NET_ADMIN --device=/dev/net/tun \
  -e TS_AUTHKEY=<pre-auth-key-customer> \
  -e TS_EXTRA_ARGS="--login-server=http://headscale:8080" \
  tailscale/tailscale:stable
```

### 4.4 ตรวจสอบการเชื่อมต่อ

```bash
docker exec mango-headscale headscale nodes list
```

**สิ่งที่ควรเห็น:** Nodes ทั้งสามปรากฏพร้อม Role Tags (`tag:admin`, `tag:staff`, `tag:customer`) และสถานะออนไลน์

---

## 🎯 ภารกิจที่ 5: ทดสอบ HuJSON ACL Policy แบบ Live

HuJSON ACL Policy กำหนดว่า Role Tags ใดเข้าถึงเครือข่ายใดได้ Headscale ใช้ `policy.mode: database` ทำให้แก้ไขนโยบายได้แบบ live โดยไม่ต้อง restart

### 5.1 ดูนโยบายปัจจุบัน

ผ่าน Admin API หรือ Headscale CLI:

```bash
docker exec mango-headscale headscale policies view
```

### 5.2 ตารางการเข้าถึงที่คาดหวัง

| บทบาท (Role Tag) | `10.99.0.10` (admin) | `10.20.0.10` (staff) | `10.30.0.10` (customer) |
|---|---|---|---|
| ADMIN (`tag:admin`) | ALLOW | ALLOW | ALLOW |
| STAFF (`tag:staff`) | DENY | ALLOW | ALLOW |
| CUSTOMER (`tag:customer`) | DENY | DENY | ALLOW |

### 5.3 แก้ไขนโยบายผ่าน Admin Portal

1. ไปที่ **ACL Policies** ในแดชบอร์ด Admin
2. แก้ไข HuJSON ACL Policy ผ่าน Policy Editor
3. บันทึกการเปลี่ยนแปลง — Headscale ใช้นโยบายใหม่ทันที

---

## 🎯 ภารกิจที่ 6: การเพิกถอน Nodes และ Pre-Auth Keys

### 6.1 เพิกถอน Pre-Auth Key

1. ไปที่ **Pre-Auth Keys**
2. คลิก **Expire** ที่ key ที่ต้องการเพิกถอน

**สิ่งที่ควรเห็น:** key หมดอายุและไม่สามารถใช้สร้าง Node ใหม่ได้

### 6.2 เพิกถอน Node

1. ไปที่ **Nodes**
2. คลิก **Delete** หรือ **Expire** ที่ Node ที่ต้องการเพิกถอน

**สิ่งที่ควรเห็น:** Node ถูกลบออกจาก Headscale และไม่สามารถเชื่อมต่อกับ tailnet ได้อีก

### 6.3 เพิกถอนอุปกรณ์จากมุมผู้ใช้

1. ในฐานะ Admin ไปที่ **Devices** แล้วคลิก **Revoke**
2. อุปกรณ์ที่ถูกเพิกถอนจะไม่สามารถเชื่อมต่อใหม่ได้ด้วย fingerprint เดิม

---

## ระยะที่ 7: การตรวจสอบอัตโนมัติ

### 7.1 รัน Guardrail Check

```bash
node scripts/check-guardrails.mjs
```

**สิ่งที่ควรเห็น:** `Guardrail check passed (0 violations).`

### 7.2 Build ทั้ง Monorepo

```bash
npm run build
```

**สิ่งที่ควรเห็น:** Build สำเร็จโดยไม่มี TypeScript error

### 7.3 รัน Tests

**Windows (PowerShell):**

```powershell
npm test
```

**Linux / macOS (Bash):**

```bash
npm test
```

ชุดทดสอบ Vitest รันครอบคลุม Workspace ของ API, Admin และ Portal ต้องให้ PostgreSQL ทำงานอยู่และฐานข้อมูลมี schema v2 ปัจจุบัน

---

**ถัดไป:** [05 การแก้ไขปัญหาและอ้างอิง](05-troubleshooting-and-reference.md) →

> 🏠 [สารบัญคู่มือ](README.md) › [00 ภาพรวมและการเตรียมระบบ](00-overview-and-setup.md) › [01 Track A](01-track-a-local-dev.md) · [03 Track C](03-track-c-cloud-deployment.md) · **04 การทดสอบ** › [05 การแก้ไขปัญหา](05-troubleshooting-and-reference.md) · [06 ภาคผนวก](06-appendix-local-docker-smoke-test.md)
