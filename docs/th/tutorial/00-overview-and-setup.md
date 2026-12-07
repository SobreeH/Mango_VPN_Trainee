> 🌐 **Language / ภาษา**: [🇬🇧 English](../../en/tutorial/00-overview-and-setup.md) | **🇹🇭 ภาษาไทย**

> 🏠 [สารบัญคู่มือ](README.md) › **00 ภาพรวมและการเตรียมระบบ** › [01 Track A](01-track-a-local-dev.md) · [03 Track C](03-track-c-cloud-deployment.md) · [04 การทดสอบ](04-testing-playbook.md) · [05 การแก้ไขปัญหา](05-troubleshooting-and-reference.md) · [06 ภาคผนวก](06-appendix-local-docker-smoke-test.md)

---

# 00 · ภาพรวมและการเตรียมระบบ

ยินดีต้อนรับ! บทนี้อธิบายว่า MANGO VPN v2 ทำงานอย่างไร การเชื่อมต่อผ่านระบบแต่ละส่วนอย่างไร และเตรียมคอมพิวเตอร์ของคุณให้พร้อม ทุกบทต่อไปจะสมมติว่าคุณทำสองระยะในบทนี้เสร็จแล้ว

MANGO VPN v2 เปลี่ยนจากการสร้างอุโมงค์ WireGuard ด้วยตนเอง มาใช้ **Headscale Control Plane** คู่กับ **Tailscale Client ทางการ** ทุกบทบาท (`ADMIN`, `STAFF`, `CUSTOMER`) ติดตั้ง Tailscale app (Windows, macOS, Linux, iOS, Android) แล้วใช้ Pre-Auth Key จากพอร์ทัลเพื่อเข้าสู่ tailnet โดยไม่ต้องดาวน์โหลดไฟล์ `.conf` อีกต่อไป (ดู [ADR 0002](../../../adr/0002-headscale-control-plane.md))

> **หมายเหตุด้านความปลอดภัย:** นี่คือการตั้งค่าสำหรับการพัฒนาและการสาธิตในเครื่องเท่านั้น ไม่ใช่การนำขึ้นใช้งานจริง (Production) โปรดเก็บไฟล์ `.env` ไว้เป็นความลับ และอย่านำค่า Secret ที่สร้างขึ้นไปใช้ที่อื่น

## 1. ภาพรวมใน 60 วินาที

MANGO VPN v2 ให้ผู้ใช้ล็อกอินด้วยรหัสผ่านและรหัส TOTP จากแอปยืนยันตัวตน หลังยืนยันตัวตนสำเร็จ พอร์ทัลจะได้รับ JWT session แล้วผู้ใช้สามารถขอ **Pre-Auth Key** จาก API ซึ่ง Headscale ออกให้พร้อม Role Tag (`tag:admin`, `tag:staff`, `tag:customer`) นำ Pre-Auth Key นี้ไปใส่ใน Tailscale client (`tailscale up --login-server ... --authkey ...`) เพื่อเข้าร่วม tailnet โดยอัตโนมัติ Headscale บังคับใช้นโยบายผ่าน HuJSON ACL Policy ที่เก็บในฐานข้อมูล

> **หมายเหตุสำคัญ:** MANGO VPN v2 ใช้ Headscale Control Plane คู่กับ Tailscale Clients ทางการ — ส่วนประกอบ Custom Agent, Gateway Daemon และ Vendor Drivers แบบเดิมทั้งหมดถูกเลิกใช้แล้ว (ดู ADR 0002)

### 1.1 ส่วนประกอบของระบบ

```mermaid
flowchart LR
    Browser["เว็บพอร์ทัล (localhost:3000)"] -->|HTTP API| API["Control Plane API (localhost:4000)"]
    API -->|SQL| DB[("PostgreSQL 16 (localhost:15432)")]
    API -->|REST API v1| HS["Headscale Control Plane (localhost:8080)"]
    HS -->|จัดการ| Tailscale["Tailscale Clients (ทุกอุปกรณ์)"]
```

| ส่วนประกอบ | Address / พอร์ตในเครื่อง | หน้าที่ |
|---|---|---|
| เว็บพอร์ทัล (Web Portal) | `http://localhost:3000` (Admin), `:3001` (Staff), `:3002` (Customer) | หน้าล็อกอิน การลงทะเบียน TOTP, แดชบอร์ดตามบทบาท, Nodes, Pre-Auth Keys, HuJSON ACL Policy Editor, Users, Audit Logs, Analytics |
| Control Plane API | `http://localhost:4000` | ยืนยันตัวตนด้วยรหัสผ่าน/TOTP, หมุนเวียน JWT sessions, 1:1 Headscale user sync, ออก Pre-Auth Keys พร้อม Role Tags, จัดการ Nodes/Routes/ACLs |
| PostgreSQL 16 | `localhost:15432` (พอร์ตในคอนเทนเนอร์ `5432`) | เก็บข้อมูลผู้ใช้ เซสชัน Audit Logs และ Headscale user mapping Track A รันแบบฝังตัวด้วย `npm run db:start` |
| Headscale Control Plane | `http://localhost:8080` | Self-hosted Tailscale coordination server จัดการ WireGuard mesh nodes, Pre-Auth Keys, Subnet Routers, และ HuJSON ACL policies ผ่านฐานข้อมูล (`policy.mode: database`) |

