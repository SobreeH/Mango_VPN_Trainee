> 🌐 **Language / ภาษา**: [🇬🇧 English](../../en/tutorial/01-track-a-local-dev.md) | **🇹🇭 ภาษาไทย**

> 🏠 [สารบัญคู่มือ](README.md) › [00 ภาพรวมและการเตรียมระบบ](00-overview-and-setup.md) › **01 Track A** › [03 Track C](03-track-c-cloud-deployment.md) · [04 การทดสอบ](04-testing-playbook.md) · [05 การแก้ไขปัญหา](05-troubleshooting-and-reference.md) · [06 ภาคผนวก](06-appendix-local-docker-smoke-test.md)

---

# 01 · Track A: เวิร์กโฟลว์พัฒนาในเครื่อง (พอร์ทัล + Admin CRUD + Headscale)

Track A เป็นสภาพแวดล้อม **พัฒนา/ทดสอบในเครื่อง** ที่เร็วที่สุดในการเรียนรู้พอร์ทัล, API, Headscale และการจัดการ Pre-Auth Keys

องค์ประกอบที่ Track A ใช้:

- **PostgreSQL 16 แบบฝังตัว** ผ่าน `npm run db:start` ฟังอยู่ที่ `127.0.0.1:15432` ข้อมูลอยู่ที่ `.local/postgres`
- **Headscale Control Plane** ผ่าน Docker (`docker compose up -d headscale`) ฟังอยู่ที่ `http://localhost:8080`
- **Control Plane API** ผ่าน `npm run dev:api` ฟังอยู่ที่ `http://localhost:4000`
- **เว็บพอร์ทัล** ผ่าน `npm run dev:portal:all` เปิด 3 พอร์ต (`:3000`, `:3001`, `:3002`)

> **หมายเหตุสำคัญ:** Track A ใช้ Headscale จริง (ผ่าน Docker) ดังนั้นคุณสามารถสร้าง Pre-Auth Keys, จัดการ Nodes และแก้ไข HuJSON ACL Policy ได้จริงผ่าน API แต่ไม่ได้พิสูจน์การเปิดอุโมงค์ WireGuard จริงบนเครื่อง dev — คุณต้องใช้ Tailscale app กับ Pre-Auth Key จริงเพื่อทดสอบการเชื่อมต่อ

> **ข้อกำหนดเบื้องต้น:** [บทที่ 00](00-overview-and-setup.md) ต้องทำเสร็จแล้ว ได้แก่ `npm install`, `npm run build` และสร้าง `.env` ด้วย `npm run env:init`

> **วิธีอ่านคำสั่ง:** ทุกขั้นตอนจะแสดงบล็อก **Windows (PowerShell)** และบล็อก **Linux / macOS (Bash)** เมื่อคำสั่งต่างกัน ตัวแปรสภาพแวดล้อมจะถูกตั้งค่า **เฉพาะในเซสชันเทอร์มินัลนั้น** โดย PowerShell ใช้ `$env:NAME=...` และ `Remove-Item Env:NAME` ส่วน Bash ใช้ `export NAME=...` และ `unset NAME`

---

## ขั้นตอน A1: เริ่ม PostgreSQL แบบฝังตัว

เปิด **Terminal 1** แล้วเริ่มฐานข้อมูลแบบฝังตัว ทิ้งไว้ให้ทำงาน:

```bash
npm run db:start
```

กด **Ctrl+C** ในเทอร์มินัลนี้เพื่อหยุด PostgreSQL อย่างถูกต้อง

เปิด **เทอร์มินัลตั้งค่าแยกต่างหาก** ที่รากของโปรเจกต์ แล้วรัน:

```bash
npm run db:generate
npm run db:migrate
```

`db:generate` สร้าง Prisma client จาก schema ปัจจุบัน ส่วน `db:migrate` ใช้ migration สำหรับการพัฒนาที่ commit ไว้กับฐานข้อมูล `mangovpn`

