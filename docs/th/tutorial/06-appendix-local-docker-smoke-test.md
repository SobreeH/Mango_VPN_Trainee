> 🌐 **Language / ภาษา**: [🇬🇧 English](../../en/tutorial/06-appendix-local-docker-smoke-test.md) | **🇹🇭 ภาษาไทย**

← ก่อนหน้า: [การแก้ปัญหาและข้อมูลอ้างอิง](05-troubleshooting-and-reference.md) | 📚 [สารบัญคู่มือ](README.md) | ถัดไป: —

# 🧪 ภาคผนวก: การทดสอบ Docker ในเครื่อง (เครื่องเดียว)

ภาคผนวกนี้เป็นการทดสอบ/พัฒนา **Track A** ที่พิสูจน์ว่า Headscale, API, Portal และฐานข้อมูลทำงานร่วมกัน สำหรับผู้ใช้จริง ให้ใช้ **Tailscale app ทางการ** (Windows, macOS, Linux, iOS, Android) และใช้ Pre-Auth Key จากพอร์ทัลเพื่อเข้าสู่ tailnet

---

## 1. เริ่มสแต็ก Docker

### 1.1 สร้าง `.env` หากยังไม่มี

```bash
npm run env:init
```

### 1.2 เริ่ม Headscale และสร้าง API Key

```bash
docker compose up -d headscale
docker compose ps headscale
```

รอจน health check รายงาน `healthy` แล้วสร้าง API key:

```bash
docker exec mango-headscale headscale apikeys create
```

คัดลอก key ใส่ใน `.env`:

```
HEADSCALE_API_KEY=<key ที่ได้>
```

### 1.3 เริ่ม PostgreSQL และเตรียมฐานข้อมูล

```bash
docker compose up -d postgres
docker compose ps postgres
```

รอจน `healthy` แล้วรัน:

```bash
npm run db:generate
npm run db:migrate
```

**Windows (PowerShell):**

```powershell
$env:SEED_ADMIN_USERNAME="admin"
$env:SEED_ADMIN_PASSWORD="<Choose-12+-Char-Password>"
npm run db:seed
Remove-Item Env:SEED_ADMIN_PASSWORD
```

**Linux / macOS (Bash):**

```bash
export SEED_ADMIN_USERNAME="admin"
export SEED_ADMIN_PASSWORD="<Choose-12+-Char-Password>"
npm run db:seed
unset SEED_ADMIN_PASSWORD
```

**สิ่งที่ควรเห็น:** `Seeded roles [ADMIN, STAFF, CUSTOMER] and ADMIN user "admin".`

### 1.4 รัน API และ Portal บน Host

เปิดสองเทอร์มินัลจากรากของโปรเจกต์:

```bash
npm run dev:api      # เทอร์มินัล A — http://localhost:4000
npm run dev:portal   # เทอร์มินัล B — http://localhost:3000
```

**สิ่งที่ควรเห็น:** API listen ที่ `:4000`; Vite แสดง `http://localhost:3000/`

---

## 2. ทางเลือกเสริม — พิสูจน์ ACL ด้วย Test Targets

### 2.1 Seed นโยบายทดสอบ

```bash
npm run db:seed:test-targets
```

**สิ่งที่ควรเห็น:** `Seeded 12 Track B VPN policies.`

### 2.2 เริ่ม Test Stack

```bash
npm run docker:test-targets:up
```

คำสั่งนี้เริ่ม: `postgres`, `headscale`, `tailscale-router` (`tag:router`), `target-admin` (`10.99.0.10`), `target-staff` (`10.20.0.10`), `target-customer` (`10.30.0.10`) และ `test-harness` (`:3090`)

### 2.3 ตรวจสอบ Subnet Router

```bash
docker exec mango-tailscale-router tailscale status
```

**สิ่งที่ควรเห็น:** Router เชื่อมต่อกับ Headscale พร้อม `tag:router` และโฆษณา routes ทั้งสามช่วง

### 2.4 จำลอง Tailscale Clients

สร้าง Pre-Auth Keys สำหรับแต่ละบทบาทผ่านพอร์ทัล แล้วใช้ Docker container จำลอง Tailscale clients:

```bash
docker run -d --name test-client-admin \
  --cap-add=NET_ADMIN --device=/dev/net/tun \
  -e TS_AUTHKEY=<pre-auth-key-tag-admin> \
  -e TS_EXTRA_ARGS="--login-server=http://headscale:8080" \
  tailscale/tailscale:stable

docker run -d --name test-client-staff \
  --cap-add=NET_ADMIN --device=/dev/net/tun \
  -e TS_AUTHKEY=<pre-auth-key-tag-staff> \
  -e TS_EXTRA_ARGS="--login-server=http://headscale:8080" \
  tailscale/tailscale:stable

docker run -d --name test-client-customer \
  --cap-add=NET_ADMIN --device=/dev/net/tun \
  -e TS_AUTHKEY=<pre-auth-key-tag-customer> \
  -e TS_EXTRA_ARGS="--login-server=http://headscale:8080" \
  tailscale/tailscale:stable
```

### 2.5 ตรวจสอบ Nodes

```bash
docker exec mango-headscale headscale nodes list
```

**สิ่งที่ควรเห็น:** Nodes ปรากฏพร้อม Role Tags (`tag:admin`, `tag:staff`, `tag:customer`, `tag:router`)

### 2.6 ตารางการเข้าถึงที่คาดหวัง

| บทบาทที่เชื่อมต่อ | `10.99.0.10` (admin) | `10.20.0.10` (staff) | `10.30.0.10` (customer) |
| --- | --- | --- | --- |
| ADMIN (`tag:admin`) | ALLOW | ALLOW | ALLOW |
| STAFF (`tag:staff`) | DENY | ALLOW | ALLOW |
| CUSTOMER (`tag:customer`) | DENY | DENY | ALLOW |

### 2.7 ตรวจสอบ Test Harness

เปิด `http://localhost:3090` เพื่อใช้หน้า Role Harness สำหรับบทบาทที่คุณกำลังทดสอบ

---

## 3. ตรวจสอบ Headscale

### 3.1 ดูรายการ Nodes

```bash
docker exec mango-headscale headscale nodes list
```

### 3.2 ดูรายการ Pre-Auth Keys

```bash
docker exec mango-headscale headscale preauthkeys list -u <username>
```

### 3.3 ดู HuJSON ACL Policy

```bash
docker exec mango-headscale headscale policies view
```

### 3.4 ดู Routes

```bash
docker exec mango-headscale headscale routes list
```

---

## 4. ทางเลือกที่ 2: สแต็ก Docker Compose แบบเต็ม

รันทั้งสี่บริการใน Docker:

```bash
docker compose up -d --build
docker compose ps
```

**สิ่งที่ควรเห็น:** `postgres`, `headscale`, `api` และ `portal` ทำงานอยู่ทั้งหมด `postgres` และ `headscale` รายงาน `healthy`

จากนั้นสร้าง API key และ Seed:

```bash
docker exec mango-headscale headscale apikeys create
# ใส่ HEADSCALE_API_KEY ใน .env
docker compose restart api
npm run db:generate
npm run db:seed
```

---

## การปิดระบบอย่างสะอาด

### หยุด Test Targets Stack

```bash
npm run docker:test-targets:down
```

### หยุดสแต็ก Docker ปกติ

```bash
docker compose down
```

**สิ่งที่ควรเห็น:** คอนเทนเนอร์หยุดและถูกลบออก Volume แบบมีชื่อยังคงอยู่ **อย่า**เพิ่ม `-v` เว้นแต่คุณต้องการลบข้อมูลฐานข้อมูลโดยเจตนา

### หยุดโปรเซสบน Host

กด **Ctrl+C** ในแต่ละเทอร์มินัลที่รัน `npm run dev:api`, `npm run dev:portal` หรือ `npm run dev:demo`

---

← ก่อนหน้า: [การแก้ปัญหาและข้อมูลอ้างอิง](05-troubleshooting-and-reference.md) | 📚 [สารบัญคู่มือ](README.md) | ถัดไป: —