### 1.2 วงจรชีวิตการเชื่อมต่อ v2

```mermaid
flowchart TD
    A["1. ล็อกอินด้วยรหัสผ่าน"] --> B{"ลงทะเบียน TOTP แล้วหรือยัง?"}
    B -->|ยัง| C["MFA_SETUP_REQUIRED: สแกน QR แล้วยืนยันรหัส"]
    B -->|แล้ว| D["กรอกรหัส 6 หลัก"]
    C --> E["2. Session JWT แบบ access + refresh ที่หมุนเวียน"]
    D --> E
    E --> F["3. พอร์ทัลขอ Pre-Auth Key จาก API"]
    F --> G["4. API สร้าง 1:1 Headscale User (ถ้ายังไม่มี)"]
    G --> H["5. Headscale ออก Pre-Auth Key พร้อม Role Tag"]
    H --> I["6. ใช้ Pre-Auth Key กับ Tailscale client"]
    I --> J["7. Tailscale client เข้าสู่ tailnet, HuJSON ACL บังคุมนโยบาย"]
```

```mermaid
sequenceDiagram
    autonumber
    participant P as พอร์ทัล (เบราว์เซอร์)
    participant API as Control Plane API (:4000)
    participant HS as Headscale (:8080)
    participant TS as Tailscale Client (อุปกรณ์ผู้ใช้)
    P->>API: POST /api/auth/login แล้วตามด้วย /api/auth/verify-otp
    API-->>P: Session access + refresh (JWT หมุนเวียน)
    P->>API: POST /api/vpn/me/preauth-keys
    API->>HS: Ensure Headscale user (1:1 mapping)
    HS-->>API: Headscale user ID
    API->>HS: Create Pre-Auth Key (aclTags จาก role ของผู้ใช้)
    HS-->>API: Pre-Auth Key + key string
    API-->>P: Pre-Auth Key + loginServerUrl + tailscaleUpCommand
    P->>TS: แสดง Pre-Auth Key หรือ tailscale up command
    TS->>HS: tailscale up --login-server --authkey
    HS-->>TS: เข้าสู่ tailnet, รับ IP และ HuJSON ACL policy
```

กฎสำคัญที่วงจรชีวิตนี้บังคับใช้:

- Pre-Auth Key มีอายุจำกัด ( ttlMinutes ) และอาจเป็น single-use หรือ reusable ขึ้นอยู่กับการตั้งค่า
- Role Tags (`tag:admin`, `tag:staff`, `tag:customer`) ถูกกำหนดจากบทบาทของผู้ใช้ที่ผ่านการยืนยันตัวตนฝั่งเซิร์ฟเวอร์เท่านั้น — ไม่เชื่อถือค่าที่ client ส่งมา
- HuJSON ACL Policy เก็บในฐานข้อมูล Headscale (`policy.mode: database`) แก้ไขได้แบบ live โดยไม่ต้อง restart
- การเพิกถอน Node หรือ Pre-Auth Key ทำได้ผ่าน Admin UI และ API มีผลทันที

## 2. ควรเลือก Track ไหนดี?