**สิ่งที่ควรเห็น:** Terminal 1 แสดง `PostgreSQL running at 127.0.0.1:15432` และขั้นตอน generate/migrate ของ Prisma เสร็จโดยไม่มี error

---

## ขั้นตอน A2: เริ่ม Headscale และสร้าง API Key

```bash
docker compose up -d headscale
docker compose ps headscale
```

รอจน health check รายงาน `healthy` แล้วสร้าง API key:

```bash
docker exec mango-headscale headscale apikeys create
```

คัดลอก key ที่ได้ออกมา แล้วใส่ใน `.env`:

```
HEADSCALE_API_KEY=<key ที่ได้>
```

---

## ขั้นตอน A3: Seed บัญชี ADMIN แรกของคุณ

เลือกรหัสผ่านส่วนตัวที่มีความยาว **อย่างน้อย 12 ตัวอักษร**:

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

---

## ขั้นตอน A4: เปิด Control Plane API และพอร์ทัล

เปิดเทอร์มินัลใหม่จากรากของโปรเจกต์

**Terminal 2: Control Plane API**

```bash
npm run dev:api
```

**สิ่งที่ควรเห็น:** Log ของ Fastify แจ้งว่ากำลัง listen ที่ `:4000` หาก Secret หายไป หรือฐานข้อมูลเข้าถึงไม่ได้ หรือ `HEADSCALE_API_KEY` ไม่มีค่า API จะเริ่มทำงานไม่สำเร็จ

**Terminal 3: เว็บพอร์ทัล (3 Roles)**

```bash
npm run dev:portal:all
```

หรือใช้สคริปต์สาธิตที่เริ่มพอร์ทัล 3 บทบาท:

```bash
npm run dev:demo
```

**สิ่งที่ควรเห็น:**
- 🛡️ **Admin Portal** : `http://localhost:3000` (บัญชี `admin`)
- 💼 **Staff Portal** : `http://localhost:3001` (บัญชี `staff01` — สร้างผ่าน Admin UI)
- 🌐 **Customer Portal** : `http://localhost:3002` (บัญชี `customer01` — สร้างผ่าน Admin UI)

> `npm run dev:demo` ไม่ได้เริ่ม API ให้เปิด `npm run dev:api` ควบคู่ไปด้วย

---

## สิ่งที่ควรเปิดทำงานอยู่

| เทอร์มินัล | คำสั่ง | Address |
|---|---|---|
| 1 | `npm run db:start` | `127.0.0.1:15432` |
| 1a | `docker compose up -d headscale` | `http://localhost:8080` |
| 2 | `npm run dev:api` | `http://localhost:4000` |
| 3 | `npm run dev:demo` หรือ `npm run dev:portal:all` | `:3000` / `:3001` / `:3002` |

**สิ่งที่ควรเห็นก่อนไปต่อ:** การล็อกอินที่ `http://localhost:3000` ด้วยรหัสผ่านแอดมินจากขั้นตอน A3 ทำงานได้ จากนั้นไปต่อที่[บทที่ 04](04-testing-playbook.md) เพื่อทดสอบการสร้าง Pre-Auth Keys, TOTP MFA และจัดการ Headscale Nodes

---

**ถัดไป:** [04 คู่มือการทดสอบแบบทีละขั้นตอน](04-testing-playbook.md) → (สร้างบัญชี, TOTP MFA, Pre-Auth Keys, ทดสอบ Tailscale clients, HuJSON ACL)

> 🏠 [สารบัญคู่มือ](README.md) › [00 ภาพรวมและการเตรียมระบบ](00-overview-and-setup.md) › **01 Track A** › [03 Track C](03-track-c-cloud-deployment.md) · [04 การทดสอบ](04-testing-playbook.md) · [05 การแก้ไขปัญหา](05-troubleshooting-and-reference.md) · [06 ภาคผนวก](06-appendix-local-docker-smoke-test.md)