ตารางเลือก Track ฉบับเต็มอยู่ที่ [สารบัญคู่มือ](README.md#เลือก-track-ไหนดี) โดยสรุปคือ:

- **Track A** (บท [01](01-track-a-local-dev.md)): พัฒนาในเครื่อง เหมาะที่สุดสำหรับการเรียนรู้พอร์ทัล, API, Headscale CRUD และการสร้าง Pre-Auth Keys
- **Track C** (บท [03](03-track-c-cloud-deployment.md)): ติดตั้งสแต็ก Docker บน Cloud VM เครื่องเดียว พร้อม Caddy HTTPS, Headscale, และ Subnet Router
- **Track B (GNS3)** — ห้องแล็บ v1 เดิม ถูกเก็บถาวรไว้ที่ `archive/v1-gns3/` ใช้อ้างอิงเท่านั้น ไม่เป็น active track

## 3. ระยะที่ 1: ตรวจสอบว่าคอมพิวเตอร์พร้อมใช้งาน

### 3.1 ติดตั้งเครื่องมือ

| เครื่องมือ | Track A | Track C | เหตุผลที่ต้องใช้ |
|---|---|---|---|
| Node.js `>=18` (แนะนำ `20 LTS`) | จำเป็น | จำเป็น (บนเครื่องพัฒนา) | รัน API, พอร์ทัล, การ Build |
| npm `>=9` | จำเป็น | จำเป็น | ติดตั้ง Workspace ของ Monorepo มาพร้อมกับ Node.js |
| Git `>=2.30` | จำเป็น | จำเป็น | ดาวน์โหลดและจัดการไฟล์โปรเจกต์ |
| Docker Desktop (Windows) หรือ Docker Engine + Compose v2 (Linux) | จำเป็น (สำหรับ Headscale) | จำเป็น | รัน PostgreSQL และ Headscale |
| Tailscale app (ทางการ) | จำเป็น (ทดสอบการเชื่อมต่อ) | จำเป็น (ทดสอบการเชื่อมต่อ) | ไคลเอนต์ทางการบนทุกแพลตฟอร์ม — ไม่ต้องติดตั้ง Go หรือ WireGuard tools แยก |

**Track A ต้องใช้ Docker** สำหรับ Headscale และ PostgreSQL ใช้ PostgreSQL แบบฝังตัวได้ (`npm run db:start`) แต่ Headscale ต้องรันใน Docker

### 3.2 เปิดเทอร์มินัลในโฟลเดอร์โปรเจกต์

เปิด **PowerShell** (Windows) หรือ **Terminal** (Linux/macOS) แล้วเข้าไปยังโฟลเดอร์ของโปรเจกต์:

**Windows (PowerShell):**

```powershell
cd <path-to>\Mango_VPN_Trainee
```

**Linux / macOS (Bash):**

```bash
cd <path-to>/Mango_VPN_Trainee
```

### 3.3 รันการตรวจสอบความพร้อม

```bash
npm run check:env
```

สำหรับ Track A ที่เน้นพัฒนา UI/Portal:

```bash
npm run check:env -- --role Rain
```

บน Windows ใช้ `npm run check:env -- -Role Rain` ได้เช่นกัน

**สิ่งที่ควรเห็น:** ตารางแสดงสถานะและเวอร์ชันของเครื่องมือ ตามด้วยสรุปความพร้อมเมื่อ Node.js, npm และ Git พร้อมใช้งาน

## 4. ระยะที่ 2: ติดตั้งครั้งแรกและตั้งค่า `.env`

รันขั้นตอนเหล่านี้จากรากของโปรเจกต์

### 4.1 ติดตั้งและ Build

```bash
npm install
npm run build
```

`npm install` ติดตั้ง Dependency ของทุก npm Workspace ส่วน `npm run build` จะ Build `@mango/shared` ก่อน แล้วจึง Build Workspace อื่นที่มีสคริปต์ build

**สิ่งที่ควรเห็น:** `npm install` จบโดยไม่มี `npm ERR!` ส่วน build จบพร้อมผลลัพธ์ของ Workspace ที่เกี่ยวข้องและไม่มี TypeScript error

### 4.2 สร้าง `.env` พร้อม Secret ที่แข็งแรง

API และ Docker Compose ต้องใช้ไฟล์ `.env` ที่รากของโปรเจกต์ รันตัวสร้างข้ามแพลตฟอร์ม:

```bash
npm run env:init
```

`scripts/init-env.mjs` จะเริ่มจาก `.env.example` แล้วเขียน `.env` (UTF-8 **แบบไม่มี BOM**, file mode `0600`) ซึ่งประกอบด้วย:

- `POSTGRES_PASSWORD` แบบ URL-safe สุ่มขึ้นมา โดยใส่รหัสผ่านเดียวกันลงใน `DATABASE_URL` ด้วย
- `JWT_SECRET` และ `REFRESH_SECRET` เป็นค่า Base64 ขนาด 32 ไบต์ที่แยกจากกัน
- `TOTP_ENCRYPTION_KEY` เป็นเลขฐานสิบหก 64 ตัว (32 ไบต์)
- `HEADSCALE_API_KEY` ว่างไว้ — ต้องสร้างหลังจากเริ่ม Headscale (ดูขั้นตอน 4.3)

หาก `.env` มีอยู่แล้ว สคริปต์ **จะไม่เขียนทับ Secret ที่มีค่าอยู่**

| ตัวเลือก | ผลลัพธ์ |
|---|---|
| `--force` | สร้างค่าทั้งหมดใหม่ |
| `--output <path>` | เขียนไปยังไฟล์อื่นแทน `.env` |

**สิ่งที่ควรเห็น:** `Created .env with fresh random secrets and Headscale v2 defaults (UTF-8 without BOM).` ตามด้วยคำแนะนำสำหรับ `HEADSCALE_API_KEY` อย่าวางค่า Secret ลงในแชตหรือ Commit ไฟล์ `.env`

### 4.3 สร้าง HEADSCALE_API_KEY

Headscale ใช้ API key สำหรับการยืนยันตัวตนของ API กับ Headscale สร้าง key หลังจากเริ่ม Headscale แล้ว:

```bash
docker compose up -d headscale
docker exec mango-headscale headscale apikeys create
```

คัดลอก key ที่ได้ออกมา แล้วใส่ใน `.env`:

```
HEADSCALE_API_KEY=<key ที่ได้จากคำสั่ง>
```

### 4.4 Migrate และ Seed ฐานข้อมูล

```bash
npm run db:migrate
npm run db:seed
```

`db:migrate` ใช้ migration สำหรับ schema ปัจจุบัน ส่วน `db:seed` สร้างบทบาท `ADMIN`, `STAFF`, `CUSTOMER` และผู้ใช้ ADMIN เริ่มต้น

**สิ่งที่ควรเห็น:** `Seeded roles [ADMIN, STAFF, CUSTOMER] and ADMIN user "admin".`

### 4.5 ตัวแปรใน `.env` แต่ละตัวทำหน้าที่อะไร

| ตัวแปร | หน้าที่ |
|---|---|
| `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`, `POSTGRES_PORT` | ตั้งค่า PostgreSQL ทั้งสำหรับ Instance แบบฝังตัว (Track A) และคอนเทนเนอร์ Docker (Track C) |
| `DATABASE_URL` | บอก Prisma และ API ที่รันบน Host ว่าจะเชื่อมต่อ PostgreSQL อย่างไร |
| `JWT_SECRET`, `REFRESH_SECRET` | ใช้ลงนามเซสชันสำหรับการเข้าถึง API และการรีเฟรช แต่ละค่าต้องมีอย่างน้อย 32 ตัวอักษร |
| `TOTP_ENCRYPTION_KEY` | เข้ารหัสข้อมูลความลับของ TOTP ต้องเป็นเลขฐานสิบหก 64 ตัวพอดี |
| `HEADSCALE_URL` | URL ที่ API ใช้ติดต่อ Headscale (ภายใน Docker: `http://headscale:8080`, บน Host: `http://127.0.0.1:8080`) |
| `HEADSCALE_PUBLIC_URL` | URL สาธารณะที่ Tailscale clients ใช้เชื่อม Headscale (เช่น `http://localhost:8080` หรือ `https://vpn.example.com`) |
| `HEADSCALE_API_KEY` | API key ของ Headscale ที่ API ใช้ยืนยันตัวตน — เก็บเป็นความลับ ไม่เปิดเผยให้ browser |
| `HEADSCALE_PORT` | พอร์ตที่ Headscale ฟัง (ค่าเริ่มต้น `8080`) |
| `AUTH_DIRECTORY_MODE` | โหมดของ UserDirectoryAdapter: `local_prisma` (dev/test) หรือ `external_db` (บริษัท) |
| `NODE_ENV`, `PORT`, `API_PORT`, `CORS_ORIGIN` | การตั้งค่าโหมดและพอร์ตของ API และ Origin ของพอร์ทัล |
| `VITE_API_URL` | ที่อยู่ของ API ที่พอร์ทัลใช้ (ค่าเริ่มต้น `http://localhost:4000`) |
| `PORTAL_PORT` | พอร์ต Host ของพอร์ทัลใน Docker Compose (ค่าเริ่มต้น `3000`) |

ข้อมูลอ้างอิงฉบับเต็มอยู่ใน[บทที่ 05](05-troubleshooting-and-reference.md)

**สิ่งที่ควรเห็นก่อนไปต่อ:** `npm install` และ `npm run build` สำเร็จ มีไฟล์ `.env` พร้อม Secret, `HEADSCALE_API_KEY` ถูกตั้งค่า, `npm run db:migrate` และ `npm run db:seed` สำเร็จ

---

**ถัดไป:** [01 Track A: พัฒนาในเครื่อง](01-track-a-local-dev.md) →

> 🏠 [สารบัญคู่มือ](README.md) › **00 ภาพรวมและการเตรียมระบบ** › [01 Track A](01-track-a-local-dev.md) · [03 Track C](03-track-c-cloud-deployment.md) · [04 การทดสอบ](04-testing-playbook.md) · [05 การแก้ไขปัญหา](05-troubleshooting-and-reference.md) · [06 ภาคผนวก](06-appendix-local-docker-smoke-test.md)
